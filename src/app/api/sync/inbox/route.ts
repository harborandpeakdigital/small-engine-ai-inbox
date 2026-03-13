export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getGmailClient, normalizeGmailError, GmailReconnectRequiredError } from '@/lib/gmail'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  inboxAccountId: z.string().uuid(),
  maxThreads: z.number().int().min(1).max(50).default(25),
})

function stripHtml(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

function getCorrelationId(req: Request) {
  const incoming = req.headers.get('x-correlation-id')
  return incoming && incoming.length > 8 ? incoming : randomUUID()
}

function formatGmailAfterDate(value: string | Date) {
  const d = value instanceof Date ? value : new Date(value)
  const year = d.getUTCFullYear()
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${year}/${month}/${day}`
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
    // never block sync on logging
  }
}

export async function POST(req: Request) {
  const sb = supabaseAdmin()
  const correlationId = getCorrelationId(req)

  const json = (body: any, init?: ResponseInit) =>
    NextResponse.json({ ...body, correlationId }, init)

  let userId: string | null = null
  let orgId: string | null = null
  let inboxAccountId: string | null = null

  try {
    const user = await getUserFromAuthHeader(req.headers.get('authorization'))
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 })
    userId = user.id

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return json({ error: parsed.error.message }, { status: 400 })

    inboxAccountId = parsed.data.inboxAccountId
    const maxThreads = parsed.data.maxThreads

    const { data: inbox, error: inboxErr } = await sb
      .from('inbox_accounts')
      .select('id, org_id, email_address, sync_from_date')
      .eq('id', inboxAccountId)
      .single()

    if (inboxErr || !inbox) {
      return json({ error: inboxErr?.message ?? 'Inbox not found' }, { status: 404 })
    }
    orgId = inbox.org_id

    const { data: mem, error: memErr } = await sb
      .from('org_members')
      .select('org_id')
      .eq('org_id', inbox.org_id)
      .eq('user_id', user.id)
      .maybeSingle()

    if (memErr || !mem) return json({ error: 'Forbidden' }, { status: 403 })

    await logEventSafe(sb, {
      source: 'sync',
      event: 'sync_requested',
      correlation_id: correlationId,
      org_id: orgId,
      user_id: userId,
      meta: { inbox_account_id: inbox.id, max_threads: maxThreads },
    })

    const { data: locked, error: lockErr } = await sb.rpc('try_lock_inbox_sync', {
      p_inbox_account_id: inbox.id,
    })

    if (lockErr) {
      await logEventSafe(sb, {
        source: 'sync',
        event: 'lock_error',
        severity: 'error',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: { inbox_account_id: inbox.id },
        error: lockErr.message,
      })
      return json({ error: lockErr.message }, { status: 500 })
    }

    if (!locked) {
      await logEventSafe(sb, {
        source: 'sync',
        event: 'sync_skipped_in_progress',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: { inbox_account_id: inbox.id },
      })
      return json({ ok: true, skipped: true, reason: 'sync_in_progress' })
    }

    try {
      await logEventSafe(sb, {
        source: 'sync',
        event: 'sync_started',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: { inbox_account_id: inbox.id },
      })

      await sb.from('inbox_sync_state').upsert({
        inbox_account_id: inbox.id,
        org_id: inbox.org_id,
        last_status: 'running',
        last_error: null,
        last_synced_at: null,
        last_correlation_id: correlationId,
      } as any)

      const { data: tokensRow, error: tokErr } = await sb
        .from('inbox_tokens')
        .select('access_token, refresh_token, expiry')
        .eq('inbox_account_id', inbox.id)
        .single()

      if (tokErr || !tokensRow) {
        const errMsg = tokErr?.message ?? 'Missing inbox tokens'

        await sb.from('inbox_sync_state').upsert({
          inbox_account_id: inbox.id,
          org_id: inbox.org_id,
          last_status: 'error',
          last_error: errMsg,
          last_synced_at: null,
          last_correlation_id: correlationId,
        } as any)

        await logEventSafe(sb, {
          source: 'sync',
          event: 'tokens_missing',
          severity: 'error',
          correlation_id: correlationId,
          org_id: orgId,
          user_id: userId,
          meta: { inbox_account_id: inbox.id },
          error: errMsg,
        })

        return json({ error: errMsg }, { status: 400 })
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

      let syncFromDateIso = inbox.sync_from_date as string | null

      if (!syncFromDateIso) {
        syncFromDateIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

        const { error: syncFromErr } = await sb
          .from('inbox_accounts')
          .update({ sync_from_date: syncFromDateIso })
          .eq('id', inbox.id)

        if (syncFromErr) {
          throw new Error(`Failed to initialize sync_from_date: ${syncFromErr.message}`)
        }

        await logEventSafe(sb, {
          source: 'sync',
          event: 'sync_from_date_initialized',
          correlation_id: correlationId,
          org_id: orgId,
          user_id: userId,
          meta: {
            inbox_account_id: inbox.id,
            sync_from_date: syncFromDateIso,
          },
        })
      }

      const gmailAfterDate = formatGmailAfterDate(syncFromDateIso)
      const gmailQuery = `after:${gmailAfterDate}`

      await logEventSafe(sb, {
        source: 'sync',
        event: 'sync_query_built',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: {
          inbox_account_id: inbox.id,
          gmail_query: gmailQuery,
          sync_from_date: syncFromDateIso,
        },
      })

      const threadsList = await gmail.users.threads.list({
        userId: 'me',
        q: gmailQuery,
        maxResults: maxThreads,
      })

      const providerThreads = threadsList.data.threads ?? []
      const upsertedThreadIds: string[] = []

      let upsertedMessages = 0

      for (const t of providerThreads) {
        if (!t.id) continue

        const full = await gmail.users.threads.get({
          userId: 'me',
          id: t.id,
          format: 'full',
        })

        const messages = full.data.messages ?? []
        if (messages.length === 0) continue

        const lastMsg = messages[messages.length - 1]
        const headers = lastMsg.payload?.headers ?? []
        const subject = headers.find((h) => h.name?.toLowerCase() === 'subject')?.value ?? null
        const from = headers.find((h) => h.name?.toLowerCase() === 'from')?.value ?? null
        const dateHeader = headers.find((h) => h.name?.toLowerCase() === 'date')?.value ?? null
        const lastMessageAt = dateHeader ? new Date(dateHeader).toISOString() : new Date().toISOString()

        const fromEmail = from?.match(/<([^>]+)>/)?.[1] ?? from ?? null
        const fromName = from?.includes('<') ? from.split('<')[0].trim().replace(/"|'/g, '') : null
        const snippet = (lastMsg.snippet ?? '').slice(0, 200)

        const { data: threadRow, error: threadErr } = await sb
          .from('threads')
          .upsert(
            {
              org_id: inbox.org_id,
              inbox_account_id: inbox.id,
              provider_thread_id: t.id,
              subject,
              snippet,
              from_email: fromEmail,
              from_name: fromName,
              last_message_at: lastMessageAt,
            },
            { onConflict: 'inbox_account_id,provider_thread_id' }
          )
          .select('id')
          .single()

        if (threadErr || !threadRow) continue
        upsertedThreadIds.push(threadRow.id)

        const { data: existingThreadState } = await sb
  .from('thread_state')
  .select('thread_id')
  .eq('thread_id', threadRow.id)
  .maybeSingle()

if (!existingThreadState) {
  await sb.from('thread_state').insert({
    thread_id: threadRow.id,
    org_id: inbox.org_id,
    status: 'new',
    last_inbound_at: null,
    last_outbound_at: null,
  })
}

        for (const m of messages) {
          if (!m.id) continue

          const mh = m.payload?.headers ?? []
          const mFrom = mh.find((h) => h.name?.toLowerCase() === 'from')?.value ?? null
          const mTo = mh.find((h) => h.name?.toLowerCase() === 'to')?.value ?? null
          const mDate = mh.find((h) => h.name?.toLowerCase() === 'date')?.value ?? null
          const sentAt = mDate ? new Date(mDate).toISOString() : null

          const direction =
            (mFrom ?? '').toLowerCase().includes(inbox.email_address.toLowerCase()) ? 'outbound' : 'inbound'

          const toEmails = mTo
            ? mTo.split(',').map((s) => s.trim().match(/<([^>]+)>/)?.[1] ?? s.trim())
            : []

          await sb.from('messages').upsert(
            {
              org_id: inbox.org_id,
              thread_id: threadRow.id,
              provider_message_id: m.id,
              direction,
              sent_at: sentAt,
              from_email: (mFrom?.match(/<([^>]+)>/)?.[1] ?? mFrom ?? null) as any,
              to_emails: toEmails,
              raw_subject: subject,
              body_text: stripHtml(m.snippet ?? ''),
              body_html: null,
            },
            { onConflict: 'thread_id,provider_message_id' }
          )

          upsertedMessages += 1
        }
      }

      const nowIso = new Date().toISOString()

      await sb.from('inbox_accounts').update({ last_sync_at: nowIso }).eq('id', inbox.id)

      await sb.from('inbox_sync_state').upsert({
        inbox_account_id: inbox.id,
        org_id: inbox.org_id,
        last_status: 'ok',
        last_error: null,
        last_synced_at: nowIso,
        last_correlation_id: correlationId,
      } as any)

      try {
        await sb.rpc('increment_org_usage', {
          p_org_id: orgId,
          p_day: new Date().toISOString().slice(0, 10),
          p_synced: upsertedThreadIds.length,
        })
      } catch {}

      await logEventSafe(sb, {
        source: 'sync',
        event: 'sync_completed',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: {
          inbox_account_id: inbox.id,
          max_threads: maxThreads,
          provider_threads_seen: providerThreads.length,
          upserted_threads: upsertedThreadIds.length,
          upserted_messages: upsertedMessages,
          gmail_query: gmailQuery,
          sync_from_date: syncFromDateIso,
        },
      })

      return json({
        ok: true,
        syncedThreads: upsertedThreadIds.length,
        providerThreads: providerThreads.length,
        upsertedMessages,
        syncFromDate: syncFromDateIso,
      })
    } catch (e: any) {
      const normalized = normalizeGmailError(e)
      const isReconnect = normalized instanceof GmailReconnectRequiredError
      const msg = normalized?.message ?? 'Unknown sync error'

      await sb.from('inbox_sync_state').upsert({
        inbox_account_id: inbox.id,
        org_id: inbox.org_id,
        last_status: 'error',
        last_error: msg,
        last_synced_at: null,
        last_correlation_id: correlationId,
      } as any)

      await logEventSafe(sb, {
        source: 'sync',
        event: isReconnect ? 'gmail_reconnect_required' : 'sync_error',
        severity: 'error',
        correlation_id: correlationId,
        org_id: orgId,
        user_id: userId,
        meta: {
          inbox_account_id: inbox.id,
          code: isReconnect ? normalized.code : null,
        },
        error: msg,
      })

      if (isReconnect) {
        return json(
          {
            error: msg,
            code: normalized.code,
          },
          { status: 401 }
        )
      }

      return json({ error: msg }, { status: 500 })
    } finally {
      await sb.rpc('unlock_inbox_sync', { p_inbox_account_id: inbox.id })
    }
  } catch (e: any) {
    const msg = e?.message ?? 'Unknown error'

    await logEventSafe(sb, {
      source: 'sync',
      event: 'unhandled_error',
      severity: 'error',
      correlation_id: correlationId,
      org_id: orgId,
      user_id: userId,
      meta: { inbox_account_id: inboxAccountId },
      error: msg,
    })

    return json({ error: msg }, { status: 500 })
  }
}