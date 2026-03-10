'use client'

type FeedbackButtonProps = {
  variant?: 'default' | 'subtle'
}

export function FeedbackButton({ variant = 'default' }: FeedbackButtonProps) {
  function openFeedback() {
    const subject = encodeURIComponent('HVAC AI Inbox Beta Feedback')
    const body = encodeURIComponent(
`Hi,

I’m sending feedback about HVAC AI Inbox.

Type of feedback:
- Bug report
- Feature request
- General feedback

What happened:


What I expected:


Page / area:


Steps to reproduce (if applicable):


Browser / device:


Thanks.
`
    )

    window.location.href = `mailto:contact@harborandpeakdigital.com?subject=${subject}&body=${body}`
  }

  const isSubtle = variant === 'subtle'

  return (
    <button
      onClick={openFeedback}
      style={{
        borderRadius: 12,
        padding: isSubtle ? '8px 12px' : '10px 14px',
        border: '1px solid #e5e7eb',
        background: isSubtle ? '#fff' : '#f9fafb',
        color: '#111827',
        fontWeight: 650,
        cursor: 'pointer',
      }}
    >
      Report bug / Send feedback
    </button>
  )
}