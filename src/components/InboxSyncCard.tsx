'use client'

import { useEffect, useMemo, useState } from 'react'

type Props = {
  inboxAccountId: string
  accessToken: string
}

type SyncStatus = {
  last_status: 'idle' | 'running' | 'ok' | 'error'
  last_synced_at: string | null
  last_error: string | null
  updated_at: string | null
  // ✅ add this if you added the DB column; harmless if API omits it
  last_correlation_id?: string | null
}

function formatRelative(iso: string) {
  const d = new Date(iso).getTime()
  const diffMs = Date.now() - d
  const sec = Math.max(0, Math.floor(diffMs / 1000))
  if (sec < 10) return 'just now'
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  return `${day}d ago`
}

export function InboxSyncCard({ inboxAccountId, accessToken }: Props) {
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [email, setEmail] = useState<string | null>(null)

  const [status, setStatus] = useState<SyncStatus>({
    last_status: 'idle',
    last_synced_at: null,
    last_error: null,
    updated_at: null,
    last_correlation_id: null,
  })

  // Local UI-only error ref (covers cases where DB doesn't have last_correlation_id yet)
  const [lastSyncRef, setLastSyncRef] = useState<string | null>(null)

  const badge = useMemo(() => {
    const s = status.last_status
    if (s === 'running') return { text: 'Syncing…', bg: '#e0f2fe', fg: '#0369a1' }
    if (s === 'ok') return { text: 'Up to date', bg: '#dcfce7', fg: '#166534' }
    if (s === 'error') return { text: 'Needs attention', bg: '#fee2e2', fg: '#991b1b' }
    return { text: 'Idle', bg: '#f3f4f6', fg: '#374151' }
  }, [status.last_status])

  const lastSyncedLabel = useMemo(() => {
    if (!status.last_synced_at) return '—'
    const abs = new Date(status.last_synced_at).toLocaleString()
    return `${formatRelative(status.last_synced_at)} (${abs})`
  }, [status.last_synced_at])

  const refToShow = useMemo(() => {
    return status.last_correlation_id ?? lastSyncRef
  }, [status.last_correlation_id, lastSyncRef])

  async function loadStatus() {
    setLoading(true)
    try {
      const res = await fetch('/api/inbox/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'x-correlation-id': crypto.randomUUID(),
        },
        body: JSON.stringify({ inboxAccountId }),
      })

      const json = await res.json().catch(() => null)
      if (res.ok && json) {
        setEmail(json.inbox?.email_address ?? null)
        setStatus(
          (json.sync ?? {
            last_status: 'idle',
            last_synced_at: null,
            last_error: null,
            updated_at: null,
            last_correlation_id: null,
          }) as any
        )
      }
    } finally {
      setLoading(false)
    }
  }

  async function runSync() {
    setSyncing(true)
    setLastSyncRef(null)

    const correlationId = crypto.randomUUID()

    try {
      const res = await fetch('/api/sync/inbox', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'x-correlation-id': correlationId, // ✅ propagate same ref end-to-end
        },
        body: JSON.stringify({ inboxAccountId, maxThreads: 25 }),
      })
      const json = await res.json().catch(() => ({}))

      // if another sync is already running, just refresh the status
      if (json?.skipped) {
        setLastSyncRef(json?.correlationId ?? correlationId)
        await loadStatus()
        return
      }

      // If error, stash the ref so UI can show it even before status polling updates
      if (!res.ok) {
        setLastSyncRef(json?.correlationId ?? correlationId)
      } else {
        setLastSyncRef(json?.correlationId ?? correlationId)
      }

      await loadStatus()
    } finally {
      setSyncing(false)
    }
  }

  useEffect(() => {
    loadStatus()
    const t = setInterval(loadStatus, 10000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxAccountId])

  return (
    <div
      style={{
        border: '1px solid #e5e7eb',
        borderRadius: 16,
        padding: 14,
        background: 'white',
        boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: 12, color: '#6b7280' }}>Inbox</div>
          <div style={{ fontSize: 16, fontWeight: 650 }}>
            {loading ? 'Loading…' : email ?? 'Unknown inbox'}
          </div>

          {/* ✅ Trust detail: show lightweight ref when we have it */}
          {refToShow ? (
            <div style={{ marginTop: 2, fontSize: 12, color: '#6b7280' }}>Ref: {refToShow}</div>
          ) : null}
        </div>

        <div
          style={{
            padding: '6px 10px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 650,
            background: badge.bg,
            color: badge.fg,
          }}
        >
          {badge.text}
        </div>
      </div>

      <div style={{ marginTop: 10, fontSize: 13, color: '#4b5563' }}>
        <div>
          <span style={{ color: '#6b7280' }}>Last synced:</span> {lastSyncedLabel}
        </div>

        {status.last_status === 'error' && status.last_error ? (
          <div
            style={{
              marginTop: 8,
              borderRadius: 10,
              background: '#fef2f2',
              color: '#991b1b',
              padding: 10,
              border: '1px solid #fecaca',
            }}
          >
            <div style={{ fontWeight: 650, marginBottom: 4 }}>Sync error</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{status.last_error}</div>
            {refToShow ? <div style={{ marginTop: 6, fontSize: 12, opacity: 0.9 }}>Ref: {refToShow}</div> : null}
          </div>
        ) : null}
      </div>

      <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
        <button
          onClick={runSync}
          disabled={syncing || status.last_status === 'running'}
          style={{
            borderRadius: 12,
            padding: '8px 12px',
            border: '1px solid #111827',
            background: '#111827',
            color: 'white',
            fontWeight: 650,
            opacity: syncing || status.last_status === 'running' ? 0.6 : 1,
            cursor: syncing || status.last_status === 'running' ? 'not-allowed' : 'pointer',
          }}
        >
          {syncing || status.last_status === 'running' ? 'Syncing…' : 'Sync now'}
        </button>

        <button
          onClick={loadStatus}
          style={{
            borderRadius: 12,
            padding: '8px 12px',
            border: '1px solid #e5e7eb',
            background: 'white',
            fontWeight: 650,
            cursor: 'pointer',
          }}
        >
          Refresh
        </button>
      </div>
    </div>
  )
}