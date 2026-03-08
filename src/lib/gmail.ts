import { google } from 'googleapis'
import { getOAuth2Client } from './google-oauth'

export class GmailReconnectRequiredError extends Error {
  code: string

  constructor(message = 'Gmail reconnect required') {
    super(message)
    this.name = 'GmailReconnectRequiredError'
    this.code = 'GMAIL_RECONNECT_REQUIRED'
  }
}

export function isGmailReconnectError(err: any) {
  const message = String(err?.message ?? '').toLowerCase()
  const code = err?.code
  const status = err?.status ?? err?.response?.status

  return (
    code === 401 ||
    status === 401 ||
    message.includes('invalid_grant') ||
    message.includes('invalid credentials') ||
    message.includes('unauthorized') ||
    message.includes('token has been expired') ||
    message.includes('login required')
  )
}

export function normalizeGmailError(err: any) {
  if (isGmailReconnectError(err)) {
    return new GmailReconnectRequiredError(
      'Your Gmail connection expired or was revoked. Please reconnect Gmail and try again.'
    )
  }
  return err
}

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