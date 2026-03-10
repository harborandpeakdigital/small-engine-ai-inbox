export const metadata = {
  title: 'Privacy Policy | HVAC AI Inbox',
}

export default function PrivacyPage() {
  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: 24, fontFamily: 'system-ui', lineHeight: 1.6 }}>
      <h1 style={{ marginTop: 0 }}>Privacy Policy</h1>
      <p><strong>Last updated:</strong> March 10, 2026</p>

      <p>
        HVAC AI Inbox (“we,” “our,” or “us”) provides AI-assisted shared inbox software for HVAC companies.
        This Privacy Policy explains what information we collect, how we use it, when we share it, and what
        choices you have when using the service.
      </p>

      <h2>1. Information We Collect</h2>
      <p>We may collect the following categories of information:</p>
      <ul>
        <li>Account information, such as your name, email address, and organization name.</li>
        <li>Authentication and login information used to access the app.</li>
        <li>Connected inbox information, including Gmail account identifiers and related mailbox metadata.</li>
        <li>Email and message data, including thread metadata, message content, draft replies, and send history.</li>
        <li>Lead and workflow data, such as triage status, notes, customer contact details, addresses, and urgency information.</li>
        <li>Usage and diagnostic data, such as logs, app events, sync state, and error information.</li>
        <li>Billing and subscription data, including customer and subscription identifiers processed through Stripe.</li>
      </ul>

      <h2>2. How We Use Information</h2>
      <p>We use information to:</p>
      <ul>
        <li>Authenticate users and manage access to the service.</li>
        <li>Connect inboxes and sync email threads and messages.</li>
        <li>Generate AI-assisted draft replies for user review.</li>
        <li>Send replies only when a user explicitly initiates a send action.</li>
        <li>Provide product functionality, billing, customer support, security, and troubleshooting.</li>
        <li>Monitor service reliability, detect abuse, and improve the product.</li>
      </ul>

      <h2>3. AI-Generated Content</h2>
      <p>
        HVAC AI Inbox may use third-party AI providers to generate draft replies and related workflow outputs.
        AI-generated content may be incomplete or inaccurate and should be reviewed by the user before being sent.
      </p>

      <h2>4. Connected Inbox and Google Data</h2>
      <p>
        If you connect a Gmail account, we access Google user data only as needed to provide the requested inbox
        functionality, such as syncing threads, generating draft replies, and sending messages at your direction.
      </p>
      <p>
        We do not use Gmail-connected data for unrelated advertising purposes.
      </p>

      <h2>5. Service Providers and Subprocessors</h2>
      <p>We may use third-party service providers to operate the service, including providers for:</p>
      <ul>
        <li>Hosting and deployment</li>
        <li>Database and authentication</li>
        <li>Email and Google integrations</li>
        <li>AI processing</li>
        <li>Payments and subscriptions</li>
        <li>Error monitoring and operational logging</li>
      </ul>
      <p>
        These providers may include Supabase, Google, OpenAI, Stripe, and Vercel, depending on how the service is configured.
      </p>

      <h2>6. Legal Bases and Business Purposes</h2>
      <p>
        We process information to provide the services you request, maintain the security and operation of the platform,
        communicate with users, comply with legal obligations, and support our legitimate business interests in operating
        and improving the product.
      </p>

      <h2>7. Data Retention</h2>
      <p>
        We retain information for as long as reasonably necessary to provide the service, maintain business and billing
        records, resolve disputes, enforce agreements, comply with legal obligations, and support product security and reliability.
      </p>

      <h2>8. Data Sharing</h2>
      <p>We do not sell personal information for money. We may share information:</p>
      <ul>
        <li>With service providers that help us operate the platform.</li>
        <li>When required by law, regulation, subpoena, or legal process.</li>
        <li>To protect the rights, safety, security, and integrity of the service, our users, or others.</li>
        <li>As part of a merger, acquisition, financing, or sale of assets.</li>
      </ul>

      <h2>9. Security</h2>
      <p>
        We use reasonable administrative, technical, and organizational safeguards designed to protect personal information.
        However, no method of transmission or storage is completely secure, and we cannot guarantee absolute security.
      </p>

      <h2>10. Your Choices and Rights</h2>
      <p>
        You may contact us to request help with account access, connected inbox issues, or deletion-related requests.
        Depending on where you are located, you may also have privacy rights under applicable law.
      </p>

      <h2>11. Children’s Privacy</h2>
      <p>
        The service is intended for business use and is not directed to children.
      </p>

      <h2>12. International Data Transfers</h2>
      <p>
        If you access the service from outside the United States, your information may be processed in the United States
        or other countries where our service providers operate.
      </p>

      <h2>13. Changes to This Policy</h2>
      <p>
        We may update this Privacy Policy from time to time. The updated version will be posted on this page with a revised effective date.
      </p>

      <h2>14. Contact</h2>
      <p>
        If you have questions about this Privacy Policy, contact us at:
      </p>
      <p>
        <strong>Harbor &amp; Peak Digital</strong><br />
        contact@harborandpeakdigital.com
      </p>
    </div>
  )
}