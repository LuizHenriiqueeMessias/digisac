'use client'

import { usePathname } from 'next/navigation'

interface AppShellFrameProps {
  children: React.ReactNode
}

export function AppShellFrame({ children }: AppShellFrameProps) {
  const pathname = usePathname()
  const isInbox = pathname === '/inbox' || pathname.startsWith('/inbox/')

  return (
    <div className={`app-shell${isInbox ? ' app-shell--inbox' : ''}`}>
      {children}
    </div>
  )
}
