export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'
import { openai } from '@/lib/openai'

const BodySchema = z.object({
  orgId: z.string().uuid(),
  limit: z.number().int().min(1).max(50).default(20),
})

const PROMPT_VERSION = 'triage-v3'

function normalizeLeadType(value: unknown): 'repair' | 'estimate' | 'maintenance' | 'other' {
  if (value === 'repair' || value === 'estimate' || value === 'maintenance' || value === 'other') {
    return value
  }
  return 'other'
}

function normalizeUrgency(value: unknown): 'emergency' | 'same_day' | 'normal' {
  if (value === 'emergency' || value === 'same_day' || value === 'normal') {
    return value
  }
  return 'normal'
}

function normalizeCustomerIntent(
  value: unknown
): 'book_service' | 'request_quote' | 'replacement_shopping' | 'maintenance' | 'support' | 'unknown' {
  if (
    value === 'book_service' ||
    value === 'request_quote' ||
    value === 'replacement_shopping' ||
    value === 'maintenance' ||
    value === 'support' ||
    value === 'unknown'
  ) {
    return value
  }
  return 'unknown'
}

function clampScore(value: unknown, fallback = 0) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(100, Math.round(n)))
}

function clampMoney(value: unknown, fallback = 0) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.round(n))
}

function cleanShortText(value: unknown, fallback: string, max = 160) {
  if (typeof value !== 'string') return fallback
  const cleaned = value.trim().replace(/\s+/g, ' ')
  if (!cleaned) return fallback
  return cleaned.slice(0, max)
}

export async function POST(req: Request) {
  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 })

  const sb = supabaseAdmin()

  const { data: mem } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', parsed.data.orgId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!mem) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data: states, error } = await sb
    .from('thread_state')
    .select('thread_id, status, org_id')
    .eq('org_id', parsed.data.orgId)
    .in('status', ['new'])
    .limit(parsed.data.limit)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const items = states ?? []
  let processed = 0

  for (const s of items) {
    const { data: currentState, error: currentStateErr } = await sb
      .from('thread_state')
      .select('thread_id, status')
      .eq('thread_id', s.thread_id)
      .maybeSingle()

    if (currentStateErr) {
      return NextResponse.json({ error: currentStateErr.message }, { status: 500 })
    }

    if (currentState?.status === 'sent' || currentState?.status === 'closed') {
      continue
    }

    const { data: thread } = await sb
      .from('threads')
      .select('id, subject, from_email, from_name, snippet')
      .eq('id', s.thread_id)
      .single()

    const { data: lastInbound } = await sb
      .from('messages')
      .select('body_text, sent_at')
      .eq('thread_id', s.thread_id)
      .eq('direction', 'inbound')
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const context = {
      subject: thread?.subject ?? '',
      from_email: thread?.from_email ?? '',
      from_name: thread?.from_name ?? '',
      snippet: thread?.snippet ?? '',
      last_inbound_text: (lastInbound?.body_text ?? '').slice(0, 2000),
    }

    const system = `You are an assistant for an HVAC company.

Your job is to classify whether an inbound email thread represents a real revenue opportunity.

Return ONLY strict JSON with exactly these keys:
is_lead (boolean)
lead_score (integer 0-100)
lead_type (one of: "repair","estimate","maintenance","other")
urgency (one of: "emergency","same_day","normal")
needs_review (boolean)
reason (short string)
is_job_opportunity (boolean)
customer_intent (one of: "book_service","request_quote","replacement_shopping","maintenance","support","unknown")
job_summary (short string, max 140 chars)
estimated_job_value (integer dollars, 0 if not a job)
value_confidence (integer 0-100)

Rules:
- "estimate" means replacement/install/quote/project opportunity and is usually higher value.
- "repair" means broken system, no cool/no heat, leak, service call, diagnostic, urgent fix.
- "maintenance" means tune-up, cleaning, routine service, seasonal check.
- Set is_job_opportunity=true when there is a plausible HVAC revenue opportunity.
- Set estimated_job_value realistically:
  - maintenance often 100-400
  - repair often 200-1200
  - estimate/replacement often 3000-15000
  - other/support often 0-300
- Be conservative but commercially realistic.
- needs_review should be true when the team should look at this before ignoring it.
- reason should be short and practical.`

    const userMsg = `Thread context:\n${JSON.stringify(context, null, 2)}`

    const resp = await openai.chat.completions.create({
      model: 'gpt-4.1-mini',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMsg },
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    })

    const text = resp.choices[0]?.message?.content ?? '{}'

    let raw: any
    try {
      raw = JSON.parse(text)
    } catch {
      raw = {}
    }

    const out = {
      is_lead: !!raw?.is_lead,
      lead_score: clampScore(raw?.lead_score, 0),
      lead_type: normalizeLeadType(raw?.lead_type),
      urgency: normalizeUrgency(raw?.urgency),
      needs_review: !!raw?.needs_review,
      reason: cleanShortText(raw?.reason, 'classification_complete', 120),
      is_job_opportunity: !!raw?.is_job_opportunity,
      customer_intent: normalizeCustomerIntent(raw?.customer_intent),
      job_summary: cleanShortText(raw?.job_summary, 'Potential HVAC opportunity', 140),
      estimated_job_value: clampMoney(raw?.estimated_job_value, 0),
      value_confidence: clampScore(raw?.value_confidence, 0),
    }

    await sb.from('ai_actions').insert({
      org_id: parsed.data.orgId,
      thread_id: s.thread_id,
      action_type: 'classify_thread',
      model: 'gpt-4.1-mini',
      prompt_version: PROMPT_VERSION,
      output_json: out,
      confidence: out.lead_score,
      tokens_in: resp.usage?.prompt_tokens ?? null,
      tokens_out: resp.usage?.completion_tokens ?? null,
    })

    const status = out.needs_review ? 'needs_review' : 'triaged'

    const { error: updateError } = await sb
      .from('thread_state')
      .update({
        status,
        is_lead: out.is_lead,
        lead_score: out.lead_score,
        lead_type: out.lead_type,
        urgency: out.urgency,
        needs_human_review: out.needs_review,
        last_inbound_at: lastInbound?.sent_at ?? null,
        is_job_opportunity: out.is_job_opportunity,
        customer_intent: out.customer_intent,
        job_summary: out.job_summary,
        estimated_job_value: out.estimated_job_value,
        value_confidence: out.value_confidence,
      })
      .eq('thread_id', s.thread_id)
      .not('status', 'in', '(sent,closed)')

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    processed++
  }

  return NextResponse.json({ processed })
}