'use client'

import { useState } from 'react'
import { supabaseBrowser } from '@/lib/supabase-browser'

type Props = {
  inboxAccountId: string
}

export function ReconnectGmailButton({ inboxAccountId }: Props) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onClick() {
    try {
      setLoading(true)
      setError(null)

      const supabase = supabaseBrowser()
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError || !session?.access_token) {
        throw new Error('You must be logged in')
      }

      const res = await fetch(
        `/api/gmail/auth-url?reconnect=1&inboxAccountId=${encodeURIComponent(inboxAccountId)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }
      )

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to start Gmail reconnect')
      }

      if (!data?.url) {
        throw new Error('No auth URL returned')
      }

      window.location.href = data.url
    } catch (err: any) {
      setError(err.message || 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <button
        onClick={onClick}
        disabled={loading}
        style={{
          borderRadius: 12,
          padding: '8px 12px',
          border: '1px solid #e5e7eb',
          background: 'white',
          fontWeight: 650,
          cursor: 'pointer',
        }}
      >
        {loading ? 'Opening Google reconnect...' : 'Reconnect Gmail'}
      </button>

      {error ? (
        <p style={{ fontSize: 13, color: '#b91c1c', margin: 0 }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}