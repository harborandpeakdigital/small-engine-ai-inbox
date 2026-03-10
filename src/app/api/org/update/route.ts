import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getUserFromAuthHeader } from '@/lib/auth-server'

const BodySchema = z.object({
  name: z.string().trim().min(2).max(80),
})

export async function POST(req: Request) {
  const user = await getUserFromAuthHeader(req.headers.get('authorization'))
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = BodySchema.safeParse(await req.json().catch(() => ({})))
  if (!body.success) {
    return NextResponse.json({ error: body.error.message }, { status: 400 })
  }

  const sb = supabaseAdmin()

  const { data: membership, error: membershipError } = await sb
    .from('org_members')
    .select('org_id')
    .eq('user_id', user.id)
    .limit(1)
    .maybeSingle()

  if (membershipError) {
    return NextResponse.json({ error: membershipError.message }, { status: 500 })
  }

  if (!membership?.org_id) {
    return NextResponse.json({ error: 'No org membership found' }, { status: 404 })
  }

  const { data: org, error: orgError } = await sb
    .from('orgs')
    .update({ name: body.data.name })
    .eq('id', membership.org_id)
    .select('*')
    .single()

  if (orgError) {
    return NextResponse.json({ error: orgError.message }, { status: 500 })
  }

  return NextResponse.json({ org })
}