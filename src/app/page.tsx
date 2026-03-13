'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabaseBrowser } from '@/lib/supabase-browser'
import { InboxSyncCard } from '@/components/InboxSyncCard'
import { ManageBillingButton } from '@/components/ManageBillingButton'
import { ReconnectGmailButton } from '@/components/ReconnectGmailButton'
import { FeedbackButton } from '@/components/FeedbackButton'

type InboxAccount = { id: string; email_address: string; org_id: string }

type ThreadRow = {
  id: string
  subject: string | null
  snippet: string | null
  last_message_at: string | null
  thread_state: {
    status: string
    is_lead: boolean | null
    lead_score: number | null
    lead_type: 'repair' | 'estimate' | 'maintenance' | 'other' | null
    urgency: 'emergency' | 'same_day' | 'normal' | null
    is_job_opportunity: boolean | null
    customer_intent:
      | 'book_service'
      | 'request_quote'
      | 'replacement_shopping'
      | 'maintenance'
      | 'support'
      | 'unknown'
      | null
    job_summary: string | null
    estimated_job_value: number | null
    value_confidence: number | null
    needs_human_review: boolean | null
  } | null
}

type Filter = 'all' | 'leads' | 'needs_review' | 'draft_ready'

type UsageStatus = {
  tier: string
  month_start: string
  usage: {
    drafts_generated: number
    emails_sent: number
    synced_threads: number
  }
  limits: {
    drafts_generated: number | null
    emails_sent: number | null
    synced_threads: number | null
  }
  pct: {
    drafts_generated: number | null
    emails_sent: number | null
  }
  warning: { level: 'warn' | 'limit'; message: string } | null
} | null

type InboxSyncState = {
  inbox_account_id: string
  org_id: string | null
  last_synced_at: string | null
  last_status: string | null
  last_error: string | null
  updated_at: string | null
  last_correlation_id: string | null
} | null

function getLeadTypeLabel(
  leadType: ThreadRow['thread_state'] extends infer T
    ? T extends { lead_type: infer L }
      ? L
      : never
    : never
) {
  switch (leadType) {
    case 'repair':
      return 'Repair'
    case 'estimate':
      return 'Estimate / Install'
    case 'maintenance':
      return 'Maintenance'
    default:
      return 'Other'
  }
}

function estimateJobValue(leadType: string | null | undefined, urgency: string | null | undefined) {
  if (leadType === 'estimate') return 6500
  if (leadType === 'repair' && urgency === 'emergency') return 850
  if (leadType === 'repair' && urgency === 'same_day') return 550
  if (leadType === 'repair') return 350
  if (leadType === 'maintenance') return 220
  return 300
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value)
}

export default function AppPage() {
  const router = useRouter()

  const [mounted, setMounted] = useState(false)
  const [sessionToken, setSessionToken] = useState<string | null>(null)

  const [orgId, setOrgId] = useState<string | null>(null)
  const [orgName, setOrgName] = useState('')
  const [orgNameInput, setOrgNameInput] = useState('')
  const [savingOrgName, setSavingOrgName] = useState(false)
  const [orgNameMessage, setOrgNameMessage] = useState('')

  const [inboxes, setInboxes] = useState<InboxAccount[]>([])
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null)
  const [threads, setThreads] = useState<ThreadRow[]>([])

  const [usageStatus, setUsageStatus] = useState<UsageStatus>(null)
  const [syncState, setSyncState] = useState<InboxSyncState>(null)

  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  useEffect(() => {
    setMounted(true)
  }, [])

  async function getSupabase() {
    return supabaseBrowser()
  }

  useEffect(() => {
    if (!mounted) return

    let alive = true

    ;(async () => {
      const supabase = await getSupabase()
      const { data } = await supabase.auth.getSession()
      if (!alive) return
      const token = data.session?.access_token ?? null
      setSessionToken(token)
      if (!token) router.replace('/app/login')
    })()

    let unsubscribe = () => {}

    ;(async () => {
      const supabase = await getSupabase()
      const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
        const token = session?.access_token ?? null
        setSessionToken(token)
      })
      unsubscribe = () => sub.subscription.unsubscribe()
    })()

    return () => {
      alive = false
      unsubscribe()
    }
  }, [mounted, router])

  async function callApi(path: string, body?: any) {
    const supabase = await getSupabase()
    const { data: sess } = await supabase.auth.getSession()
    const token = sess.session?.access_token
    if (!token) throw new Error('Not logged in')

    const correlationId = crypto.randomUUID()

    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': correlationId,
      },
      body: body ? JSON.stringify(body) : undefined,
    })

    const text = await res.text()
    let json: any = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}

    if (!res.ok) {
      const code = json?.code ?? null
      const msg = json?.error ?? `HTTP ${res.status}: ${text?.slice(0, 300) || 'No body'}`
      const ref = json?.correlationId ?? correlationId

      if (code === 'GMAIL_RECONNECT_REQUIRED') {
        throw new Error(`${msg} Use the "Reconnect Gmail" button and try again. (Ref: ${ref})`)
      }

      throw new Error(`${msg} (Ref: ${ref})`)
    }

    if (!json) throw new Error(`Expected JSON but got: ${text.slice(0, 120)}`)
    return json
  }

  async function loadOrgDetails(oid: string) {
    const supabase = await getSupabase()

    const { data, error } = await supabase
      .from('orgs')
      .select('id,name')
      .eq('id', oid)
      .single()

    if (error) throw new Error(error.message)

    const nextName = data?.name ?? ''
    setOrgName(nextName)
    setOrgNameInput(nextName)
  }

  async function loadOrgId(): Promise<string> {
    const supabase = await getSupabase()

    const { data: mem, error } = await supabase
      .from('org_members')
      .select('org_id')
      .limit(1)
      .maybeSingle()

    if (error) throw new Error(error.message)

    if (mem?.org_id) {
      setOrgId(mem.org_id)
      await loadOrgDetails(mem.org_id)
      return mem.org_id
    }

    const {
      data: { session },
      error: sessErr,
    } = await supabase.auth.getSession()

    if (sessErr) throw new Error(sessErr.message)

    const user = session?.user
    const token = session?.access_token

    if (!user || !token) throw new Error('Not logged in')

    const derivedOrgName =
      user.user_metadata?.company_name ||
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      (user.email ? user.email.split('@')[0] : null) ||
      'My HVAC Company'

    const res = await fetch('/api/onboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgName: derivedOrgName }),
    })

    const text = await res.text()
    let json: any = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}

    if (!res.ok) {
      throw new Error(
        json?.error
          ? typeof json.error === 'string'
            ? json.error
            : JSON.stringify(json.error)
          : 'Failed to onboard user'
      )
    }

    const { data: mem2, error: error2 } = await supabase
      .from('org_members')
      .select('org_id')
      .limit(1)
      .maybeSingle()

    if (error2) throw new Error(error2.message)
    if (!mem2?.org_id) throw new Error('Onboarding completed but no org membership was found.')

    setOrgId(mem2.org_id)
    await loadOrgDetails(mem2.org_id)
    return mem2.org_id
  }

  async function refreshUsageStatus(oid?: string) {
    const idToUse = oid ?? orgId
    if (!idToUse) return
    try {
      const res = await callApi('/api/org/usage-status', { orgId: idToUse })
      setUsageStatus((res?.usageStatus ?? null) as any)
    } catch {
      // informational
    }
  }

  async function saveOrgName() {
    const nextName = orgNameInput.trim()

    if (nextName.length < 2) {
      setOrgNameMessage('Company name must be at least 2 characters.')
      return
    }

    setSavingOrgName(true)
    setOrgNameMessage('')

    try {
      const res = await callApi('/api/org/update', { name: nextName })
      const savedName = res?.org?.name ?? nextName

      setOrgName(savedName)
      setOrgNameInput(savedName)
      setOrgNameMessage('Company name saved.')
    } catch (e: any) {
      setOrgNameMessage(`Error: ${e.message}`)
    } finally {
      setSavingOrgName(false)
    }
  }

  async function upgradeToGrowth() {
    if (!orgId) {
      setStatus('No org loaded yet.')
      return
    }

    try {
      setStatus('Opening secure checkout...')
      const data = await callApi('/api/billing/create-checkout', {
        orgId,
        returnUrl: window.location.origin,
      })

      if (!data?.url) throw new Error('Checkout did not return a URL')
      window.location.href = data.url
    } catch (e: any) {
      setStatus(`Upgrade failed: ${e.message}`)
    }
  }

  async function loadInboxes() {
    setLoading(true)
    setStatus('Loading inboxes...')
    try {
      const supabase = await getSupabase()
      const oid = orgId ?? (await loadOrgId())

      const { data, error } = await supabase
        .from('inbox_accounts')
        .select('id,email_address,org_id')
        .eq('org_id', oid)

      if (error) throw new Error(error.message)

      const list = (data ?? []) as InboxAccount[]
      setInboxes(list)
      setSelectedInbox((prev) => prev ?? list[0]?.id ?? null)

      setStatus(list.length ? 'Inboxes loaded.' : 'No inbox connected yet. Click “Connect Gmail”.')

      await refreshUsageStatus(oid)
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function loadSelectedInboxSyncState(inboxAccountId: string) {
    const supabase = await getSupabase()

    const { data, error } = await supabase
      .from('inbox_sync_state')
      .select('inbox_account_id,org_id,last_synced_at,last_status,last_error,updated_at,last_correlation_id')
      .eq('inbox_account_id', inboxAccountId)
      .limit(1)
      .maybeSingle()

    if (error) throw new Error(error.message)

    setSyncState((data ?? null) as any)
  }

  async function refreshThreads() {
    if (!orgId) {
      setStatus('No org loaded yet. Click “Load Inboxes” first.')
      return
    }

    setLoading(true)
    setStatus('Refreshing threads...')
    try {
      const supabase = await getSupabase()
      const { data: t, error } = await supabase
        .from('threads')
        .select(
          'id,subject,snippet,last_message_at, thread_state:thread_state(status,is_lead,lead_score,lead_type,urgency,is_job_opportunity,customer_intent,job_summary,estimated_job_value,value_confidence,needs_human_review)'
        )
        .eq('org_id', orgId)
        .order('last_message_at', { ascending: false })
        .limit(100)

      if (error) throw new Error(error.message)
      setThreads((t ?? []) as any)
      setStatus('Threads refreshed.')

      await refreshUsageStatus()
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function connectGmail() {
    setLoading(true)
    setStatus('Opening Google OAuth...')
    try {
      const data = await callApi('/api/gmail/auth-url')
      if (!data.url) throw new Error('No auth URL returned')
      window.location.href = data.url
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
      setLoading(false)
    }
  }

  async function syncNow() {
    if (!selectedInbox) {
      setStatus('Select an inbox first.')
      return
    }
    if (!orgId) {
      setStatus('No org loaded yet. Click “Load Inboxes” first.')
      return
    }

    setLoading(true)
    try {
      setStatus('Syncing inbox...')
      const syncRes = await callApi('/api/sync/inbox', { inboxAccountId: selectedInbox, maxThreads: 25 })

      if (syncRes?.skipped) {
        setStatus('Sync is already running (another tab/user). Try again in a moment.')
        await loadSelectedInboxSyncState(selectedInbox)
        await refreshUsageStatus()
        return
      }

      const warn1 = syncRes?.usageStatus?.warning?.message as string | undefined

      setStatus(`Triaging... (syncedThreads=${syncRes?.syncedThreads ?? 'unknown'})${warn1 ? ` — ${warn1}` : ''}`)
      const triageRes = await callApi('/api/triage/run', { orgId, limit: 25 })
      const warn2 = triageRes?.usageStatus?.warning?.message as string | undefined

      setStatus(`Generating drafts...${warn2 ? ` — ${warn2}` : ''}`)
      const genRes = await callApi('/api/drafts/generate', { orgId, limit: 25 })
      const warn3 = genRes?.usageStatus?.warning?.message as string | undefined

      setStatus(`Done. Refreshing threads...${warn3 ? ` — ${warn3}` : ''}`)
      await refreshThreads()
      await loadSelectedInboxSyncState(selectedInbox)
      await refreshUsageStatus()
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function signOut() {
    const supabase = await getSupabase()
    await supabase.auth.signOut()
    router.replace('/app/login')
  }

  useEffect(() => {
    if (!mounted || !sessionToken) return
    loadInboxes()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, sessionToken])

  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return

    const params = new URLSearchParams(window.location.search)
    const upgrade = params.get('upgrade')
    const gmail = params.get('gmail')

    if (upgrade === 'success') {
      setStatus('Payment received. Updating plan status...')
      refreshUsageStatus()
    }

    if (gmail === 'connected') {
      setStatus('Gmail connected successfully.')
    }

    if (gmail === 'reconnected') {
      setStatus('Gmail reconnected successfully.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  useEffect(() => {
    if (!selectedInbox) {
      setSyncState(null)
      return
    }

    loadSelectedInboxSyncState(selectedInbox).catch(() => {
      setSyncState(null)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInbox])

  const isClosedThread = (t: ThreadRow) => t.thread_state?.status === 'closed'
  const isSentThread = (t: ThreadRow) => t.thread_state?.status === 'sent'
  const isResolvedThread = (t: ThreadRow) => isClosedThread(t) || isSentThread(t)

  const filteredThreads = threads.filter((t) => {
    const st = t.thread_state
    if (filter === 'all') return true
    if (filter === 'leads') return st?.is_lead === true
    if (filter === 'needs_review') return st?.status === 'needs_review'
    if (filter === 'draft_ready') return st?.status === 'draft_ready'
    return true
  })

  const potentialJobs = threads
    .filter(
      (t) =>
        !isResolvedThread(t) &&
        (t.thread_state?.is_job_opportunity === true || t.thread_state?.is_lead === true)
    )
    .map((t) => {
      const leadType = t.thread_state?.lead_type ?? 'other'
      const urgency = t.thread_state?.urgency ?? 'normal'
      const aiEstimatedValue = t.thread_state?.estimated_job_value ?? 0
      const fallbackEstimatedValue = estimateJobValue(leadType, urgency)
      const estimatedValue = aiEstimatedValue > 0 ? aiEstimatedValue : fallbackEstimatedValue

      return {
        ...t,
        estimatedValue,
        leadTypeLabel: getLeadTypeLabel(leadType),
      }
    })
    .sort((a, b) => {
      const aValue = a.estimatedValue ?? 0
      const bValue = b.estimatedValue ?? 0
      if (bValue !== aValue) return bValue - aValue

      const aScore = a.thread_state?.lead_score ?? 0
      const bScore = b.thread_state?.lead_score ?? 0
      return bScore - aScore
    })

  const potentialJobsTop = potentialJobs.slice(0, 5)

  const totalThreads = threads.length
  const totalLeads = threads.filter((t) => t.thread_state?.is_lead === true).length
  const totalNeedsReview = threads.filter((t) => t.thread_state?.status === 'needs_review').length
  const totalDraftReady = threads.filter((t) => t.thread_state?.status === 'draft_ready').length

  const potentialJobCount = potentialJobs.length
  const potentialJobsNeedingResponse = potentialJobs.filter((t) => t.thread_state?.status === 'needs_review').length
  const highValuePotentialJobs = potentialJobs.filter((t) => t.estimatedValue >= 1000).length
  const estimatedPotentialRevenue = potentialJobs.reduce((sum, t) => sum + t.estimatedValue, 0)

  const missedRevenueJobs = potentialJobs.filter((t) => t.thread_state?.status === 'needs_review')
  const missedRevenue = missedRevenueJobs.reduce((sum, t) => sum + t.estimatedValue, 0)
  const missedRevenueHighValueCount = missedRevenueJobs.filter((t) => t.estimatedValue >= 1500).length

  const tier = (usageStatus?.tier ?? 'starter').toLowerCase()
  const showUpgrade = tier !== 'growth'

  const planBadge = (() => {
    const label = tier.charAt(0).toUpperCase() + tier.slice(1)

    const warn = usageStatus?.warning
    if (warn?.level === 'limit') return { text: `${label} • Limit`, bg: '#fee2e2', fg: '#991b1b' }
    if (warn?.level === 'warn') return { text: `${label} • Warning`, bg: '#fef9c3', fg: '#854d0e' }
    return { text: label, bg: '#f3f4f6', fg: '#374151' }
  })()

  if (!mounted) {
    return <div style={{ padding: 16, maxWidth: 980, margin: '0 auto', fontFamily: 'system-ui' }}>Loading...</div>
  }

  return (
    <div style={{ padding: 16, maxWidth: 980, margin: '0 auto', fontFamily: 'system-ui' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1 style={{ margin: 0 }}>HVAC Revenue Inbox</h1>
        <button onClick={signOut}>Sign out</button>
      </div>

      <p style={{ marginTop: 8, opacity: 0.85 }}>{status || 'Ready.'}</p>

      {showUpgrade && orgId && (
        <div
          style={{
            marginTop: 10,
            marginBottom: 14,
            padding: 14,
            borderRadius: 14,
            background: '#eef2ff',
            border: '1px solid #c7d2fe',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 650 }}>Unlock unlimited automation with Growth ($59/mo)</div>

          <button
            onClick={upgradeToGrowth}
            style={{
              borderRadius: 12,
              padding: '10px 14px',
              background: '#4f46e5',
              color: 'white',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
            }}
            disabled={loading}
          >
            Upgrade to Growth
          </button>
        </div>
      )}

      {orgId ? (
        <div
          style={{
            marginTop: 8,
            marginBottom: 12,
            padding: 12,
            border: '1px solid #e5e7eb',
            borderRadius: 14,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              padding: '6px 10px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              background: planBadge.bg,
              color: planBadge.fg,
            }}
          >
            {planBadge.text}
          </div>

          <div style={{ fontSize: 13, color: '#374151' }}>
            <span style={{ color: '#6b7280' }}>This month:</span>{' '}
            drafts {usageStatus?.usage?.drafts_generated ?? '—'}/{usageStatus?.limits?.drafts_generated ?? '—'} • sends{' '}
            {usageStatus?.usage?.emails_sent ?? '—'}/{usageStatus?.limits?.emails_sent ?? '—'}
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={() => refreshUsageStatus()}
              style={{
                borderRadius: 12,
                padding: '8px 12px',
                border: '1px solid #e5e7eb',
                background: 'white',
                fontWeight: 650,
                cursor: 'pointer',
              }}
              disabled={loading}
            >
              Refresh usage
            </button>

            {tier === 'growth' ? <ManageBillingButton orgId={orgId} /> : null}
          </div>

          {usageStatus?.warning?.message ? (
            <div
              style={{
                width: '100%',
                marginTop: 8,
                padding: 10,
                borderRadius: 12,
                background: usageStatus.warning.level === 'limit' ? '#fef2f2' : '#fffbeb',
                color: usageStatus.warning.level === 'limit' ? '#991b1b' : '#854d0e',
                border: `1px solid ${usageStatus.warning.level === 'limit' ? '#fecaca' : '#fde68a'}`,
                fontSize: 13,
                fontWeight: 650,
              }}
            >
              {usageStatus.warning.message}
            </div>
          ) : null}
        </div>
      ) : null}

      {orgId ? (
        <div
          style={{
            marginTop: 8,
            marginBottom: 12,
            padding: 12,
            border: '1px solid #e5e7eb',
            borderRadius: 14,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>Company name</div>

          <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 10 }}>
            This name will be used in AI-generated replies to leads and customers.
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              value={orgNameInput}
              onChange={(e) => {
                setOrgNameInput(e.target.value)
                if (orgNameMessage) setOrgNameMessage('')
              }}
              placeholder="Enter your company name"
              style={{
                minWidth: 260,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid #d1d5db',
                fontSize: 14,
              }}
              disabled={savingOrgName || loading}
            />

            <button
              onClick={saveOrgName}
              disabled={savingOrgName || loading}
              style={{
                borderRadius: 12,
                padding: '10px 14px',
                background: '#111827',
                color: 'white',
                fontWeight: 700,
                border: 'none',
                cursor: savingOrgName || loading ? 'not-allowed' : 'pointer',
                opacity: savingOrgName || loading ? 0.7 : 1,
              }}
            >
              {savingOrgName ? 'Saving...' : 'Save'}
            </button>

            {orgName && (
              <div style={{ fontSize: 12, color: '#6b7280' }}>
                Current: <span style={{ color: '#111827', fontWeight: 600 }}>{orgName}</span>
              </div>
            )}
          </div>

          {orgNameMessage ? (
            <div style={{ marginTop: 10, fontSize: 13, color: '#374151' }}>{orgNameMessage}</div>
          ) : null}
        </div>
      ) : null}

      {sessionToken && selectedInbox ? (
        <div style={{ marginTop: 12, marginBottom: 12 }}>
          <InboxSyncCard inboxAccountId={selectedInbox} accessToken={sessionToken} />
        </div>
      ) : null}

      <div
        style={{
          marginTop: 8,
          marginBottom: 12,
          padding: '10px 12px',
          borderRadius: 12,
          background: '#f9fafb',
          border: '1px solid #e5e7eb',
          fontSize: 13,
          color: '#374151',
        }}
      >
        AI drafts are suggestions for review. Replies are only sent when you click <strong>Send Reply</strong>.
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <button onClick={loadInboxes} disabled={loading}>
          Load Inboxes
        </button>
        <button onClick={connectGmail} disabled={!sessionToken || loading}>
          Connect Gmail
        </button>
        <button onClick={syncNow} disabled={!selectedInbox || !orgId || loading}>
          Sync → Triage → Draft
        </button>
        <button onClick={refreshThreads} disabled={!orgId || loading}>
          Refresh Threads
        </button>
        <FeedbackButton variant="subtle" />

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 12, opacity: 0.8 }}>Filter:</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} disabled={loading}>
            <option value="all">All</option>
            <option value="leads">Leads</option>
            <option value="needs_review">Needs review</option>
            <option value="draft_ready">Draft ready</option>
          </select>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <label style={{ marginRight: 8 }}>Inbox:</label>
            <select
              value={selectedInbox ?? ''}
              onChange={(e) => setSelectedInbox(e.target.value)}
              disabled={loading || inboxes.length === 0}
            >
              <option value="" disabled>
                Select…
              </option>
              {inboxes.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.email_address}
                </option>
              ))}
            </select>
          </div>

          {selectedInbox ? <ReconnectGmailButton inboxAccountId={selectedInbox} /> : null}
        </div>

        {selectedInbox && syncState?.last_error ? (
          <div
            style={{
              marginTop: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: '#fef2f2',
              border: '1px solid #fecaca',
              fontSize: 13,
              color: '#991b1b',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Last sync error</div>
            <div>{syncState.last_error}</div>
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
              Last status: {syncState.last_status ?? 'unknown'} • Last updated:{' '}
              {syncState.updated_at ? new Date(syncState.updated_at).toLocaleString() : '—'}
            </div>
          </div>
        ) : null}
      </div>

      {potentialJobsNeedingResponse > 0 ? (
        <div
          style={{
            marginBottom: 14,
            borderRadius: 16,
            padding: 14,
            background: 'linear-gradient(135deg, #fef2f2 0%, #fff7ed 100%)',
            border: '1px solid #fecaca',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 12,
            }}
          >
            <div>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#b91c1c',
                  letterSpacing: 0.4,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 16 }}>🚨</span>
                MISSED REVENUE RISK
              </div>

              <div style={{ fontSize: 24, fontWeight: 800, color: '#991b1b', marginTop: 4 }}>
                {formatCurrency(missedRevenue)}
              </div>

              <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>
                {potentialJobsNeedingResponse} potential jobs waiting on a reply
              </div>
            </div>

            <button
              onClick={() => setFilter('needs_review')}
              style={{
                borderRadius: 12,
                padding: '12px 16px',
                background: '#b91c1c',
                color: 'white',
                fontWeight: 800,
                border: 'none',
                cursor: 'pointer',
                fontSize: 14,
              }}
            >
              Respond Now
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
            }}
          >
            <div
              style={{
                background: 'white',
                border: '1px solid #fecaca',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>Missed revenue risk</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4, color: '#991b1b' }}>
                {formatCurrency(missedRevenue)}
              </div>
            </div>

            <div
              style={{
                background: 'white',
                border: '1px solid #fecaca',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>Need response</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{potentialJobsNeedingResponse}</div>
            </div>

            <div
              style={{
                background: 'white',
                border: '1px solid #fecaca',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>High value at risk</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{missedRevenueHighValueCount}</div>
            </div>
          </div>
        </div>
      ) : null}

      {potentialJobCount > 0 ? (
        <div
          style={{
            marginBottom: 14,
            borderRadius: 16,
            padding: 14,
            background: 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)',
            border: '1px solid #a7f3d0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#047857', letterSpacing: 0.4 }}>
                POTENTIAL JOBS
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: '#111827', marginTop: 4 }}>
                {formatCurrency(estimatedPotentialRevenue)} sitting in the inbox
              </div>
              <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>
                {potentialJobCount} potential jobs found • {potentialJobsNeedingResponse} need response
              </div>
            </div>

            <button
              onClick={() => setFilter('leads')}
              style={{
                borderRadius: 12,
                padding: '10px 14px',
                background: '#065f46',
                color: 'white',
                fontWeight: 700,
                border: 'none',
                cursor: 'pointer',
              }}
            >
              View leads
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div
              style={{
                background: 'white',
                border: '1px solid #d1fae5',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>Potential jobs</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{potentialJobCount}</div>
            </div>

            <div
              style={{
                background: 'white',
                border: '1px solid #d1fae5',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>Estimated revenue</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>
                {formatCurrency(estimatedPotentialRevenue)}
              </div>
            </div>

            <div
              style={{
                background: 'white',
                border: '1px solid #d1fae5',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>High value jobs</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{highValuePotentialJobs}</div>
            </div>

            <div
              style={{
                background: 'white',
                border: '1px solid #d1fae5',
                borderRadius: 12,
                padding: 12,
              }}
            >
              <div style={{ fontSize: 12, color: '#6b7280' }}>Need response</div>
              <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{potentialJobsNeedingResponse}</div>
            </div>
          </div>

          <div
            style={{
              border: '1px solid #d1fae5',
              borderRadius: 12,
              overflow: 'hidden',
              background: 'white',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns:
                  'minmax(0, 1.8fr) minmax(120px, 0.8fr) minmax(110px, 0.7fr) minmax(120px, 0.8fr)',
                gap: 12,
                padding: '10px 12px',
                fontSize: 12,
                fontWeight: 800,
                color: '#374151',
                background: '#f0fdf4',
                borderBottom: '1px solid #d1fae5',
              }}
            >
              <div>Lead</div>
              <div>Job type</div>
              <div>Confidence</div>
              <div>Est. value</div>
            </div>

            {potentialJobsTop.map((t) => (
              <button
                key={t.id}
                onClick={() => router.push(`/thread/${t.id}`)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  display: 'grid',
                  gridTemplateColumns:
                    'minmax(0, 1.8fr) minmax(120px, 0.8fr) minmax(110px, 0.7fr) minmax(120px, 0.8fr)',
                  gap: 12,
                  padding: '12px',
                  border: 'none',
                  borderTop: '1px solid #ecfdf5',
                  background: 'white',
                  cursor: 'pointer',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      color: '#111827',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.subject ?? '(no subject)'}
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 12,
                      color: '#6b7280',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.thread_state?.job_summary || t.snippet || ''}
                  </div>
                </div>

                <div style={{ fontSize: 13, color: '#111827', fontWeight: 600 }}>{t.leadTypeLabel}</div>

                <div style={{ fontSize: 13, color: '#111827', fontWeight: 600 }}>
                  {t.thread_state?.lead_score ?? 0}%
                </div>

                <div style={{ fontSize: 13, color: '#065f46', fontWeight: 800 }}>
                  {formatCurrency(t.estimatedValue)}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 12,
            padding: 12,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ fontSize: 12, color: '#6b7280' }}>Total threads</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{totalThreads}</div>
        </div>

        <div
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 12,
            padding: 12,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ fontSize: 12, color: '#6b7280' }}>Leads</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{totalLeads}</div>
        </div>

        <div
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 12,
            padding: 12,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ fontSize: 12, color: '#6b7280' }}>Needs review</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{totalNeedsReview}</div>
        </div>

        <div
          style={{
            border: '1px solid #e5e7eb',
            borderRadius: 12,
            padding: 12,
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ fontSize: 12, color: '#6b7280' }}>Draft ready</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{totalDraftReady}</div>
        </div>
      </div>

      <div>
        {inboxes.length === 0 ? (
          <div
            style={{
              border: '1px dashed #d1d5db',
              borderRadius: 12,
              padding: 20,
              background: '#f9fafb',
              color: '#374151',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>No inbox connected yet</div>
            <div style={{ fontSize: 14, color: '#6b7280' }}>
              Connect Gmail to start syncing conversations and generating AI drafts.
            </div>
          </div>
        ) : threads.length === 0 ? (
          <div
            style={{
              border: '1px dashed #d1d5db',
              borderRadius: 12,
              padding: 20,
              background: '#f9fafb',
              color: '#374151',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>No threads yet</div>
            <div style={{ fontSize: 14, color: '#6b7280' }}>
              Run your first sync to pull recent inbox conversations.
            </div>
          </div>
        ) : filteredThreads.length === 0 ? (
          <div
            style={{
              border: '1px dashed #d1d5db',
              borderRadius: 12,
              padding: 20,
              background: '#f9fafb',
              color: '#374151',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>No threads match this filter</div>
            <div style={{ fontSize: 14, color: '#6b7280' }}>
              Try a different filter or sync more messages.
            </div>
          </div>
        ) : (
          filteredThreads.map((t) => {
            const estimatedValue =
              t.thread_state?.estimated_job_value && t.thread_state.estimated_job_value > 0
                ? t.thread_state.estimated_job_value
                : t.thread_state?.is_lead
                  ? estimateJobValue(t.thread_state?.lead_type, t.thread_state?.urgency)
                  : null

            const isPotentialJob = t.thread_state?.is_job_opportunity === true || t.thread_state?.is_lead === true
            const needsResponse = t.thread_state?.status === 'needs_review'
            const isClosed = t.thread_state?.status === 'closed'
            const isSent = t.thread_state?.status === 'sent'

            return (
              <div
                key={t.id}
                onClick={() => router.push(`/thread/${t.id}`)}
                style={{
                  border: isPotentialJob && !isClosed && !isSent ? '1px solid #86efac' : '1px solid #ddd',
                  padding: 12,
                  borderRadius: 12,
                  marginBottom: 10,
                  cursor: 'pointer',
                  background: isPotentialJob && !isClosed && !isSent ? '#f0fdf4' : 'white',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                  opacity: isClosed ? 0.82 : 1,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    alignItems: 'flex-start',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        color: '#111827',
                      }}
                    >
                      {t.subject ?? '(no subject)'}
                    </div>

                    <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {isPotentialJob ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#dcfce7',
                            color: '#166534',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          Potential Job
                        </span>
                      ) : null}

                      {t.thread_state?.lead_type ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#f3f4f6',
                            color: '#374151',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          {getLeadTypeLabel(t.thread_state.lead_type)}
                        </span>
                      ) : null}

                      {needsResponse ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#fee2e2',
                            color: '#991b1b',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          Needs response
                        </span>
                      ) : null}

                      {isSent ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#dbeafe',
                            color: '#1d4ed8',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          Replied
                        </span>
                      ) : null}

                      {isClosed ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#e5e7eb',
                            color: '#374151',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          Closed
                        </span>
                      ) : null}

                      {typeof t.thread_state?.lead_score === 'number' ? (
                        <span
                          style={{
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#fef3c7',
                            color: '#92400e',
                            fontSize: 12,
                            fontWeight: 700,
                          }}
                        >
                          Score {t.thread_state.lead_score}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 12, opacity: 0.65, whiteSpace: 'nowrap' }}>
                      {t.last_message_at ? new Date(t.last_message_at).toLocaleString() : ''}
                    </div>

                    {estimatedValue ? (
                      <div
                        style={{
                          marginTop: 8,
                          fontSize: 18,
                          fontWeight: 800,
                          color: isClosed ? '#6b7280' : isSent ? '#1d4ed8' : '#065f46',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatCurrency(estimatedValue)}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 10,
                    fontSize: 14,
                    color: '#374151',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {t.thread_state?.job_summary || t.snippet || ''}
                </div>

                <div
                  style={{
                    marginTop: 10,
                    fontSize: 12,
                    color: '#6b7280',
                    display: 'flex',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>Status: {t.thread_state?.status ?? 'unknown'}</span>
                  <span>Lead: {String(t.thread_state?.is_lead ?? false)}</span>
                  {t.thread_state?.customer_intent ? <span>Intent: {t.thread_state.customer_intent}</span> : null}
                  {typeof t.thread_state?.value_confidence === 'number' ? (
                    <span>Value confidence: {t.thread_state.value_confidence}%</span>
                  ) : null}
                </div>
              </div>
            )
          })
        )}
      </div>

      <div style={{ marginTop: 24, fontSize: 13, color: '#6b7280', textAlign: 'center' }}>
        <a href="/privacy" style={{ color: 'inherit', marginRight: 12 }}>
          Privacy Policy
        </a>
        <a href="/terms" style={{ color: 'inherit' }}>
          Terms of Service
        </a>
      </div>
    </div>
  )
}