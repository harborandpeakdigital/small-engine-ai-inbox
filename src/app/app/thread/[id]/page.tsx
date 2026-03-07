// src/app/app/thread/[id]/page.tsx
import { redirect } from 'next/navigation'

export default async function AppThreadRedirect({ params }: { params: { id: string } }) {
  redirect(`/thread/${params.id}`)
}