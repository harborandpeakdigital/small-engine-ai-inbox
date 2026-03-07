'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabaseBrowser } from '@/lib/supabase-browser'

export default function LoginPage() {
  const router = useRouter()
  const supabase = useMemo(() => supabaseBrowser(), [])
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [orgName, setOrgName] = useState('My HVAC Company')

  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState<string>('')

  async function callOnboard(accessToken: string) {
    const res = await fetch('/api/onboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ orgName }),
    })

    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json?.error ?? `Onboard failed (${res.status})`)
    return json
  }

  async function ensureOrgExists() {
    const { data: mem, error } = await supabase
      .from('org_members')
      .select('org_id')
      .limit(1)
      .maybeSingle()

    if (error) throw new Error(error.message)
    return !!mem?.org_id
  }

  async function handleSubmit() {
    setLoading(true)
    setMsg('')

    try {
      if (!email || !password) throw new Error('Email and password are required.')

      if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password })
        if (error) throw new Error(error.message)

        // Many Supabase projects require email confirmation.
        setMsg(
          'Sign-up successful. If email confirmation is enabled, confirm your email, then switch to Sign In.'
        )
        setLoading(false)
        return
      }

      // Sign in
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw new Error(error.message)

      const token = data.session?.access_token
      if (!token) throw new Error('No session token returned.')

      // If user has no org, run onboarding
      const hasOrg = await ensureOrgExists()
      if (!hasOrg) {
        setMsg('Creating your organization...')
        await callOnboard(token)
      }

      router.replace('/app')
    } catch (e: any) {
      setMsg(`Error: ${e.message}`)
      setLoading(false)
    }
  }

  async function signOut() {
    await supabase.auth.signOut()
    setMsg('Signed out.')
  }

  return (
    <div style={{ maxWidth: 420, margin: '0 auto', padding: 24, fontFamily: 'system-ui' }}>
      <h1 style={{ marginTop: 0 }}>HVAC AI Inbox</h1>

      <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
        <button
          onClick={() => setMode('signin')}
          disabled={loading}
          style={{ fontWeight: mode === 'signin' ? 700 : 400 }}
        >
          Sign in
        </button>
        <button
          onClick={() => setMode('signup')}
          disabled={loading}
          style={{ fontWeight: mode === 'signup' ? 700 : 400 }}
        >
          Sign up
        </button>
      </div>

      <label>Email</label>
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@company.com"
        style={{ width: '100%', padding: 10, marginTop: 6, marginBottom: 12 }}
        autoComplete="email"
      />

      <label>Password</label>
      <input
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="••••••••"
        style={{ width: '100%', padding: 10, marginTop: 6, marginBottom: 12 }}
        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
      />

      {mode === 'signin' && (
        <>
          <label>Organization name (first login only)</label>
          <input
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            style={{ width: '100%', padding: 10, marginTop: 6, marginBottom: 12 }}
          />
        </>
      )}

      <button onClick={handleSubmit} disabled={loading} style={{ width: '100%', padding: 12 }}>
        {loading ? 'Working…' : mode === 'signup' ? 'Create account' : 'Sign in'}
      </button>

      <button onClick={signOut} disabled={loading} style={{ width: '100%', padding: 12, marginTop: 10 }}>
        Sign out
      </button>

      {msg && <p style={{ marginTop: 14, whiteSpace: 'pre-wrap' }}>{msg}</p>}

      <p style={{ marginTop: 14, opacity: 0.75 }}>
        After signing in, you’ll be redirected to <b>/app</b>.
      </p>
    </div>
  )
}