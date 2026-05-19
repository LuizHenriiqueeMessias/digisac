'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import {
  BarChart3,
  Inbox as InboxIcon,
  Layers3,
  LogOut,
  MessagesSquare,
  Settings,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ElevaxLogo } from '@/components/brand/ElevaxLogo'
import { createClient } from '@/lib/supabase/client'
import { useInboxStore } from '@/lib/inbox/store'
import {
  canUseAgentInboxApi,
  canViewDashboard,
  canViewGroups,
  canViewSquads,
  getRoleLabel,
  normalizeAppRole,
  type AppRole,
} from '@/lib/auth/roles'
import type { OperationSidebarSummary, OperationSidebarStatus } from '@/lib/operations/sidebar-summary'

const SIDEBAR_ITEMS = [
  { label: 'Inbox', href: '/inbox', roles: ['admin', 'leader', 'supervisor', 'agent'], icon: InboxIcon },
  { label: 'Squads', href: '/squads', roles: ['admin', 'leader', 'supervisor', 'agent'], icon: Layers3 },
  { label: 'Grupos', href: '/groups', roles: ['admin', 'leader', 'supervisor', 'agent'], icon: MessagesSquare },
  { label: 'Usuarios', href: '/admin/users', roles: ['admin', 'supervisor'], icon: UsersRound },
  { label: 'Dashboard', href: '/dashboard', roles: ['admin', 'leader', 'supervisor'], icon: BarChart3 },
] satisfies Array<{ label: string; href: string; roles: AppRole[]; icon: LucideIcon }>
const OPERATION_SUMMARY_BOOT_DELAY_MS = 12000

interface SidebarProps {
  role: AppRole | string
  userName: string
  userSquadLabel?: string | null
}

async function fetchOperationSidebarSummary(supportAccountId: string): Promise<OperationSidebarSummary> {
  const params = new URLSearchParams({ supportAccountId })
  const response = await fetch(`/api/operations/sidebar-summary?${params.toString()}`, {
    credentials: 'same-origin',
  })

  if (!response.ok) {
    throw new Error('Nao foi possivel carregar o status da operacao.')
  }

  return response.json() as Promise<OperationSidebarSummary>
}

function formatOperationWait(minutes: number | null): string {
  if (!minutes || minutes < 60) {
    return `${minutes ?? 0} min`
  }

  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}min` : `${hours}h`
}

function formatOperationUpdatedAt(value: string | null | undefined): string {
  if (!value) {
    return 'Atualizando'
  }

  const timestamp = new Date(value).getTime()
  if (Number.isNaN(timestamp)) {
    return 'Atualizado agora'
  }

  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(timestamp))
}

function getOperationStatusLabel(status: OperationSidebarStatus): string {
  if (status === 'critical') return 'Atencao imediata'
  if (status === 'watch') return 'Perto do limite'
  return 'Operacao estavel'
}

export function Sidebar({ role, userName, userSquadLabel }: SidebarProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [canLoadOperationSummary, setCanLoadOperationSummary] = useState(false)
  const supportAccountId = useInboxStore((state) => state.supportAccountId)
  const normalizedRole = normalizeAppRole(role)
  const canReadOperation = canUseAgentInboxApi(normalizedRole)
  const canOpenDashboard = canViewDashboard(normalizedRole)
  const {
    data: operationSummary,
    isError: isOperationSummaryError,
    isLoading: isOperationSummaryLoading,
  } = useQuery({
    queryKey: ['operation-sidebar-summary', normalizedRole, supportAccountId],
    queryFn: () => fetchOperationSidebarSummary(supportAccountId),
    enabled: canLoadOperationSummary && canReadOperation && Boolean(supportAccountId),
    staleTime: 45 * 1000,
    refetchInterval: 60 * 1000,
    refetchOnWindowFocus: false,
  })
  const visibleItems = useMemo(
    () =>
      SIDEBAR_ITEMS.filter((item) => {
        if (item.href === '/squads') return canViewSquads(normalizedRole)
        if (item.href === '/groups') return canViewGroups(normalizedRole)
        return item.roles.includes(normalizedRole)
      }),
    [normalizedRole]
  )
  const safeUserName = userName || 'Digisac'
  const operationStatus: OperationSidebarStatus = isOperationSummaryError
    ? 'watch'
    : operationSummary?.status ?? 'stable'
  const operationStatusLabel = canLoadOperationSummary && isOperationSummaryLoading
    ? 'Atualizando operacao'
    : isOperationSummaryError
      ? 'Status indisponivel'
      : operationSummary?.statusLabel ?? getOperationStatusLabel(operationStatus)
  const operationDescription = isOperationSummaryError
    ? 'Nao foi possivel atualizar agora.'
    : operationSummary?.statusDescription ?? 'Sem clientes perto do limite agora.'
  const operationBadgeCount = operationSummary?.lateCount ?? 0
  const operationBacklogCount = operationSummary?.backlogCount ?? 0
  const operationSquads = operationSummary?.squads.slice(0, 4) ?? []
  const operationMenuTitle = `${operationStatusLabel}. ${operationBadgeCount} atrasada${operationBadgeCount === 1 ? '' : 's'} hoje.`

  useEffect(() => {
    const timeoutId = globalThis.setTimeout(() => {
      setCanLoadOperationSummary(true)
    }, OPERATION_SUMMARY_BOOT_DELAY_MS)

    return () => globalThis.clearTimeout(timeoutId)
  }, [])

  async function handleSignOut() {
    if (isSigningOut) {
      return
    }

    setIsSigningOut(true)
    const supabase = createClient()
    await supabase.auth.signOut()
    router.replace('/login')
    router.refresh()
  }

  return (
    <aside className="sidebar">
      <div className="sb-top">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={`sb-brand sb-operation-trigger sb-operation-trigger--${operationStatus}`}
              aria-label={`Abrir status da operacao. ${operationMenuTitle}`}
              title={operationMenuTitle}
            >
              <span className="sb-operation-ring">
                <ElevaxLogo variant="mark" />
                {operationBadgeCount > 0 ? (
                  <span className="sb-operation-badge" aria-hidden="true">
                    {operationBadgeCount > 99 ? '99+' : operationBadgeCount}
                  </span>
                ) : null}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="right"
            align="start"
            sideOffset={14}
            className="sb-operation-menu"
          >
            <DropdownMenuLabel className="sb-operation-header">
              <span className={`sb-operation-status-dot sb-operation-status-dot--${operationStatus}`} aria-hidden="true" />
              <span className="sb-operation-kicker">Operacao</span>
              <strong>{operationStatusLabel}</strong>
              <small>{operationDescription}</small>
            </DropdownMenuLabel>
            <div className="sb-operation-metrics" aria-label="Resumo da operacao">
              <div className="sb-operation-metric">
                <strong>{operationSummary?.openCount ?? 0}</strong>
                <span>Abertas</span>
              </div>
              <div className="sb-operation-metric">
                <strong>{operationSummary?.waitingCount ?? 0}</strong>
                <span>Aguardando</span>
              </div>
              <div className="sb-operation-metric sb-operation-metric--late">
                <strong>{operationBadgeCount}</strong>
                <span>Atrasadas hoje</span>
              </div>
              <div className="sb-operation-metric">
                <strong>{operationBacklogCount}</strong>
                <span>Backlog</span>
              </div>
            </div>
            <DropdownMenuSeparator />
            <div className="sb-operation-squads" aria-label="Squads em atencao">
              {operationSquads.length > 0 ? (
                operationSquads.map((squad) => (
                  <div key={squad.squadId} className="sb-operation-squad">
                    <span className="sb-operation-squad-name">{squad.squadName}</span>
                    <span className="sb-operation-squad-meta">
                      {squad.lateCount > 0
                        ? `${squad.lateCount} atrasada${squad.lateCount === 1 ? '' : 's'} hoje`
                        : squad.watchCount > 0
                          ? `${squad.watchCount} perto do limite`
                          : squad.backlogCount > 0
                            ? `${squad.backlogCount} no backlog`
                          : `${squad.openCount} aberta${squad.openCount === 1 ? '' : 's'}`}
                    </span>
                    <span className="sb-operation-squad-time">
                      {formatOperationWait(squad.oldestWaitMinutes)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="sb-operation-empty">Nenhuma conversa aberta no escopo atual.</div>
              )}
            </div>
            <DropdownMenuSeparator />
            <div className="sb-operation-footer-row">
              <span>Atualizado {formatOperationUpdatedAt(operationSummary?.generatedAt)}</span>
              <span>{operationSummary?.businessWindowActive === false ? 'Fora do SLA' : 'SLA ativo'}</span>
            </div>
            <DropdownMenuItem asChild className="sb-operation-action">
              <Link href="/inbox" prefetch={false}>Abrir Inbox</Link>
            </DropdownMenuItem>
            {canOpenDashboard ? (
              <DropdownMenuItem asChild className="sb-operation-action">
                <Link href="/dashboard" prefetch={false}>Ver dashboard</Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav className="sb-nav">
        {visibleItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + '/')
          const ItemIcon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              className={`sb-item ${isActive ? 'active' : ''}`}
              aria-label={item.label}
              title={item.label}
              onMouseEnter={() => router.prefetch(item.href)}
              onFocus={() => router.prefetch(item.href)}
            >
              <ItemIcon aria-hidden="true" className="sb-item-icon" size={20} strokeWidth={1.9} />
              <span className="sb-item-label">{item.label}</span>
            </Link>
          )
        })}
      </nav>

      <div className="sb-footer">
        <Link
          href="/settings"
          prefetch={false}
          className={`sb-settings-trigger ${pathname === '/settings' || pathname.startsWith('/settings/') ? 'active' : ''}`}
          aria-label="Abrir configuracoes"
          title="Configuracoes"
          onMouseEnter={() => router.prefetch('/settings')}
          onFocus={() => router.prefetch('/settings')}
        >
          <Settings size={20} aria-hidden="true" />
        </Link>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="sb-user sb-user-profile sb-user-trigger"
              aria-label={`Abrir menu de ${safeUserName}`}
              title={`${safeUserName} - ${getRoleLabel(normalizedRole)}`}
            >
              <Avatar
                name={safeUserName}
                size="sm"
                shape="square"
                className="sb-avatar"
              />
              <div className="sb-usercopy">
                <div className="sb-uname">{safeUserName}</div>
                <div className="sb-urole">{getRoleLabel(normalizedRole)}</div>
                {userSquadLabel ? <div className="sb-usquad">{userSquadLabel}</div> : null}
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="right"
            align="end"
            sideOffset={12}
            className="sb-account-menu sb-account-menu--compact"
          >
            <DropdownMenuLabel className="sb-account-label">
              <span className="sb-account-name">{safeUserName}</span>
              <span className="sb-account-meta">{getRoleLabel(normalizedRole)}</span>
              {userSquadLabel ? <span className="sb-account-meta">{userSquadLabel}</span> : null}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault()
                void handleSignOut()
              }}
              className="sb-account-item sb-account-item-danger"
              disabled={isSigningOut}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{isSigningOut ? 'Saindo...' : 'Sair da conta'}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  )
}
