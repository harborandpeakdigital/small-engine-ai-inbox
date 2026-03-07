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

const PROMPT_VERSION = 'triage-v1'

export async function POST(req: Request) {
  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 })

  const sb = supabaseAdmin()

  // Membership check
  const { data: mem } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', parsed.data.orgId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!mem) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Find threads needing triage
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
    // Pull thread + last inbound message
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
      from: thread?.from_email ?? '',
      snippet: thread?.snippet ?? '',
      last_inbound_text: (lastInbound?.body_text ?? '').slice(0, 1200),
    }

    const system = `You are an assistant for an HVAC company. Classify whether an email thread is a new sales lead.
Return ONLY strict JSON with keys:
is_lead (boolean),
lead_score (0-100 integer),
lead_type (one of: "repair","estimate","maintenance","other"),
urgency (one of: "emergency","same_day","normal"),
needs_review (boolean),
reason (short string).`

    const userMsg = `Thread context:\n${JSON.stringify(context, null, 2)}`

    const resp = await openai.chat.completions.create({
      model: 'gpt-4.1-mini',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMsg },
      ],
      temperature: 0.2,
    })

    const text = resp.choices[0]?.message?.content ?? '{}'

    let out: any
    try {
      out = JSON.parse(text)
    } catch {
      out = { is_lead: false, lead_score: 0, lead_type: 'other', urgency: 'normal', needs_review: true, reason: 'invalid_json' }
    }

    // Audit log
    await sb.from('ai_actions').insert({
      org_id: parsed.data.orgId,
      thread_id: s.thread_id,
      action_type: 'classify_thread',
      model: 'gpt-4.1-mini',
      prompt_version: PROMPT_VERSION,
      output_json: out,
      confidence: null,
      tokens_in: resp.usage?.prompt_tokens ?? null,
      tokens_out: resp.usage?.completion_tokens ?? null,
    })

    const status = out.needs_review ? 'needs_review' : 'triaged'

    await sb
      .from('thread_state')
      .update({
        status,
        is_lead: !!out.is_lead,
        lead_score: Number.isFinite(out.lead_score) ? out.lead_score : 0,
        lead_type: out.lead_type ?? 'other',
        urgency: out.urgency ?? 'normal',
        needs_human_review: !!out.needs_review,
        last_inbound_at: lastInbound?.sent_at ?? null,
      })
      .eq('thread_id', s.thread_id)

    processed++
  }

  return NextResponse.json({ processed })
}