export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { getOAuth2Client, GMAIL_SCOPES } from '@/lib/google-oauth'
import { getUserFromAuthHeader } from '@/lib/auth-server'

export async function GET(req: Request) {
  try {
    const user = await getUserFromAuthHeader(req.headers.get('authorization'))
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const TEST_USER_EMAIL = process.env.GOOGLE_TEST_USER_EMAIL // optional
    const oauth2 = getOAuth2Client()

    const url = oauth2.generateAuthUrl({
      access_type: 'offline',
      scope: GMAIL_SCOPES,
      state: user.id,
      prompt: 'select_account consent',
      ...(TEST_USER_EMAIL ? { login_hint: TEST_USER_EMAIL } : {}),
    })

    return NextResponse.json({ url })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Unknown error' }, { status: 500 })
  }
}