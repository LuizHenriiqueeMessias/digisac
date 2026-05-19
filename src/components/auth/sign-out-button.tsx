'use client'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'

export function SignOutButton() {
  const router = useRouter()
  async function handleSignOut() {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.replace('/login')
  }
  return (
    <button
      onClick={handleSignOut}
      className="sb-item sb-signout"
      aria-label="Sair"
      title="Sair"
    >
      <LogOut aria-hidden="true" className="sb-item-icon" size={20} strokeWidth={1.9} />
      <span className="sb-item-label">Sair</span>
    </button>
  )
}
