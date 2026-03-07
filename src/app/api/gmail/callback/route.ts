export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { google } from 'googleapis'
import { getOAuth2Client } from '@/lib/google-oauth'
import { supabaseAdmin } from '@/lib/supabase-admin'

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const code = searchParams.get('code')
    const stateUserId = searchParams.get('state') // MVP: user.id

    if (!code || !stateUserId) {
      return NextResponse.json({ error: 'Missing code/state' }, { status: 400 })
    }

    const oauth2 = getOAuth2Client()
    const { tokens } = await oauth2.getToken(code)
    oauth2.setCredentials(tokens)

    // Get email address
    const oauth2Api = google.oauth2({ auth: oauth2, version: 'v2' })
    const me = await oauth2Api.userinfo.get()
    const email = me.data.email

    if (!email) {
      return NextResponse.json({ error: 'Could not read email' }, { status: 400 })
    }

    const sb = supabaseAdmin()

    // Find user's org (MVP: assume first org membership)
    const { data: membership, error: memErr } = await sb
      .from('org_members')
      .select('org_id')
      .eq('user_id', stateUserId)
      .limit(1)
      .maybeSingle()

    if (memErr || !membership) {
      return NextResponse.json(
        { error: memErr?.message ?? 'No org membership found' },
        { status: 400 }
      )
    }

    // Upsert inbox account
    const { data: inbox, error: inboxErr } = await sb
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
      .select('*')
      .single()

    if (inboxErr || !inbox) {
      return NextResponse.json({ error: inboxErr?.message ?? 'Failed to upsert inbox' }, { status: 500 })
    }

    // Load existing tokens first so we do NOT wipe refresh_token if Google omits it
    const { data: existingTokenRow } = await sb
      .from('inbox_tokens')
      .select('refresh_token')
      .eq('inbox_account_id', inbox.id)
      .maybeSingle()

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
          scope: (tokens.scope as string) ?? null,
          expiry,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'inbox_account_id' }
      )

    if (tokErr) {
      return NextResponse.json({ error: tokErr.message }, { status: 500 })
    }

    const appUrl = process.env.APP_URL ?? 'http://localhost:3000'
    return NextResponse.redirect(`${appUrl}/?gmail=connected`)
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message ?? 'OAuth callback failed' },
      { status: 500 }
    )
  }
}