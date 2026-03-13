'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabaseBrowser } from '@/lib/supabase-browser'
import { ReconnectGmailButton } from '@/components/ReconnectGmailButton'
import { FeedbackButton } from '@/components/FeedbackButton'

type MessageRow = {
  id: string
  direction: 'inbound' | 'outbound'
  subject: string | null
  body_text: string | null
  created_at: string
}

type DraftRow = {
  id: string
  subject: string | null
  body_text: string | null
  status: string
  created_at: string
}

type ThreadStateRow = {
  thread_id: string
  org_id: string
  status: string | null
  is_lead: boolean | null
  lead_score: number | null
  lead_type: string | null
  urgency: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  job_notes: string | null
  needs_human_review: boolean | null
  is_job_opportunity: boolean | null
  customer_intent: string | null
  job_summary: string | null
  estimated_job_value: number | null
  value_confidence: number | null
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value)
}

function estimateJobValue(leadType: string | null | undefined, urgency: string | null | undefined) {
  if (leadType === 'estimate') return 6500
  if (leadType === 'repair' && urgency === 'emergency') return 850
  if (leadType === 'repair' && urgency === 'same_day') return 550
  if (leadType === 'repair') return 350
  if (leadType === 'maintenance') return 220
  return 300
}

function getLeadTypeLabel(leadType: string | null | undefined) {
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

function getUrgencyLabel(urgency: string | null | undefined) {
  switch (urgency) {
    case 'emergency':
      return 'Emergency'
    case 'same_day':
      return 'Same day'
    case 'normal':
      return 'Normal'
    default:
      return '—'
  }
}

function getCustomerIntentLabel(intent: string | null | undefined) {
  switch (intent) {
    case 'book_service':
      return 'Book service'
    case 'request_quote':
      return 'Request quote'
    case 'replacement_shopping':
      return 'Replacement shopping'
    case 'maintenance':
      return 'Maintenance'
    case 'support':
      return 'Support'
    default:
      return 'Unknown'
  }
}

export default function ThreadDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const supabase = useMemo(() => supabaseBrowser(), [])

  const [threadState, setThreadState] = useState<ThreadStateRow | null>(null)
  const [messages, setMessages] = useState<MessageRow[]>([])
  const [draft, setDraft] = useState<DraftRow | null>(null)
  const [draftSubject, setDraftSubject] = useState('')
  const [draftText, setDraftText] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [companyName, setCompanyName] = useState('')
  const [inboxAccountId, setInboxAccountId] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  async function load() {
    if (!id) return
    setLoading(true)
    setStatus('Loading thread...')

    try {
      const { data: st, error: stErr } = await supabase
        .from('thread_state')
        .select(
          'thread_id,org_id,status,is_lead,lead_score,lead_type,urgency,customer_name,customer_phone,customer_address,job_notes,needs_human_review,is_job_opportunity,customer_intent,job_summary,estimated_job_value,value_confidence'
        )
        .eq('thread_id', id)
        .limit(1)
        .maybeSingle()

      if (stErr) throw new Error(stErr.message)
      const nextState = (st ?? null) as any
      setThreadState(nextState)

      if (nextState?.org_id) {
        const { data: orgRow, error: orgErr } = await supabase
          .from('orgs')
          .select('id,name')
          .eq('id', nextState.org_id)
          .single()

        if (orgErr) throw new Error(orgErr.message)
        setCompanyName(orgRow?.name ?? '')
      } else {
        setCompanyName('')
      }

      const { data: threadRow, error: threadErr } = await supabase
        .from('threads')
        .select('id,inbox_account_id')
        .eq('id', id)
        .single()

      if (threadErr) throw new Error(threadErr.message)
      setInboxAccountId(threadRow?.inbox_account_id ?? null)

      const { data: msgs, error: msgsErr } = await supabase
        .from('messages')
        .select('*')
        .eq('thread_id', id)
        .order('created_at', { ascending: true })

      if (msgsErr) throw new Error(msgsErr.message)
      setMessages((msgs ?? []) as any)

      const { data: d, error: dErr } = await supabase
        .from('drafts')
        .select('*')
        .eq('thread_id', id)
        .eq('status', 'ready')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (dErr) throw new Error(dErr.message)

      if (d) {
        setDraft(d as any)
        setDraftSubject(d.subject ?? '')
        setDraftText(d.body_text ?? '')
      } else {
        setDraft(null)
        setDraftSubject('')
        setDraftText('')
      }

      setStatus('Ready.')
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function updateThreadState(patch: Partial<ThreadStateRow>) {
    if (!threadState) return
    setLoading(true)
    setStatus('Updating thread state...')

    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) throw new Error('Not logged in')

      const res = await fetch('/api/thread/state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-correlation-id': crypto.randomUUID(),
        },
        body: JSON.stringify({
          orgId: threadState.org_id,
          threadId: threadState.thread_id,
          ...patch,
        }),
      })

      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `Failed: ${res.status}`)

      setThreadState(json.state)
      setStatus('Saved.')
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function regenerateDraft() {
    if (!threadState) return

    if (draft) {
      const ok = window.confirm('This will replace the current ready draft. Continue?')
      if (!ok) return
    }

    setLoading(true)
    setStatus(draft ? 'Regenerating draft...' : 'Generating draft...')

    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) throw new Error('Not logged in')

      const correlationId = crypto.randomUUID()

      const res = await fetch('/api/drafts/generate-one', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-correlation-id': correlationId,
        },
        body: JSON.stringify({
          orgId: threadState.org_id,
          threadId: threadState.thread_id,
          force: true,
        }),
      })

      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const ref = json?.correlationId ?? correlationId
        const code = json?.code ?? null
        const msg = json?.error ?? `Failed: ${res.status}`

        if (code === 'GMAIL_RECONNECT_REQUIRED') {
          throw new Error(`${msg} Use the "Reconnect Gmail" button and try again. (Ref: ${ref})`)
        }

        throw new Error(`${msg} (Ref: ${ref})`)
      }

      const ref = json?.correlationId ?? correlationId
      const warnMsg = json?.usageStatus?.warning?.message as string | undefined

      setStatus(
        `${json?.reused ? 'Draft loaded.' : 'Draft generated ✅'} (Ref: ${ref})` +
          (warnMsg ? ` — ${warnMsg}` : '')
      )

      await load()
    } catch (e: any) {
      setStatus(`Error: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  async function sendDraft() {
    if (!draft) return

    setSending(true)
    setLoading(true)
    setStatus('Sending...')

    const correlationId = crypto.randomUUID()

    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) throw new Error('Not logged in')

      const res = await fetch('/api/send/reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-correlation-id': correlationId,
        },
        body: JSON.stringify({
          draftId: draft.id,
          bodyText: draftText,
        }),
      })

      const json = await res.json().catch(() => ({}))

      if (res.status === 409) {
        const ref = json?.correlationId ?? correlationId
        setStatus(`Already sending (another tab/user). Ref: ${ref}`)
        return
      }

      if (!res.ok) {
        const ref = json?.correlationId ?? correlationId
        const code = json?.code ?? null
        const msg = json?.message ?? json?.error ?? `Failed: ${res.status}`

        if (code === 'GMAIL_RECONNECT_REQUIRED') {
          throw new Error(`${msg} Use the "Reconnect Gmail" button and try again. (Ref: ${ref})`)
        }

        throw new Error(`${msg} (Ref: ${ref})`)
      }

      const ref = json?.correlationId ?? correlationId
      const warnMsg = json?.usageStatus?.warning?.message as string | undefined

      setStatus(`Reply sent ✅ (Ref: ${ref})` + (warnMsg ? ` — ${warnMsg}` : ''))
      await load()
    } catch (e: any) {
      setStatus(`Error: ${e?.message ?? 'Unknown error'} (Ref: ${correlationId})`)
    } finally {
      setSending(false)
      setLoading(false)
    }
  }

  const leadScore = threadState?.lead_score ?? 0

  const scoreBadge = (() => {
    if (leadScore >= 80) return { bg: '#dcfce7', fg: '#166534', label: `Hot lead • ${leadScore}` }
    if (leadScore >= 50) return { bg: '#fef3c7', fg: '#92400e', label: `Warm lead • ${leadScore}` }
    return { bg: '#f3f4f6', fg: '#374151', label: `Lead score • ${leadScore}` }
  })()

  const estimatedValue =
    threadState?.estimated_job_value && threadState.estimated_job_value > 0
      ? threadState.estimated_job_value
      : threadState?.is_lead
        ? estimateJobValue(threadState?.lead_type, threadState?.urgency)
        : 0

  const valueConfidence = threadState?.value_confidence ?? 0
  const isPotentialJob = threadState?.is_job_opportunity === true || threadState?.is_lead === true
  const needsAttention = threadState?.status === 'needs_review' || threadState?.needs_human_review === true

  return (
    <div style={{ padding: 16, maxWidth: 900, margin: '0 auto' }}>
      <button onClick={() => router.push('/')}>← Back</button>

      <h2>Thread</h2>
      <p>{status}</p>

      <div style={{ marginBottom: 12 }}>
        <FeedbackButton variant="subtle" />
      </div>

      {threadState ? (
        <>
          {isPotentialJob ? (
            <div
              style={{
                border: '1px solid #86efac',
                borderRadius: 14,
                padding: 14,
                marginBottom: 16,
                background: 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)',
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
                    POTENTIAL JOB
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: '#111827', marginTop: 4 }}>
                    {formatCurrency(estimatedValue)}
                  </div>
                  <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>
                    {threadState?.job_summary || 'Potential HVAC revenue opportunity'}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <div
                    style={{
                      padding: '6px 10px',
                      borderRadius: 999,
                      background: scoreBadge.bg,
                      color: scoreBadge.fg,
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    {scoreBadge.label}
                  </div>

                  {needsAttention ? (
                    <div
                      style={{
                        padding: '6px 10px',
                        borderRadius: 999,
                        background: '#fee2e2',
                        color: '#991b1b',
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      Needs response
                    </div>
                  ) : null}
                </div>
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
                    border: '1px solid #d1fae5',
                    borderRadius: 12,
                    padding: 12,
                  }}
                >
                  <div style={{ fontSize: 12, color: '#6b7280' }}>Job type</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>
                    {getLeadTypeLabel(threadState.lead_type)}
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
                  <div style={{ fontSize: 12, color: '#6b7280' }}>Customer intent</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>
                    {getCustomerIntentLabel(threadState.customer_intent)}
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
                  <div style={{ fontSize: 12, color: '#6b7280' }}>Urgency</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>
                    {getUrgencyLabel(threadState.urgency)}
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
                  <div style={{ fontSize: 12, color: '#6b7280' }}>Value confidence</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>{valueConfidence}%</div>
                </div>
              </div>
            </div>
          ) : null}

          <div
            style={{
              border: '1px solid #e5e7eb',
              borderRadius: 12,
              padding: 12,
              marginBottom: 16,
              background: 'white',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              <div style={{ fontSize: 15, fontWeight: 700 }}>Lead Summary</div>

              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: 999,
                  background: scoreBadge.bg,
                  color: scoreBadge.fg,
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                {scoreBadge.label}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Customer</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{threadState.customer_name || '—'}</div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Phone</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{threadState.customer_phone || '—'}</div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Lead type</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{getLeadTypeLabel(threadState.lead_type)}</div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Urgency</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{getUrgencyLabel(threadState.urgency)}</div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Customer intent</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  {getCustomerIntentLabel(threadState.customer_intent)}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Estimated value</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#065f46' }}>
                  {estimatedValue > 0 ? formatCurrency(estimatedValue) : '—'}
                </div>
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: 12, color: '#6b7280' }}>AI job summary</div>
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{threadState.job_summary || '—'}</div>
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Service address</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{threadState.customer_address || '—'}</div>
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Job notes</div>
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{threadState.job_notes || '—'}</div>
              </div>
            </div>
          </div>
        </>
      ) : null}

      <div style={{ border: '1px solid #ddd', borderRadius: 10, padding: 12, marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={threadState?.is_lead === true}
              onChange={(e) => updateThreadState({ is_lead: e.target.checked })}
              disabled={loading}
            />
            Lead
          </label>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={threadState?.is_job_opportunity === true}
              onChange={(e) => updateThreadState({ is_job_opportunity: e.target.checked })}
              disabled={loading}
            />
            Potential job
          </label>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 12, opacity: 0.8 }}>Score</span>
            <input
              type="range"
              min={0}
              max={100}
              value={threadState?.lead_score ?? 0}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), lead_score: Number(e.target.value) }))
              }
              onMouseUp={() => updateThreadState({ lead_score: threadState?.lead_score ?? 0 })}
              onTouchEnd={() => updateThreadState({ lead_score: threadState?.lead_score ?? 0 })}
              disabled={loading}
            />
            <span style={{ width: 32, textAlign: 'right' }}>{threadState?.lead_score ?? 0}</span>
          </label>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 12, opacity: 0.8 }}>Status</span>
            <select
              value={threadState?.status ?? 'triaged'}
              onChange={(e) => updateThreadState({ status: e.target.value })}
              disabled={loading}
            >
              <option value="triaged">triaged</option>
              <option value="needs_review">needs_review</option>
              <option value="draft_ready">draft_ready</option>
              <option value="sent">sent</option>
              <option value="closed">closed</option>
            </select>
          </label>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={threadState?.needs_human_review === true}
              onChange={(e) => updateThreadState({ needs_human_review: e.target.checked })}
              disabled={loading}
            />
            Needs human review
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Customer name</label>
            <input
              value={threadState?.customer_name ?? ''}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), customer_name: e.target.value }))
              }
              onBlur={() => updateThreadState({ customer_name: threadState?.customer_name ?? null })}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Customer phone</label>
            <input
              value={threadState?.customer_phone ?? ''}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), customer_phone: e.target.value }))
              }
              onBlur={() => updateThreadState({ customer_phone: threadState?.customer_phone ?? null })}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Customer intent</label>
            <select
              value={threadState?.customer_intent ?? 'unknown'}
              onChange={(e) =>
                updateThreadState({
                  customer_intent: e.target.value,
                })
              }
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            >
              <option value="unknown">unknown</option>
              <option value="book_service">book_service</option>
              <option value="request_quote">request_quote</option>
              <option value="replacement_shopping">replacement_shopping</option>
              <option value="maintenance">maintenance</option>
              <option value="support">support</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Estimated job value</label>
            <input
              type="number"
              value={threadState?.estimated_job_value ?? 0}
              onChange={(e) =>
                setThreadState((s) => ({
                  ...(s ?? ({} as any)),
                  estimated_job_value: Number(e.target.value || 0),
                }))
              }
              onBlur={() => updateThreadState({ estimated_job_value: threadState?.estimated_job_value ?? 0 })}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Value confidence</label>
            <input
              type="number"
              min={0}
              max={100}
              value={threadState?.value_confidence ?? 0}
              onChange={(e) =>
                setThreadState((s) => ({
                  ...(s ?? ({} as any)),
                  value_confidence: Number(e.target.value || 0),
                }))
              }
              onBlur={() => updateThreadState({ value_confidence: threadState?.value_confidence ?? 0 })}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Service address</label>
            <input
              value={threadState?.customer_address ?? ''}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), customer_address: e.target.value }))
              }
              onBlur={() => updateThreadState({ customer_address: threadState?.customer_address ?? null })}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>AI job summary</label>
            <textarea
              value={threadState?.job_summary ?? ''}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), job_summary: e.target.value }))
              }
              onBlur={() => updateThreadState({ job_summary: threadState?.job_summary ?? null })}
              rows={2}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', fontSize: 12, opacity: 0.8 }}>Job notes</label>
            <textarea
              value={threadState?.job_notes ?? ''}
              onChange={(e) =>
                setThreadState((s) => ({ ...(s ?? ({} as any)), job_notes: e.target.value }))
              }
              onBlur={() => updateThreadState({ job_notes: threadState?.job_notes ?? null })}
              rows={3}
              style={{ width: '100%', padding: 8, marginTop: 6 }}
              disabled={loading}
            />
          </div>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <h3>Messages</h3>
        {messages.map((msg) => (
          <div
            key={msg.id}
            style={{
              marginBottom: 12,
              padding: 10,
              backgroundColor: msg.direction === 'inbound' ? '#f0f0f0' : '#e3f2fd',
              borderRadius: 6,
            }}
          >
            <p style={{ fontSize: 12, opacity: 0.7 }}>
              {msg.direction === 'inbound' ? 'From' : 'To'}: {msg.subject}
            </p>
            <p>{msg.body_text}</p>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Draft Reply</h3>
          <button onClick={regenerateDraft} disabled={loading || !threadState}>
            {draft ? 'Regenerate' : 'Generate'}
          </button>
        </div>

        <div
          style={{
            marginTop: 8,
            marginBottom: 10,
            padding: '8px 10px',
            borderRadius: 8,
            background: '#f9fafb',
            border: '1px solid #e5e7eb',
            fontSize: 13,
            color: '#374151',
          }}
        >
          Replying as: <span style={{ fontWeight: 700 }}>{companyName || 'Your company'}</span>
        </div>

        {draft ? (
          <div
            style={{
              marginTop: 8,
              marginBottom: 10,
              padding: '10px 12px',
              borderRadius: 10,
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
            }}
          >
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 6 }}>
              AI Draft • Generated {draft.created_at ? new Date(draft.created_at).toLocaleString() : '—'}
            </div>

            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 4 }}>Subject</div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{draftSubject || '(no subject)'}</div>
          </div>
        ) : null}

        {inboxAccountId ? (
          <div style={{ marginBottom: 10 }}>
            <ReconnectGmailButton inboxAccountId={inboxAccountId} />
          </div>
        ) : null}

        {draft ? (
          <>
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={7}
              style={{ width: '100%', padding: 8, marginBottom: 12, marginTop: 8 }}
              disabled={loading || sending}
            />
            <button onClick={sendDraft} disabled={loading || sending}>
              {sending ? 'Sending…' : 'Send Reply'}
            </button>
          </>
        ) : (
          <p style={{ marginTop: 8, opacity: 0.8 }}>No draft yet.</p>
        )}
      </div>
    </div>
  )
}