export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  orgId: z.string().uuid(),
  threadId: z.string().uuid(),

  // all optional updates:
  status: z.string().optional(),
  is_lead: z.boolean().nullable().optional(),
  lead_score: z.number().int().min(0).max(100).nullable().optional(),
  lead_type: z.string().nullable().optional(),
  urgency: z.string().nullable().optional(),

  customer_name: z.string().nullable().optional(),
  customer_phone: z.string().nullable().optional(),
  customer_address: z.string().nullable().optional(),
  job_notes: z.string().nullable().optional(),

  needs_human_review: z.boolean().optional(),

  is_job_opportunity: z.boolean().nullable().optional(),
  customer_intent: z.string().nullable().optional(),
  job_summary: z.string().nullable().optional(),
  estimated_job_value: z.number().int().min(0).nullable().optional(),
  value_confidence: z.number().int().min(0).max(100).nullable().optional(),
})

export async function POST(req: Request) {
  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 })

  const sb = supabaseAdmin()
  const { orgId, threadId, ...patch } = parsed.data

  // membership check
  const { data: mem } = await sb
    .from('org_members')
    .select('org_id')
    .eq('org_id', orgId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!mem) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // ensure thread belongs to org (prevents cross-org patching)
  const { data: thread, error: threadError } = await sb
    .from('threads')
    .select('id,org_id')
    .eq('id', threadId)
    .single()

  if (threadError) return NextResponse.json({ error: threadError.message }, { status: 500 })
  if (!thread) return NextResponse.json({ error: 'Thread not found' }, { status: 404 })
  if (thread.org_id !== orgId) return NextResponse.json({ error: 'Thread not in org' }, { status: 403 })

  const now = new Date().toISOString()

  // Only include keys that were actually passed
  const update: Record<string, any> = {}
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) update[k] = v
  }
  update.updated_at = now

  const { data, error } = await sb
    .from('thread_state')
    .upsert(
      {
        org_id: orgId,
        thread_id: threadId,
        ...update,
      },
      { onConflict: 'thread_id' }
    )
    .select('*')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, state: data })
}