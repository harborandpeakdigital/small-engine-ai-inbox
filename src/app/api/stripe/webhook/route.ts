import { NextResponse } from 'next/server'
import { stripe } from '@/lib/stripe-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import Stripe from 'stripe'

export const runtime = 'nodejs'

async function updateSubscriptionFromStripeSubscription(sub: Stripe.Subscription) {
  const supabase = supabaseAdmin()
  const customerId = sub.customer as string

  const updatePayload: Record<string, any> = {
    stripe_subscription_id: sub.id,
    status: sub.status,
    plan: 'growth',
    tier: 'growth',
    updated_at: new Date().toISOString(),
  }

  const currentPeriodEnd = (sub as any).current_period_end as number | undefined
  if (typeof currentPeriodEnd === 'number') {
    updatePayload.current_period_end = new Date(currentPeriodEnd * 1000).toISOString()
  }

  const { data, error } = await supabase
    .from('org_subscriptions')
    .update(updatePayload)
    .eq('stripe_customer_id', customerId)
    .select('org_id, stripe_customer_id, stripe_subscription_id, plan, tier, status')

  if (error) {
    console.error('stripe webhook org_subscriptions update failed', {
      customerId,
      subscriptionId: sub.id,
      error,
    })
    throw new Error(`Failed to update org_subscriptions: ${error.message}`)
  }

  if (!data || data.length === 0) {
    console.error('stripe webhook found no org_subscriptions row for customer', {
      customerId,
      subscriptionId: sub.id,
      status: sub.status,
    })
    throw new Error(`No org_subscriptions row found for stripe_customer_id=${customerId}`)
  }

  console.log('stripe webhook updated subscription row', {
    customerId,
    subscriptionId: sub.id,
    updatedRows: data.length,
    row: data[0],
  })
}

export async function POST(req: Request) {
  const body = await req.text()
  const sig = req.headers.get('stripe-signature')

  if (!sig) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 })
  }

  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(
      body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    )
  } catch (err: any) {
    console.error('stripe webhook signature verification failed', err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    console.log('stripe webhook received', {
      type: event.type,
      id: event.id,
    })

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session

      console.log('checkout.session.completed', {
        sessionId: session.id,
        customerId: session.customer,
        subscriptionId: session.subscription,
        mode: session.mode,
      })

      if (session.subscription) {
        const sub = await stripe.subscriptions.retrieve(session.subscription as string)
        await updateSubscriptionFromStripeSubscription(sub)
      }
    }

    if (
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.created'
    ) {
      const sub = event.data.object as Stripe.Subscription
      await updateSubscriptionFromStripeSubscription(sub)
    }

    if (event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as Stripe.Subscription
      const customerId = sub.customer as string
      const supabase = supabaseAdmin()

      const { data, error } = await supabase
        .from('org_subscriptions')
        .update({
          status: 'canceled',
          plan: 'starter',
          tier: 'starter',
          updated_at: new Date().toISOString(),
        })
        .eq('stripe_customer_id', customerId)
        .select('org_id, stripe_customer_id, stripe_subscription_id, plan, tier, status')

      if (error) {
        console.error('stripe webhook cancel update failed', {
          customerId,
          subscriptionId: sub.id,
          error,
        })
        throw new Error(`Failed to cancel org_subscriptions row: ${error.message}`)
      }

      if (!data || data.length === 0) {
        console.error('stripe webhook cancel found no row', {
          customerId,
          subscriptionId: sub.id,
        })
        throw new Error(`No org_subscriptions row found for canceled customer ${customerId}`)
      }

      console.log('stripe webhook canceled subscription row', {
        customerId,
        subscriptionId: sub.id,
        row: data[0],
      })
    }

    return NextResponse.json({ received: true })
  } catch (err: any) {
    console.error('stripe webhook handler failed', err)
    return NextResponse.json(
      { error: err?.message ?? 'Webhook handler failed' },
      { status: 500 }
    )
  }
}