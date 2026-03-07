import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  orgName: z.string().min(2).max(80),
})

export async function POST(req: Request) {
  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!body.success) return NextResponse.json({ error: body.error.message }, { status: 400 })

  const sb = supabaseAdmin()

  // Create org
  const { data: org, error: orgErr } = await sb
    .from('orgs')
    .insert({ name: body.data.orgName })
    .select('*')
    .single()

  if (orgErr) return NextResponse.json({ error: orgErr.message }, { status: 500 })

  // Membership
  const { error: memErr } = await sb.from('org_members').insert({
    org_id: org.id,
    user_id: user.id,
    role: 'owner',
  })
  if (memErr) return NextResponse.json({ error: memErr.message }, { status: 500 })

  // Profile (optional)
  await sb.from('profiles').upsert({
    user_id: user.id,
    full_name: user.user_metadata?.full_name ?? null,
  })

  return NextResponse.json({ org })
}