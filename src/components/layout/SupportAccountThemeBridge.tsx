'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { useRouter } from 'next/navigation'
import {
  SUPPORT_ACCOUNT_COOKIE_KEY,
  SUPPORT_ACCOUNT_STORAGE_KEY,
  getSupportAccountById,
  getStoredSupportAccountId,
  persistSupportAccountPreference,
} from '@/lib/support-accounts'
import { useInboxStore } from '@/lib/inbox/store'

function applySupportAccountTheme(supportAccountId: string) {
  const slug = getSupportAccountById(supportAccountId).slug
  document.documentElement.dataset.supportAccount = slug
}

function readSupportAccountCookie(): string | null {
  const prefix = `${SUPPORT_ACCOUNT_COOKIE_KEY}=`
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith(prefix))

  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null
}

export function SupportAccountThemeBridge() {
  const router = useRouter()
  const pathname = usePathname()
  const supportAccountId = useInboxStore((state) => state.supportAccountId)

  useEffect(() => {
    applySupportAccountTheme(persistSupportAccountPreference(supportAccountId))
  }, [supportAccountId])

  useEffect(() => {
    const cookieBeforeSync = readSupportAccountCookie()
    const syncedSupportAccountId = persistSupportAccountPreference(getStoredSupportAccountId())
    applySupportAccountTheme(syncedSupportAccountId)

    const needsServerCookieRefresh =
      cookieBeforeSync !== syncedSupportAccountId &&
      (pathname === '/dashboard' ||
        pathname.startsWith('/dashboard/') ||
        pathname === '/groups' ||
        pathname.startsWith('/groups/'))

    if (needsServerCookieRefresh) {
      const refreshKey = `support-account-cookie-refresh:${syncedSupportAccountId}`
      if (window.sessionStorage.getItem(refreshKey) !== '1') {
        window.sessionStorage.setItem(refreshKey, '1')
        router.refresh()
      }
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === SUPPORT_ACCOUNT_STORAGE_KEY) {
        applySupportAccountTheme(getStoredSupportAccountId())
      }
    }

    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [pathname, router])

  return null
}
