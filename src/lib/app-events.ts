import { supabaseAdmin } from '@/lib/supabase-admin'

type Severity = 'info' | 'warn' | 'error'

export async function logEvent(args: {
  org_id?: string | null
  user_id?: string | null
  source: string
  event: string
  severity?: Severity
  correlation_id: string
  meta?: any
  error?: string | null
}) {
  const sb = supabaseAdmin()
  await sb.from('app_events').insert({
    org_id: args.org_id ?? null,
    user_id: args.user_id ?? null,
    source: args.source,
    event: args.event,
    severity: args.severity ?? 'info',
    correlation_id: args.correlation_id,
    meta: args.meta ?? {},
    error: args.error ?? null,
  })
}