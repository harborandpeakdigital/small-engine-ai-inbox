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

const PROMPT_VERSION = 'draft-v1'

// ✅ keep this aligned with your free-plan limit
const STARTER_DRAFT_LIMIT = 25

export async function POST(req: Request) {
  const correlationId = req.headers.get('x-correlation-id') ?? crypto.randomUUID()

  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized', correlationId }, { status: 401 })
  }

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.message, correlationId }, { status: 400 })
  }

  const sb = supabaseAdmin()
  const orgId = parsed.data.orgId

  // membership
  const { data: mem } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', orgId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!mem) {
    return NextResponse.json({ error: 'Forbidden', correlationId }, { status: 403 })
  }

  const { data: orgRow, error: orgErr } = await sb
    .from('orgs')
    .select('id,name')
    .eq('id', orgId)
    .single()

  if (orgErr) {
    return NextResponse.json(
      { error: `Failed to load org: ${orgErr.message}`, correlationId },
      { status: 500 }
    )
  }

  const companyName = orgRow?.name?.trim() || 'our team'

  // ✅ billing tier from org_subscriptions
  const { data: subRow } = await sb
    .from('org_subscriptions')
    .select('plan,status,current_period_end')
    .eq('org_id', orgId)
    .maybeSingle()

  const isGrowth =
    subRow?.plan === 'growth' &&
    (subRow?.status === 'active' || subRow?.status === 'trialing') &&
    (!subRow?.current_period_end || new Date(subRow.current_period_end).getTime() > Date.now())

  const tier = isGrowth ? 'growth' : 'starter'

  // ✅ month window
  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()

  // ✅ usage = drafts generated this month
  const { count: draftsGeneratedThisMonth, error: usageErr } = await sb
    .from('ai_actions')
    .select('*', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('action_type', 'draft_reply')
    .gte('created_at', monthStart)

  if (usageErr) {
    return NextResponse.json(
      { error: `Failed to read usage: ${usageErr.message}`, correlationId },
      { status: 500 }
    )
  }

  const currentDrafts = draftsGeneratedThisMonth ?? 0
  const remainingStarterDrafts = Math.max(0, STARTER_DRAFT_LIMIT - currentDrafts)

  const usageStatus = {
    tier,
    month_start: monthStart,
    usage: {
      drafts_generated: currentDrafts,
      emails_sent: 0,
      synced_threads: 0,
    },
    limits: {
      drafts_generated: isGrowth ? null : STARTER_DRAFT_LIMIT,
      emails_sent: null,
      synced_threads: null,
    },
    pct: {
      drafts_generated: isGrowth ? null : Math.min(100, Math.round((currentDrafts / STARTER_DRAFT_LIMIT) * 100)),
      emails_sent: null,
    },
    warning:
      !isGrowth && currentDrafts >= STARTER_DRAFT_LIMIT
        ? {
            level: 'limit' as const,
            message: 'Starter monthly AI draft limit reached. Upgrade to Growth to keep generating drafts.',
          }
        : !isGrowth && currentDrafts >= Math.floor(STARTER_DRAFT_LIMIT * 0.8)
          ? {
              level: 'warn' as const,
              message: 'You are getting close to your Starter monthly AI draft limit.',
            }
          : null,
  }

  // ✅ hard stop only for Starter
  if (!isGrowth && remainingStarterDrafts <= 0) {
    return NextResponse.json(
      {
        error: 'Starter monthly AI draft limit reached. Upgrade to Growth to continue.',
        correlationId,
        usageStatus,
        created: 0,
      },
      { status: 429 }
    )
  }

  // Lead threads with triaged status and no draft yet
  const effectiveLimit = isGrowth
    ? parsed.data.limit
    : Math.min(parsed.data.limit, remainingStarterDrafts)

  const { data: leadStates, error: leadStatesErr } = await sb
    .from('thread_state')
    .select('thread_id')
    .eq('org_id', orgId)
    .eq('is_lead', true)
    .in('status', ['triaged'])
    .limit(effectiveLimit)

  if (leadStatesErr) {
    return NextResponse.json(
      { error: `Failed to load lead threads: ${leadStatesErr.message}`, correlationId },
      { status: 500 }
    )
  }

  const states = leadStates ?? []
  let created = 0

  for (const s of states) {
    // skip if draft exists
    const { data: existing } = await sb
      .from('drafts')
      .select('id')
      .eq('thread_id', s.thread_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existing) continue

    const { data: thread } = await sb
      .from('threads')
      .select('subject, from_email, from_name')
      .eq('id', s.thread_id)
      .single()

    const { data: lastInbound } = await sb
      .from('messages')
      .select('body_text')
      .eq('thread_id', s.thread_id)
      .eq('direction', 'inbound')
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const system = `You are an HVAC office assistant writing on behalf of ${companyName}.

Write a helpful, friendly email reply to a new inbound lead.

Goals:
- Acknowledge their issue
- Ask for essential details when appropriate (address, best callback number, equipment type, urgency)
- Offer scheduling or next steps
- Keep it concise and professional
- Use the company name "${companyName}" naturally when it fits
- Do not overuse the company name
- Do not invent pricing, service availability, business hours, or guarantees

Return ONLY strict JSON with keys:
subject (string),
body_text (string).`

    const userMsg = JSON.stringify({
      subject: thread?.subject ?? '',
      from: thread?.from_email ?? '',
      customer_name_hint: thread?.from_name ?? '',
      last_inbound_text: (lastInbound?.body_text ?? '').slice(0, 1400),
    })

    const resp = await openai.chat.completions.create({
      model: 'gpt-4.1-mini',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMsg },
      ],
      temperature: 0.3,
    })

    const text = resp.choices[0]?.message?.content ?? '{}'
    let out: any
    try {
      out = JSON.parse(text)
    } catch {
      out = {
        subject: 'Re: ' + (thread?.subject ?? 'Your request'),
        body_text: `Thanks for reaching out to ${companyName} — we’d be happy to help. What’s the best phone number and service address for this request?`,
      }
    }

    await sb.from('ai_actions').insert({
      org_id: orgId,
      thread_id: s.thread_id,
      action_type: 'draft_reply',
      model: 'gpt-4.1-mini',
      prompt_version: PROMPT_VERSION,
      output_json: out,
      tokens_in: resp.usage?.prompt_tokens ?? null,
      tokens_out: resp.usage?.completion_tokens ?? null,
    })

    await sb.from('drafts').insert({
      org_id: orgId,
      thread_id: s.thread_id,
      status: 'ready',
      subject: out.subject ?? null,
      body_text: out.body_text ?? '',
      body_html: null,
      created_by: user.id,
    })

    await sb
      .from('thread_state')
      .update({
        status: 'draft_ready',
        last_draft_at: new Date().toISOString(),
      })
      .eq('thread_id', s.thread_id)

    created++
  }

  const newDraftsGenerated = currentDrafts + created

  return NextResponse.json({
    created,
    correlationId,
    usageStatus: {
      tier,
      month_start: monthStart,
      usage: {
        drafts_generated: newDraftsGenerated,
        emails_sent: 0,
        synced_threads: 0,
      },
      limits: {
        drafts_generated: isGrowth ? null : STARTER_DRAFT_LIMIT,
        emails_sent: null,
        synced_threads: null,
      },
      pct: {
        drafts_generated: isGrowth
          ? null
          : Math.min(100, Math.round((newDraftsGenerated / STARTER_DRAFT_LIMIT) * 100)),
        emails_sent: null,
      },
      warning:
        !isGrowth && newDraftsGenerated >= STARTER_DRAFT_LIMIT
          ? {
              level: 'limit' as const,
              message: 'Starter monthly AI draft limit reached. Upgrade to Growth to keep generating drafts.',
            }
          : !isGrowth && newDraftsGenerated >= Math.floor(STARTER_DRAFT_LIMIT * 0.8)
            ? {
                level: 'warn' as const,
                message: 'You are getting close to your Starter monthly AI draft limit.',
              }
            : null,
    },
  })
}