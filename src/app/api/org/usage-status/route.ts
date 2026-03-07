export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  orgId: z.string().uuid(),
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

  const orgId = parsed.data.orgId

  // membership check
  const { data: mem, error: memErr } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', orgId)
    .eq('user_id', user.id)
    .limit(1)
    .maybeSingle()

  if (memErr) return json({ error: memErr.message }, { status: 500 })
  if (!mem) return json({ error: 'Forbidden' }, { status: 403 })

  // ✅ derive tier from Stripe-backed org_subscriptions
  const { data: subRow, error: subErr } = await sb
    .from('org_subscriptions')
    .select('plan,status,current_period_end')
    .eq('org_id', orgId)
    .maybeSingle()

  if (subErr) {
    return json({ error: subErr.message }, { status: 500 })
  }

  const isGrowth =
    subRow?.plan === 'growth' &&
    (subRow?.status === 'active' || subRow?.status === 'trialing') &&
    (!subRow?.current_period_end || new Date(subRow.current_period_end).getTime() > Date.now())

  const tier = isGrowth ? 'growth' : 'starter'

  // base usage/limits from your existing RPC
  const day = new Date().toISOString().slice(0, 10)
  const { data, error } = await sb.rpc('get_org_usage_limits_status', {
    p_org_id: orgId,
    p_day: day,
  })

  if (error) return json({ error: error.message }, { status: 500 })

  const usageStatus = {
    ...(data ?? {}),
    tier,
  }

  return json({ ok: true, usageStatus })
}