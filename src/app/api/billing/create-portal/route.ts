import { NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'

function supabaseFromAuthHeader(req: Request) {
  const auth = req.headers.get('authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return { supabase: null, token: null }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }
  )

  return { supabase, token }
}

export async function POST(req: Request) {
  try {
    const { orgId, returnUrl } = await req.json()

    if (!orgId) {
      return NextResponse.json({ error: 'Missing orgId' }, { status: 400 })
    }

    const { supabase } = supabaseFromAuthHeader(req)
    if (!supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: userRes, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userRes?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = userRes.user.id

    const { data: mem, error: memErr } = await supabase
      .from('org_members')
      .select('org_id')
      .eq('org_id', orgId)
      .eq('user_id', userId)
      .maybeSingle()

    if (memErr) {
      return NextResponse.json(
        { error: `Membership check failed: ${memErr.message}` },
        { status: 403 }
      )
    }

    if (!mem?.org_id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const admin = supabaseAdmin()

    const { data: orgSub, error: orgSubErr } = await admin
      .from('org_subscriptions')
      .select('stripe_customer_id')
      .eq('org_id', orgId)
      .maybeSingle()

    if (orgSubErr) {
      console.error('create-portal org_subscriptions lookup error', orgSubErr)
      return NextResponse.json({ error: 'Failed to load subscription' }, { status: 500 })
    }

    const customerId = orgSub?.stripe_customer_id
    if (!customerId) {
      return NextResponse.json(
        { error: 'No Stripe customer found for this organization' },
        { status: 404 }
      )
    }

    const safeReturnUrl =
      returnUrl ||
      process.env.APP_URL ||
      process.env.NEXT_PUBLIC_BASE_URL ||
      '/'

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: safeReturnUrl,
    })

    return NextResponse.json({ url: session.url })
  } catch (err: any) {
    console.error('create-portal error', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}