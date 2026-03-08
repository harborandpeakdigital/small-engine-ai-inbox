import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'HVAC AI Inbox',
  description: 'AI-powered shared inbox for HVAC companies. Sync Gmail, triage leads, draft replies, and send faster.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
          background: '#f8fafc',
          color: '#111827',
        }}
      >
        {children}
      </body>
    </html>
  )
}