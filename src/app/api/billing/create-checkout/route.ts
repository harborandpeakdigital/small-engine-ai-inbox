import { NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'

function supabaseFromAuthHeader(req: Request) {
  const auth = req.headers.get('authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return { supabase: null, token: null }

  // Use anon + user JWT to verify identity (NO admin privileges here)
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

    // ✅ verify session
    const { data: userRes, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userRes?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = userRes.user.id

    // ✅ verify org membership using user-scoped client (RLS must allow org_members select)
    const { data: mem, error: memErr } = await supabase
      .from('org_members')
      .select('org_id')
      .eq('org_id', orgId)
      .eq('user_id', userId)
      .maybeSingle()

    if (memErr) {
      return NextResponse.json({ error: `Membership check failed: ${memErr.message}` }, { status: 403 })
    }
    if (!mem?.org_id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // ✅ now safe to use admin for writes
    const admin = supabaseAdmin()

    const { data: orgSub } = await admin
      .from('org_subscriptions')
      .select('*')
      .eq('org_id', orgId)
      .maybeSingle()

    let customerId = orgSub?.stripe_customer_id

    if (!customerId) {
      const customer = await stripe.customers.create({
        metadata: { org_id: orgId },
      })
      customerId = customer.id

      await admin.from('org_subscriptions').upsert({
        org_id: orgId,
        stripe_customer_id: customerId,
      })
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: process.env.STRIPE_GROWTH_PRICE_ID!, quantity: 1 }],
      success_url: `${returnUrl}?upgrade=success`,
      cancel_url: `${returnUrl}?upgrade=cancel`,
      allow_promotion_codes: true,
    })

    return NextResponse.json({ url: session.url })
  } catch (err: any) {
    console.error('create-checkout error', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}