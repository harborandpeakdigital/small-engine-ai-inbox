export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'
import { openai } from '@/lib/openai'

const BodySchema = z.object({
  orgId: z.string().uuid(),
  threadId: z.string().uuid(),
  force: z.boolean().optional().default(false),
})

const PROMPT_VERSION = 'draft-v1'

function getCorrelationId(req: Request) {
  const incoming = req.headers.get('x-correlation-id')
  return incoming && incoming.length > 8 ? incoming : randomUUID()
}

async function logEventSafe(
  sb: ReturnType<typeof supabaseAdmin>,
  args: {
    org_id?: string | null
    user_id?: string | null
    source: string
    event: string
    severity?: 'info' | 'warn' | 'error'
    correlation_id: string
    meta?: any
    error?: string | null
  }
) {
  try {
    await sb.from('app_events').insert({
      org_id: args.org_id ?? null,
      user_id: args.user_id ?? null,
      source: args.source,
      event: args.event,
      severity: args.severity ?? 'info',
      correlation_id: args.correlation_id,
      meta: args.meta ?? {},
      error: args.error ?? null,
    })
  } catch {
    // never block on logging
  }
}

export async function POST(req: Request) {
  const sb = supabaseAdmin()
  const correlationId = getCorrelationId(req)
  const json = (body: any, init?: ResponseInit) =>
    NextResponse.json({ ...body, correlationId }, init)

  let userId: string | null = null
  let orgId: string | null = null
  let threadId: string | null = null

  try {
    const user = await getUserFromAuthHeader(req.headers.get('authorization'))
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 })
    userId = user.id

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return json({ error: parsed.error.message }, { status: 400 })

    orgId = parsed.data.orgId
    threadId = parsed.data.threadId
    const force = parsed.data.force

    await logEventSafe(sb, {
      source: 'drafts',
      event: 'generate_requested',
      correlation_id: correlationId,
      org_id: orgId,
      user_id: userId,
      meta: { thread_id: threadId, force },
    })

    // membership
    const { data: mem, error: memErr } = await sb
      .from('org_members')
      .select('org_id')
      .eq('org_id', orgId)
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle()

    if (memErr) return json({ error: `org_members: ${memErr.message}` }, { status: 500 })
    if (!mem) return json({ error: 'Forbidden' }, { status: 403 })

    const { data: orgRow, error: orgErr } = await sb
      .from('orgs')
      .select('id,name')
      .eq('id', orgId)
      .limit(1)
      .maybeSingle()

    if (orgErr) return json({ error: `orgs: ${orgErr.message}` }, { status: 500 })

    const companyName = orgRow?.name?.trim() || 'our team'

    // thread must belong to org
    const { data: thread, error: tErr } = await sb
      .from('threads')
      .select('id, org_id, subject, from_email, from_name')
      .eq('id', threadId)
      .limit(1)
      .maybeSingle()

    if (tErr) return json({ error: `threads: ${tErr.message}` }, { status: 500 })
    if (!thread) return json({ error: 'Thread not found' }, { status: 404 })
    if (thread.org_id !== orgId) return json({ error: 'Thread not in org' }, { status: 403 })

    // ensure thread_state exists (create minimal if missing)
    const { data: st, error: stErr } = await sb
      .from('thread_state')
      .select('thread_id,status,is_lead')
      .eq('thread_id', threadId)
      .limit(1)
      .maybeSingle()

    if (stErr) return json({ error: `thread_state: ${stErr.message}` }, { status: 500 })

    if (!st) {
      const { error: insStErr } = await sb.from('thread_state').insert({
        org_id: orgId,
        thread_id: threadId,
        status: 'triaged',
        is_lead: null,
        lead_score: null,
      })
      if (insStErr) return json({ error: `thread_state insert: ${insStErr.message}` }, { status: 500 })
    }

    // If not forcing, reuse most recent READY draft
    if (!force) {
      const { data: existing, error: exErr } = await sb
        .from('drafts')
        .select('id,status,created_at')
        .eq('thread_id', threadId)
        .eq('status', 'ready')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (exErr) return json({ error: `drafts existing: ${exErr.message}` }, { status: 500 })

      if (existing) {
        await logEventSafe(sb, {
          source: 'drafts',
          event: 'generate_reused',
          correlation_id: correlationId,
          org_id: orgId,
          user_id: userId,
          meta: { thread_id: threadId, draft_id: existing.id },
        })
        let usageStatus: any = null
        try {
          const { data } = await sb.rpc('get_org_usage_limits_status', {
            p_org_id: orgId,
            p_day: new Date().toISOString().slice(0, 10),
          })
          usageStatus = data ?? null
        } catch {}
        return json({ ok: true, draftId: existing.id, reused: true, usageStatus })
      }
    }

    // If forcing, discard any existing READY draft(s)
    if (force) {
      const { error: discardErr } = await sb
        .from('drafts')
        .update({ status: 'discarded' })
        .eq('thread_id', threadId)
        .eq('status', 'ready')

      if (discardErr) return json({ error: `drafts discard: ${discardErr.message}` }, { status: 500 })
    }

    // last inbound message
    const { data: lastInbound, error: liErr } = await sb
      .from('messages')
      .select('body_text')
      .eq('thread_id', threadId)
      .eq('direction', 'inbound')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (liErr) return json({ error: `messages last inbound: ${liErr.message}` }, { status: 500 })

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
      subject: thread.subject ?? '',
      from: thread.from_email ?? '',
      customer_name_hint: thread.from_name ?? '',
      last_inbound_text: (lastInbound?.body_text ?? '').slice(0, 1400),
    })

    let resp: any
    try {
      resp = await openai.chat.completions.create({
        model: 'gpt-4.1-mini',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userMsg },
        ],
        temperature: 0.3,
      })
    } catch (e: any) {
      await logEventSafe(sb, {
        source: 'drafts',
        event: 'openai_error',
        severity: 'error',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: { thread_id: threadId, model: 'gpt-4.1-mini' },
        error: e?.message ?? String(e),
      })
      return json({ error: e?.message ?? 'OpenAI request failed' }, { status: 502 })
    }

    const text = resp.choices[0]?.message?.content ?? '{}'
    let out: any
    try {
      out = JSON.parse(text)
    } catch {
      out = {
        subject: 'Re: ' + (thread.subject ?? 'Your request'),
        body_text: `Thanks for reaching out to ${companyName} — we’d be happy to help. What’s the service address, best callback number, and what system or equipment are you having trouble with?`,
      }
    }

    // ai action log
    const { error: actErr } = await sb.from('ai_actions').insert({
      org_id: orgId,
      thread_id: threadId,
      action_type: 'draft_reply',
      model: 'gpt-4.1-mini',
      prompt_version: PROMPT_VERSION,
      output_json: out,
      tokens_in: resp.usage?.prompt_tokens ?? null,
      tokens_out: resp.usage?.completion_tokens ?? null,
    })
    if (actErr) return json({ error: `ai_actions: ${actErr.message}` }, { status: 500 })

    // insert new ready draft
    const { data: inserted, error: insErr } = await sb
      .from('drafts')
      .insert({
        org_id: orgId,
        thread_id: threadId,
        status: 'ready',
        subject: out.subject ?? null,
        body_text: out.body_text ?? '',
        body_html: null,
        created_by: user.id,
      })
      .select('id')
      .limit(1)
      .maybeSingle()

    if (insErr) return json({ error: `drafts insert: ${insErr.message}` }, { status: 500 })
    if (!inserted) return json({ error: 'Insert failed' }, { status: 500 })

    // update thread state
    const { error: upErr } = await sb
      .from('thread_state')
      .update({
        status: 'draft_ready',
        last_draft_at: new Date().toISOString(),
      })
      .eq('thread_id', threadId)

    if (upErr) return json({ error: `thread_state update: ${upErr.message}` }, { status: 500 })

    await logEventSafe(sb, {
      source: 'drafts',
      event: 'generate_success',
      correlation_id: correlationId,
      org_id: orgId,
      user_id: userId,
      meta: { thread_id: threadId, draft_id: inserted.id, reused: false },
    })

    try {
      await sb.rpc('increment_org_usage', {
        p_org_id: orgId,
        p_day: new Date().toISOString().slice(0, 10),
        p_drafts: 1,
      })
    } catch {}

    let usageStatus: any = null
    try {
      const { data } = await sb.rpc('get_org_usage_limits_status', {
        p_org_id: orgId,
        p_day: new Date().toISOString().slice(0, 10),
      })
      usageStatus = data ?? null
    } catch {}

    return json({ ok: true, draftId: inserted.id, reused: false, usageStatus })
  } catch (e: any) {
    const msg = e?.message ?? 'Unknown error'

    await logEventSafe(sb, {
      source: 'drafts',
      event: 'unhandled_error',
      severity: 'error',
      correlation_id: correlationId,
      org_id: orgId,
      user_id: userId,
      meta: { thread_id: threadId },
      error: msg,
    })

    return json({ error: msg }, { status: 500 })
  }
}