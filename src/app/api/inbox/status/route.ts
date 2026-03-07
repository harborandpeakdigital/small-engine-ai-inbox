export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  inboxAccountId: z.string().uuid(),
})

function getCorrelationId(req: Request) {
  const incoming = req.headers.get('x-correlation-id')
  return incoming && incoming.length > 8 ? incoming : randomUUID()
}

export async function POST(req: Request) {
  const sb = supabaseAdmin()
  const correlationId = getCorrelationId(req)

  const json = (body: any, init?: ResponseInit) =>
    NextResponse.json({ ...body, correlationId }, init)

  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) return json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return json({ error: parsed.error.message }, { status: 400 })

  const inboxAccountId = parsed.data.inboxAccountId

  // Load inbox
  const { data: inbox, error: inboxErr } = await sb
    .from('inbox_accounts')
    .select('id, org_id, email_address, last_sync_at')
    .eq('id', inboxAccountId)
    .single()

  if (inboxErr || !inbox) return json({ error: inboxErr?.message ?? 'Inbox not found' }, { status: 404 })

  // Membership check
  const { data: mem, error: memErr } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', inbox.org_id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (memErr || !mem) return json({ error: 'Forbidden' }, { status: 403 })

  // Load sync state (may not exist yet)
  const { data: sync, error: syncErr } = await sb
    .from('inbox_sync_state')
    .select('last_status,last_synced_at,last_error,updated_at,last_correlation_id')
    .eq('inbox_account_id', inbox.id)
    .maybeSingle()

  if (syncErr) {
    return json({ error: syncErr.message }, { status: 500 })
  }

  return json({
    ok: true,
    inbox,
    sync: sync ?? {
      last_status: 'idle',
      last_synced_at: null,
      last_error: null,
      updated_at: null,
      last_correlation_id: null,
    },
  })
}