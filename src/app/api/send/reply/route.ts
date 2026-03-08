export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'
import {
  getGmailClient,
  base64UrlEncode,
  normalizeGmailError,
  GmailReconnectRequiredError,
} from '@/lib/gmail'

const BodySchema = z.object({
  draftId: z.string().uuid(),
  bodyText: z.string().optional(),
})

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
    // never block send flow on logging
  }
}

async function safeResetSend(sb: ReturnType<typeof supabaseAdmin>, draftId: string, userId: string) {
  try {
    await sb.rpc('reset_send_draft', { p_draft_id: draftId, p_user_id: userId })
  } catch {
    // swallow
  }
}

export async function POST(req: Request) {
  const sb = supabaseAdmin()
  const correlationId = getCorrelationId(req)

  let userId: string | null = null
  let orgId: string | null = null
  let threadId: string | null = null
  let draftId: string | null = null
  let sendRequestId: string | null = null

  // Tracks whether Gmail send has already occurred.
  // If Gmail send has NOT happened yet and we error, we should reset the lock.
  let gmailSent = false
  let providerMessageId: string | null = null

  try {
    const user = await getUserFromAuthHeader(req.headers.get('authorization'))
    if (!user) return NextResponse.json({ error: 'Unauthorized', correlationId }, { status: 401 })
    userId = user.id

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues, correlationId }, { status: 400 })
    }
    draftId = parsed.data.draftId

    const { data: beginRows, error: beginErr } = await sb.rpc('begin_send_draft', {
      p_draft_id: draftId,
      p_user_id: user.id,
    })

    if (beginErr) {
      await logEventSafe(sb, {
        source: 'send',
        event: 'begin_error',
        severity: 'error',
        correlation_id: correlationId,
        user_id: userId,
        meta: { draft_id: draftId },
        error: beginErr.message,
      })
      return NextResponse.json({ error: beginErr.message, correlationId }, { status: 500 })
    }

    const begin = beginRows?.[0]
    if (!begin) {
      await logEventSafe(sb, {
        source: 'send',
        event: 'begin_empty',
        severity: 'error',
        correlation_id: correlationId,
        user_id: userId,
        meta: { draft_id: draftId },
        error: 'begin_send_draft returned empty',
      })
      return NextResponse.json({ error: 'begin_send_draft returned empty', correlationId }, { status: 500 })
    }

    if (!begin.ok) {
      const status = begin.code === 'in_flight' ? 409 : begin.code === 'forbidden' ? 403 : 400
      await logEventSafe(sb, {
        source: 'send',
        event: 'begin_not_ok',
        severity: status === 409 ? 'info' : 'warn',
        correlation_id: correlationId,
        user_id: userId,
        org_id: begin.org_id ?? null,
        meta: { draft_id: draftId, code: begin.code, message: begin.message },
      })
      return NextResponse.json({ error: begin.code, message: begin.message, correlationId }, { status })
    }

    if (begin.code === 'already_sent') {
      await logEventSafe(sb, {
        source: 'send',
        event: 'already_sent',
        correlation_id: correlationId,
        user_id: userId,
        org_id: begin.org_id ?? null,
        meta: { draft_id: draftId },
      })
      return NextResponse.json({ ok: true, idempotent: true, correlationId })
    }

    orgId = begin.org_id as string
    threadId = begin.thread_id as string
    sendRequestId = begin.send_request_id as string

    await logEventSafe(sb, {
      source: 'send',
      event: 'send_begin',
      correlation_id: correlationId,
      user_id: userId,
      org_id: orgId,
      meta: { draft_id: draftId, thread_id: threadId, send_request_id: sendRequestId },
    })

    const bodyTextToSend = (parsed.data.bodyText ?? begin.body_text ?? '').toString().trim()
    if (!bodyTextToSend) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: 'Empty body', correlationId }, { status: 400 })
    }

    const { data: thread, error: tErr } = await sb
      .from('threads')
      .select('id, inbox_account_id, provider_thread_id, subject, from_email')
      .eq('id', threadId)
      .limit(1)
      .maybeSingle()

    if (tErr) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: tErr.message, correlationId }, { status: 500 })
    }
    if (!thread) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: 'Thread not found', correlationId }, { status: 404 })
    }

    const { data: inbox, error: iErr } = await sb
      .from('inbox_accounts')
      .select('id, org_id, email_address')
      .eq('id', thread.inbox_account_id)
      .limit(1)
      .maybeSingle()

    if (iErr) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: iErr.message, correlationId }, { status: 500 })
    }
    if (!inbox) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: 'Inbox account not found', correlationId }, { status: 404 })
    }

    if (inbox.org_id !== orgId) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: 'Org mismatch', correlationId }, { status: 403 })
    }

    const { data: tokensRow, error: tokErr } = await sb
      .from('inbox_tokens')
      .select('access_token, refresh_token, expiry')
      .eq('inbox_account_id', inbox.id)
      .limit(1)
      .maybeSingle()

    if (tokErr) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: tokErr.message, correlationId }, { status: 500 })
    }
    if (!tokensRow) {
      await safeResetSend(sb, draftId, user.id)
      return NextResponse.json({ error: 'Missing inbox tokens', correlationId }, { status: 400 })
    }

    const expiryMs =
      tokensRow.expiry == null
        ? null
        : typeof tokensRow.expiry === 'number'
          ? tokensRow.expiry
          : new Date(tokensRow.expiry as any).getTime()

    const gmail = getGmailClient({
      access_token: tokensRow.access_token,
      refresh_token: tokensRow.refresh_token,
      expiry_date: Number.isFinite(expiryMs) ? expiryMs : null,
    })

    const to = thread.from_email
    const subject = (begin.subject ?? `Re: ${thread.subject ?? ''}`) as string

    const rawEmail =
      `To: ${to}\r\n` +
      `From: ${inbox.email_address}\r\n` +
      `Subject: ${subject}\r\n` +
      `X-HVACAI-Draft-Id: ${draftId}\r\n` +
      `X-HVACAI-Org-Id: ${orgId}\r\n` +
      `X-HVACAI-Thread-Id: ${threadId}\r\n` +
      `X-HVACAI-Send-Request-Id: ${sendRequestId}\r\n` +
      `MIME-Version: 1.0\r\n` +
      `Content-Type: text/plain; charset="UTF-8"\r\n` +
      `Content-Transfer-Encoding: 7bit\r\n` +
      `\r\n` +
      `${bodyTextToSend}`

    const encoded = base64UrlEncode(rawEmail)

try {
  const sent = await gmail.users.messages.send({
    userId: 'me',
    requestBody: {
      raw: encoded,
      threadId: thread.provider_thread_id,
    },
  })

  providerMessageId = sent.data.id ?? null
  if (!providerMessageId) throw new Error('Gmail send missing message id')
  gmailSent = true
} catch (e: any) {
  if (e instanceof GmailReconnectRequiredError) {
    await safeResetSend(sb, draftId, user.id)
    return NextResponse.json({ error: 'Gmail reconnect required', correlationId }, { status: 401 })
  }
  throw e
}

const { data: finRows, error: finErr } = await sb.rpc('finalize_send_draft', {
      p_draft_id: draftId,
      p_user_id: user.id,
      p_provider_message_id: providerMessageId,
      p_from_email: inbox.email_address,
      p_to_email: to,
      p_subject: subject,
      p_body_text: bodyTextToSend,
    })

    if (finErr) {
      await logEventSafe(sb, {
        source: 'send',
        event: 'finalize_failed',
        severity: 'error',
        correlation_id: correlationId,
        user_id: userId,
        org_id: orgId,
        meta: {
          draft_id: draftId,
          thread_id: threadId,
          provider_message_id: providerMessageId,
          send_request_id: sendRequestId,
        },
        error: finErr.message,
      })

      // Do NOT reset lock: Gmail already sent.
      return NextResponse.json(
        { error: 'finalize_failed', message: finErr.message, providerMessageId, correlationId },
        { status: 500 }
      )
    }

    const fin = finRows?.[0]
    if (!fin?.ok) {
      await logEventSafe(sb, {
        source: 'send',
        event: 'finalize_not_ok',
        severity: 'error',
        correlation_id: correlationId,
        user_id: userId,
        org_id: orgId,
        meta: { fin, draft_id: draftId, thread_id: threadId, provider_message_id: providerMessageId, send_request_id: sendRequestId },
      })

      return NextResponse.json(
        { error: fin?.code ?? 'finalize_not_ok', message: fin?.message, providerMessageId, correlationId },
        { status: 500 }
      )
    }

    await logEventSafe(sb, {
      source: 'send',
      event: 'send_success',
      correlation_id: correlationId,
      user_id: userId,
      org_id: orgId,
      meta: { draft_id: draftId, thread_id: threadId, provider_message_id: providerMessageId, send_request_id: sendRequestId },
    })

    // ✅ usage tracking
try {
  await sb.rpc('increment_org_usage', {
    p_org_id: orgId,
    p_day: new Date().toISOString().slice(0, 10),
    p_emails: 1,
  })
} catch {}

// ✅ soft plan limits status (monthly)
let usageStatus: any = null
try {
  const { data } = await sb.rpc('get_org_usage_limits_status', {
    p_org_id: orgId,
    p_day: new Date().toISOString().slice(0, 10),
  })
  usageStatus = data ?? null
} catch {}

    return NextResponse.json({ ok: true, providerMessageId, correlationId, usageStatus })
    } catch (e: any) {
    const normalized = normalizeGmailError(e)
    const isReconnect = normalized instanceof GmailReconnectRequiredError
    const msg = normalized?.message ?? 'Unknown error'

    // ✅ If Gmail was NOT sent yet and we have a locked draft, reset so user can retry.
    if (!gmailSent && draftId && userId) {
      await safeResetSend(sb, draftId, userId)
    }

    await logEventSafe(sb, {
      source: 'send',
      event: isReconnect ? 'gmail_reconnect_required_unhandled' : 'unhandled_error',
      severity: 'error',
      correlation_id: correlationId,
      user_id: userId,
      org_id: orgId,
      meta: {
        draft_id: draftId,
        thread_id: threadId,
        send_request_id: sendRequestId,
        code: isReconnect ? normalized.code : null,
      },
      error: msg,
    })

    if (isReconnect) {
      return NextResponse.json(
        {
          error: msg,
          code: normalized.code,
          correlationId,
        },
        { status: 401 }
      )
    }

    return NextResponse.json({ error: msg, correlationId }, { status: 500 })
  }
}