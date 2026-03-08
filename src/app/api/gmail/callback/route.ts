export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { google } from 'googleapis'
import { getOAuth2Client } from '@/lib/google-oauth'
import { supabaseAdmin } from '@/lib/supabase-admin'

type OAuthState = {
  userId: string
  reconnect?: boolean
  inboxAccountId?: string | null
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const code = searchParams.get('code')
    const rawState = searchParams.get('state')

    if (!code || !rawState) {
      return NextResponse.json({ error: 'Missing code/state' }, { status: 400 })
    }

    let parsedState: OAuthState | null = null

    try {
      parsedState = JSON.parse(rawState) as OAuthState
    } catch {
      parsedState = { userId: rawState, reconnect: false, inboxAccountId: null }
    }

    if (!parsedState?.userId) {
      return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 })
    }

    const oauth2 = getOAuth2Client()
    const { tokens } = await oauth2.getToken(code)
    oauth2.setCredentials(tokens)

    const oauth2Api = google.oauth2({ auth: oauth2, version: 'v2' })
    const me = await oauth2Api.userinfo.get()
    const email = me.data.email

    if (!email) {
      return NextResponse.json({ error: 'Could not read email' }, { status: 400 })
    }

    const sb = supabaseAdmin()

    const { data: membership, error: memErr } = await sb
      .from('org_members')
      .select('org_id')
      .eq('user_id', parsedState.userId)
      .limit(1)
      .maybeSingle()

    if (memErr || !membership) {
      console.error('gmail callback membership lookup failed', {
        memErr,
        parsedState,
      })
      return NextResponse.json(
        { error: memErr?.message ?? 'No org membership found' },
        { status: 400 }
      )
    }

    let inbox:
      | {
          id: string
          org_id: string
          email_address: string
        }
      | null = null

    if (parsedState.reconnect && parsedState.inboxAccountId) {
      const { data: existingInbox, error: existingInboxErr } = await sb
        .from('inbox_accounts')
        .select('id, org_id, email_address')
        .eq('id', parsedState.inboxAccountId)
        .eq('org_id', membership.org_id)
        .maybeSingle()

      if (existingInboxErr || !existingInbox) {
        console.error('gmail reconnect inbox lookup failed', {
          existingInboxErr,
          parsedState,
          membership,
        })
        return NextResponse.json(
          { error: existingInboxErr?.message ?? 'Inbox account not found for reconnect' },
          { status: 400 }
        )
      }

      if (
        !existingInbox.email_address ||
        existingInbox.email_address.toLowerCase() !== email.toLowerCase()
      ) {
        console.error('gmail reconnect email mismatch', {
          existingEmail: existingInbox.email_address,
          oauthEmail: email,
          parsedState,
        })
        return NextResponse.json(
          { error: 'Reconnected Gmail account does not match the existing inbox address' },
          { status: 400 }
        )
      }

      inbox = existingInbox
    } else {
      const { data: upsertedInbox, error: inboxErr } = await sb
        .from('inbox_accounts')
        .upsert(
          {
            org_id: membership.org_id,
            email_address: email,
            provider: 'gmail',
            display_name: me.data.name ?? null,
            last_sync_at: null,
          },
          { onConflict: 'org_id,email_address' }
        )
        .select('id, org_id, email_address')
        .maybeSingle()

      if (inboxErr || !upsertedInbox) {
        console.error('gmail callback inbox upsert failed', {
          inboxErr,
          membership,
          email,
        })
        return NextResponse.json(
          { error: inboxErr?.message ?? 'Failed to upsert inbox' },
          { status: 500 }
        )
      }

      inbox = upsertedInbox
    }

    const { data: existingTokenRow, error: existingTokenErr } = await sb
      .from('inbox_tokens')
      .select('refresh_token')
      .eq('inbox_account_id', inbox.id)
      .maybeSingle()

    if (existingTokenErr) {
      console.error('gmail callback existing token lookup failed', {
        existingTokenErr,
        inboxId: inbox.id,
      })
      return NextResponse.json(
        { error: existingTokenErr.message },
        { status: 500 }
      )
    }

    const expiry =
      typeof tokens.expiry_date === 'number'
        ? new Date(tokens.expiry_date).toISOString()
        : null

    const refreshTokenToStore =
      tokens.refresh_token ?? existingTokenRow?.refresh_token ?? null

    const { error: tokErr } = await sb
      .from('inbox_tokens')
      .upsert(
        {
          inbox_account_id: inbox.id,
          access_token: tokens.access_token ?? null,
          refresh_token: refreshTokenToStore,
          token_type: tokens.token_type ?? null,
          scope: typeof tokens.scope === 'string' ? tokens.scope : null,
          expiry,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'inbox_account_id' }
      )

    if (tokErr) {
      console.error('gmail callback token upsert failed', {
        tokErr,
        inboxId: inbox.id,
        hasAccessToken: !!tokens.access_token,
        hasRefreshToken: !!refreshTokenToStore,
      })
      return NextResponse.json({ error: tokErr.message }, { status: 500 })
    }

    const appUrl = process.env.APP_URL ?? 'http://localhost:3000'
    const suffix = parsedState.reconnect ? 'reconnected' : 'connected'
    return NextResponse.redirect(`${appUrl}/?gmail=${suffix}`)
  } catch (e: any) {
    console.error('gmail callback fatal error', e)
    return NextResponse.json(
      { error: e?.message ?? 'OAuth callback failed' },
      { status: 500 }
    )
  }
}