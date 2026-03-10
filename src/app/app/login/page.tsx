'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabaseBrowser } from '@/lib/supabase-browser'

export default function LoginPage() {
  const router = useRouter()
  const supabase = useMemo(() => supabaseBrowser(), [])

  const [loading, setLoading] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true

    ;(async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession()

      if (!alive) return

      if (session?.access_token) {
        router.replace('/')
        return
      }

      setCheckingSession(false)
    })()

    return () => {
      alive = false
    }
  }, [router, supabase])

  async function signInWithGoogle() {
    try {
      setLoading(true)
      setError(null)

      const origin = window.location.origin

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${origin}/`,
        },
      })

      if (error) throw error
    } catch (e: any) {
      setError(e?.message ?? 'Failed to start sign-in')
      setLoading(false)
    }
  }

  if (checkingSession) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
        }}
      >
        <div style={{ fontSize: 14, opacity: 0.75 }}>Loading...</div>
      </div>
    )
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: '1.1fr 0.9fr',
        background: 'linear-gradient(135deg, #eef2ff 0%, #f8fafc 45%, #ffffff 100%)',
      }}
    >
      <div
        style={{
          padding: '64px 56px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            width: 'fit-content',
            padding: '6px 10px',
            borderRadius: 999,
            background: '#e0e7ff',
            color: '#3730a3',
            fontSize: 12,
            fontWeight: 700,
            marginBottom: 18,
          }}
        >
          Built for HVAC teams
        </div>

        <h1
          style={{
            fontSize: 48,
            lineHeight: 1.02,
            margin: 0,
            letterSpacing: -1.5,
            maxWidth: 700,
          }}
        >
          Turn your shared HVAC inbox into a lead-closing machine.
        </h1>

        <p
          style={{
            marginTop: 18,
            fontSize: 18,
            lineHeight: 1.6,
            color: '#4b5563',
            maxWidth: 650,
          }}
        >
          HVAC AI Inbox connects your Gmail, syncs inbound threads, flags likely leads, drafts replies, and keeps your
          team moving without letting hot jobs sit unanswered.
        </p>

        <div
          style={{
            display: 'grid',
            gap: 14,
            marginTop: 30,
            maxWidth: 680,
          }}
        >
          <FeatureRow
            title="Sync your real Gmail inbox"
            body="Connect your company inbox in minutes and bring active email conversations into one workspace."
          />
          <FeatureRow
            title="Spot leads faster"
            body="Triage incoming threads so your team can focus on estimate requests, installs, and service opportunities."
          />
          <FeatureRow
            title="Draft replies with AI"
            body="Generate fast reply drafts your staff can review before sending."
          />
        </div>

        <div
          style={{
            marginTop: 34,
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <button
            onClick={signInWithGoogle}
            disabled={loading}
            style={{
              borderRadius: 14,
              padding: '14px 18px',
              background: '#4f46e5',
              color: 'white',
              fontWeight: 800,
              border: 'none',
              cursor: 'pointer',
              fontSize: 15,
              boxShadow: '0 8px 24px rgba(79,70,229,0.22)',
            }}
          >
            {loading ? 'Opening Google sign-in...' : 'Sign in with Google'}
          </button>

          <div style={{ fontSize: 13, color: '#6b7280' }}>Beta access available now</div>
        </div>

        <div
          style={{
            marginTop: 14,
            fontSize: 13,
            color: '#6b7280',
            maxWidth: 620,
            lineHeight: 1.5,
          }}
        >
          AI drafts are suggestions for review. Replies are only sent when your team clicks send.
        </div>

        {error ? (
          <div
            style={{
              marginTop: 16,
              padding: 12,
              borderRadius: 12,
              background: '#fef2f2',
              color: '#991b1b',
              border: '1px solid #fecaca',
              fontSize: 14,
              maxWidth: 560,
            }}
          >
            {error}
          </div>
        ) : null}

        <div
          style={{
            marginTop: 28,
            fontSize: 13,
            color: '#6b7280',
            display: 'flex',
            gap: 14,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <a href="/privacy" style={{ color: 'inherit' }}>
            Privacy Policy
          </a>
          <a href="/terms" style={{ color: 'inherit' }}>
            Terms of Service
          </a>
        </div>
      </div>

      <div
        style={{
          padding: '40px 40px 40px 0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 520,
            borderRadius: 24,
            background: 'white',
            border: '1px solid #e5e7eb',
            boxShadow: '0 20px 60px rgba(15,23,42,0.08)',
            padding: 24,
          }}
        >
          <div
            style={{
              borderRadius: 18,
              border: '1px solid #e5e7eb',
              overflow: 'hidden',
              background: '#fff',
            }}
          >
            <div
              style={{
                padding: '14px 16px',
                borderBottom: '1px solid #e5e7eb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ fontWeight: 700 }}>Inbox snapshot</div>
              <div
                style={{
                  fontSize: 12,
                  background: '#ecfeff',
                  color: '#155e75',
                  borderRadius: 999,
                  padding: '4px 8px',
                  fontWeight: 700,
                }}
              >
                AI triage active
              </div>
            </div>

            <MockThread
              subject="Need quote for AC replacement"
              meta="Lead • Score 92"
              snippet="We need to replace a rooftop unit at our office. Can someone come out this week for an estimate?"
            />
            <MockThread
              subject="No heat at rental property"
              meta="Needs review • Score 78"
              snippet="Tenant says the heat stopped working overnight. Looking for soonest availability."
            />
            <MockThread
              subject="Service agreement question"
              meta="Draft ready • Score 63"
              snippet="Can you explain what’s included in the annual maintenance plan?"
              last
            />
          </div>

          <div
            style={{
              marginTop: 18,
              display: 'grid',
              gap: 10,
            }}
          >
            <MiniStat label="Shared inbox" value="1 place for the team" />
            <MiniStat label="Lead triage" value="Faster response to hot jobs" />
            <MiniStat label="AI drafts" value="Human-reviewed before send" />
          </div>
        </div>
      </div>
    </div>
  )
}

function FeatureRow({ title, body }: { title: string; body: string }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '12px 1fr',
        gap: 12,
        alignItems: 'start',
      }}
    >
      <div
        style={{
          width: 12,
          height: 12,
          borderRadius: 999,
          background: '#4f46e5',
          marginTop: 7,
        }}
      />
      <div>
        <div style={{ fontWeight: 750, fontSize: 16 }}>{title}</div>
        <div style={{ fontSize: 15, color: '#4b5563', marginTop: 4, lineHeight: 1.55 }}>{body}</div>
      </div>
    </div>
  )
}

function MockThread({
  subject,
  meta,
  snippet,
  last = false,
}: {
  subject: string
  meta: string
  snippet: string
  last?: boolean
}) {
  return (
    <div
      style={{
        padding: 16,
        borderBottom: last ? 'none' : '1px solid #f3f4f6',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 10,
          alignItems: 'center',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 14 }}>{subject}</div>
        <div style={{ fontSize: 12, color: '#4f46e5', fontWeight: 700 }}>{meta}</div>
      </div>
      <div style={{ marginTop: 8, fontSize: 13, color: '#6b7280', lineHeight: 1.5 }}>{snippet}</div>
    </div>
  )
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 12,
        border: '1px solid #e5e7eb',
        borderRadius: 14,
        padding: '12px 14px',
        background: '#f9fafb',
      }}
    >
      <div style={{ fontSize: 13, color: '#6b7280', fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 13, color: '#111827', fontWeight: 700 }}>{value}</div>
    </div>
  )
}