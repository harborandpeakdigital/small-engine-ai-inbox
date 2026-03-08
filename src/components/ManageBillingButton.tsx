'use client'

import { useState } from 'react'
import { supabaseBrowser } from '@/lib/supabase-browser'

type Props = {
  orgId: string
}

export function ManageBillingButton({ orgId }: Props) {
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

      const res = await fetch('/api/billing/create-portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          orgId,
          returnUrl: window.location.origin + '/',
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to open billing portal')
      }

      if (!data?.url) {
        throw new Error('Missing portal URL')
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
        {loading ? 'Opening billing portal...' : 'Manage billing'}
      </button>

      {error ? (
        <p style={{ fontSize: 13, color: '#b91c1c', margin: 0 }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}