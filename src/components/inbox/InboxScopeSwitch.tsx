'use client'

import { useInboxStore } from '@/lib/inbox/store'

export function InboxScopeSwitch() {
  const inboxScope = useInboxStore((state) => state.inboxScope)
  const setInboxScope = useInboxStore((state) => state.setInboxScope)

  return (
    <div className="tab-strip" aria-label="Alternar visão da inbox">
      <button
        type="button"
        className={`tab-btn ${inboxScope === 'ALL' ? 'active' : ''}`}
        onClick={() => setInboxScope('ALL')}
      >
        Visao geral
      </button>
      <button
        type="button"
        className={`tab-btn ${inboxScope === 'OWN' ? 'active' : ''}`}
        onClick={() => setInboxScope('OWN')}
      >
        Meus clientes
      </button>
    </div>
  )
}
