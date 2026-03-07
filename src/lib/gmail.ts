import { google } from 'googleapis'
import { getOAuth2Client } from './google-oauth'

export function getGmailClient(tokens: {
  access_token?: string | null
  refresh_token?: string | null
  expiry_date?: number | null
}) {
  const oauth2 = getOAuth2Client()
  oauth2.setCredentials({
    access_token: tokens.access_token ?? undefined,
    refresh_token: tokens.refresh_token ?? undefined,
    expiry_date: tokens.expiry_date ?? undefined,
  })
  return google.gmail({ version: 'v1', auth: oauth2 })
}

// Utility: Base64URL encode
export function base64UrlEncode(str: string) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}