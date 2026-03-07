import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'HVAC AI Inbox',
  description: 'AI Inbox MVP',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui' }}>
        {children}
      </body>
    </html>
  )
}