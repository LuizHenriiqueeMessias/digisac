'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Search } from 'lucide-react'
import {
  addGroupToSquad,
  configureGroupMondayInteraction,
  removeGroupFromSquad,
} from '@/actions/group-actions'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getGroupDisplayName } from '@/lib/group-utils'
import { canEditGroupAssignment, type GroupAccessSquad } from '@/lib/groups/group-access'
import {
  filterVisibleGroups,
  getGroupRoutingIssueKind,
  groupHasMondayRoutingIssue,
  type GroupListFilter,
} from '@/lib/groups/group-filter'
import type { MondayInteractionResponsibleBoardOption } from '@/lib/monday-interaction-responsible-boards'
import type { SupportAccountSlug } from '@/lib/support-accounts'

type Group = {
  id: string
  name: string
  phone: string
  default_squad_id: string | null
  avatar_url?: string | null
  is_shared_support_group: boolean
  linked_squads: GroupAccessSquad[]
  monday_interaction_links: GroupMondayInteractionLink[]
}

export type MondayResponsibleBoardOption = MondayInteractionResponsibleBoardOption

export type GroupMondayInteractionLink = {
  squad_id: string
  responsible_board_id: string
  responsible_name: string
  monday_board_id: string
}

const AUTO_SYNC_STORAGE_KEY = 'groups:auto-sync-at'
const AUTO_SYNC_TTL_MS = 6 * 60 * 60 * 1000
const AUTO_SYNC_DELAY_MS = 2500
const INITIAL_GROUP_RENDER_COUNT = 80
const GROUP_RENDER_CHUNK_SIZE = 80
const NO_INTERACTION_BOARD_VALUE = '__none__'

function getGroupRoutingWarning(params: {
  group: Group
  linkedSquads: GroupAccessSquad[]
  defaultSquadId: string | null
  interactionLinks: GroupMondayInteractionLink[]
}): string | null {
  if (params.group.is_shared_support_group) {
    return null
  }

  const linkedSquadIds = new Set([
    ...(params.defaultSquadId ? [params.defaultSquadId] : []),
    ...params.linkedSquads.map((squad) => squad.id),
  ])

  if (linkedSquadIds.size === 0) {
    return 'Sem squad e sem quadro Monday'
  }

  const mondaySquadIds = new Set(params.interactionLinks.map((link) => link.squad_id))
  const missingSquads = params.linkedSquads.filter((squad) => !mondaySquadIds.has(squad.id))
  const hasMissingDefaultSquad =
    Boolean(params.defaultSquadId) &&
    !mondaySquadIds.has(params.defaultSquadId ?? '') &&
    !params.linkedSquads.some((squad) => squad.id === params.defaultSquadId)

  if (missingSquads.length === 0 && !hasMissingDefaultSquad) {
    return null
  }

  if (missingSquads.length === 1 && !hasMissingDefaultSquad) {
    return `Sem quadro Monday em ${missingSquads[0].name}`
  }

  const missingCount = missingSquads.length + (hasMissingDefaultSquad ? 1 : 0)
  return `Sem quadro Monday em ${missingCount} squads`
}

const GroupRow = memo(function GroupRow({
  group,
  manageableSquads,
  mondayResponsibleBoards,
  isAdmin,
  canManage,
  onMutationStart,
}: {
  group: Group
  manageableSquads: GroupAccessSquad[]
  mondayResponsibleBoards: MondayResponsibleBoardOption[]
  isAdmin: boolean
  canManage: boolean
  onMutationStart: () => void
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [linkedSquads, setLinkedSquads] = useState(group.linked_squads)
  const [defaultSquadId, setDefaultSquadId] = useState(group.default_squad_id)
  const [interactionLinks, setInteractionLinks] = useState(group.monday_interaction_links)
  const [selectedSquadId, setSelectedSquadId] = useState('')
  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  const canEditLink = canEditGroupAssignment(defaultSquadId, manageableSquadIds, isAdmin)
  const displayName = getGroupDisplayName(group.name, group.phone)
  const availableSquads = manageableSquads.filter(
    (squad) => !linkedSquads.some((linkedSquad) => linkedSquad.id === squad.id)
  )
  const responsibleBoardsBySquad = useMemo(() => {
    const boardsBySquad = new Map<string, MondayResponsibleBoardOption[]>()

    for (const board of mondayResponsibleBoards) {
      const current = boardsBySquad.get(board.squad_id) ?? []
      boardsBySquad.set(board.squad_id, [...current, board])
    }

    return boardsBySquad
  }, [mondayResponsibleBoards])
  const interactionLinksBySquad = useMemo(() => {
    return new Map(interactionLinks.map((link) => [link.squad_id, link]))
  }, [interactionLinks])
  const routingWarning = getGroupRoutingWarning({
    group,
    linkedSquads,
    defaultSquadId,
    interactionLinks,
  })

  useEffect(() => {
    if (isPending) {
      return
    }

    setLinkedSquads(group.linked_squads)
    setDefaultSquadId(group.default_squad_id)
    setInteractionLinks(group.monday_interaction_links)
    setSelectedSquadId('')
  }, [group.default_squad_id, group.linked_squads, group.monday_interaction_links, isPending])

  function handleLink(squadId: string) {
    const squadToLink = manageableSquads.find((squad) => squad.id === squadId)
    if (!squadToLink) {
      return
    }

    const previousLinkedSquads = linkedSquads
    const previousDefaultSquadId = defaultSquadId
    const nextDefaultSquadId = defaultSquadId ?? squadId

    onMutationStart()
    setSelectedSquadId('')
    setLinkedSquads((current) =>
      current.some((squad) => squad.id === squadId) ? current : [...current, squadToLink]
    )
    setDefaultSquadId(nextDefaultSquadId)

    startTransition(async () => {
      const result = await addGroupToSquad(group.id, squadId)

      if (!result.success) {
        setLinkedSquads(previousLinkedSquads)
        setDefaultSquadId(previousDefaultSquadId)
        import('sonner')
          .then(({ toast }) => toast.error(result.message ?? 'Erro ao adicionar squad.'))
          .catch(() => {})
        return
      }

      const mondayResult = 'responsibleBoardId' in result ? result : null

      if (mondayResult?.responsibleBoardId && mondayResult.responsibleName && mondayResult.mondayBoardId) {
        const responsibleBoardId = mondayResult.responsibleBoardId
        const responsibleName = mondayResult.responsibleName
        const mondayBoardId = mondayResult.mondayBoardId

        setInteractionLinks((current) => {
          const withoutSquad = current.filter((link) => link.squad_id !== squadId)
          return [
            ...withoutSquad,
            {
              squad_id: squadId,
              responsible_board_id: responsibleBoardId,
              responsible_name: responsibleName,
              monday_board_id: mondayBoardId,
            },
          ]
        })
      }

      import('sonner')
        .then(({ toast }) => {
          if (mondayResult?.provisionWarning) {
            toast.warning('Grupo vinculado. Verifique a cadencia do Monday.')
            return
          }

          if (mondayResult?.autoConfiguredMondayInteraction) {
            toast.success('Grupo vinculado e cadencia criada no Monday.')
            return
          }

          if ((mondayResult?.mondayBoardChoices ?? 0) > 1) {
            toast.info('Grupo vinculado. Defina o comunicador Monday.')
          }
        })
        .catch(() => {})

      router.refresh()
    })
  }

  function handleUnlink(squadId: string) {
    const previousLinkedSquads = linkedSquads
    const previousDefaultSquadId = defaultSquadId
    const previousInteractionLinks = interactionLinks
    const remainingSquads = linkedSquads.filter((squad) => squad.id !== squadId)
    const optimisticDefaultSquadId =
      defaultSquadId === squadId ? remainingSquads[0]?.id ?? null : defaultSquadId

    onMutationStart()
    setLinkedSquads(remainingSquads)
    setDefaultSquadId(optimisticDefaultSquadId)
    setInteractionLinks((current) => current.filter((link) => link.squad_id !== squadId))

    startTransition(async () => {
      const result = await removeGroupFromSquad(group.id, squadId)

      if (!result.success) {
        setLinkedSquads(previousLinkedSquads)
        setDefaultSquadId(previousDefaultSquadId)
        setInteractionLinks(previousInteractionLinks)
        import('sonner')
          .then(({ toast }) => toast.error(result.message ?? 'Erro ao remover squad.'))
          .catch(() => {})
        return
      }

      const nextPrimarySquadId = 'nextPrimarySquadId' in result
        ? result.nextPrimarySquadId
        : optimisticDefaultSquadId
      setDefaultSquadId(nextPrimarySquadId ?? optimisticDefaultSquadId)
      router.refresh()
    })
  }

  function handleInteractionChange(squad: GroupAccessSquad, value: string) {
    const previousInteractionLinks = interactionLinks
    const responsibleBoardId = value === NO_INTERACTION_BOARD_VALUE ? null : value
    const responsibleBoard = responsibleBoardId
      ? mondayResponsibleBoards.find((board) => board.id === responsibleBoardId) ?? null
      : null

    if (responsibleBoardId && !responsibleBoard) {
      import('sonner')
        .then(({ toast }) => toast.error('Responsavel do Monday nao encontrado.'))
        .catch(() => {})
      return
    }

    onMutationStart()
    setInteractionLinks((current) => {
      const withoutSquad = current.filter((link) => link.squad_id !== squad.id)

      if (!responsibleBoard) {
        return withoutSquad
      }

      return [
        ...withoutSquad,
        {
          squad_id: squad.id,
          responsible_board_id: responsibleBoard.id,
          responsible_name: responsibleBoard.responsible_name,
          monday_board_id: responsibleBoard.monday_board_id,
        },
      ]
    })

    startTransition(async () => {
      const result = await configureGroupMondayInteraction(group.id, squad.id, responsibleBoardId)

      if (!result.success) {
        setInteractionLinks(previousInteractionLinks)
        import('sonner')
          .then(({ toast }) => toast.error(result.message ?? 'Erro ao configurar interacao.'))
          .catch(() => {})
        return
      }

      import('sonner')
        .then(({ toast }) => {
          if (result.provisionWarning) {
            toast.warning('Interacao salva, mas a criacao dos itens futuros no Monday precisa de verificacao.')
            return
          }

          toast.success('Interacao do Monday atualizada.')
        })
        .catch(() => {})
      router.refresh()
    })
  }

  function renderInteractionControl(squad: GroupAccessSquad) {
    const currentLink = interactionLinksBySquad.get(squad.id)
    const boardOptions = responsibleBoardsBySquad.get(squad.id) ?? []

    if (!canManage) {
      return currentLink ? (
        <span className="groups-interaction-chip">
          Monday: {currentLink.responsible_name}
        </span>
      ) : null
    }

    if (boardOptions.length === 0 && !currentLink) {
      return null
    }

    return (
      <Select
        value={currentLink?.responsible_board_id ?? NO_INTERACTION_BOARD_VALUE}
        onValueChange={(value) => handleInteractionChange(squad, value)}
        disabled={isPending}
      >
        <SelectTrigger className="groups-interaction-select">
          <SelectValue placeholder="Comunicador Monday" />
        </SelectTrigger>
        <SelectContent
          className="groups-squad-select-menu"
          align="end"
          side="bottom"
          sideOffset={8}
        >
          <SelectItem value={NO_INTERACTION_BOARD_VALUE}>
            Sem comunicador
          </SelectItem>
          {boardOptions.map((board) => (
            <SelectItem key={board.id} value={board.id}>
              {board.responsible_name} - {board.monday_board_id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  return (
    <article className={`groups-card ${routingWarning ? 'groups-card--attention' : ''}`}>
      <div className="groups-name-cell">
        <div className="groups-name-stack">
          <span>{displayName}</span>
          <span>{group.phone}</span>
          {routingWarning ? (
            <span className="groups-routing-warning">{routingWarning}</span>
          ) : null}
        </div>
      </div>
      <div className="groups-squad-cell">
        {!canManage ? (
          linkedSquads.length > 0 ? (
            <div className="groups-linked-squads groups-linked-squads--readonly">
              {linkedSquads.map((squad) => (
                <div key={squad.id} className="groups-linked-squad">
                  <span className="tag tag-lime">
                    {squad.name}
                    {squad.id === defaultSquadId ? ' (principal)' : ''}
                  </span>
                  {renderInteractionControl(squad)}
                </div>
              ))}
            </div>
          ) : (
            <span className="tag tag-muted">Nao vinculado</span>
          )
        ) : linkedSquads.length > 0 ? (
          <div className="groups-squad-editor">
            <div className="groups-linked-squads">
              {linkedSquads.map((squad) => {
                const canRemove =
                  isAdmin ||
                  manageableSquadIds.has(squad.id) ||
                  (squad.id === defaultSquadId && canEditLink)

                return (
                  <div key={squad.id} className="groups-linked-squad">
                    <div className="groups-linked-squad-main">
                      <span className="tag tag-lime">
                        {squad.name}
                        {squad.id === defaultSquadId ? ' (principal)' : ''}
                      </span>
                      {canRemove ? (
                        <button
                          className="dot-btn groups-unlink-btn"
                          onClick={() => handleUnlink(squad.id)}
                          disabled={isPending}
                          title="Desvincular"
                        >
                          x
                        </button>
                      ) : null}
                    </div>
                    {renderInteractionControl(squad)}
                  </div>
                )
              })}
            </div>
            {availableSquads.length > 0 ? (
              <Select
                value={selectedSquadId}
                onValueChange={handleLink}
                disabled={isPending}
              >
                <SelectTrigger className="groups-squad-select">
                  <SelectValue placeholder={isPending ? 'Adicionando...' : 'Adicionar squad'} />
                </SelectTrigger>
                <SelectContent
                  className="groups-squad-select-menu"
                  align="end"
                  side="bottom"
                  sideOffset={8}
                >
                  {availableSquads.map((squad) => (
                    <SelectItem key={squad.id} value={squad.id}>
                      {squad.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ) : availableSquads.length > 0 ? (
          <Select
            value={selectedSquadId}
            onValueChange={handleLink}
            disabled={isPending}
          >
            <SelectTrigger className="groups-squad-select groups-squad-select--single">
              <SelectValue placeholder={isPending ? 'Vinculando...' : 'Selecionar squad'} />
            </SelectTrigger>
            <SelectContent
              className="groups-squad-select-menu"
              align="end"
              side="bottom"
              sideOffset={8}
            >
              {availableSquads.map((squad) => (
                <SelectItem key={squad.id} value={squad.id}>
                  {squad.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="tag tag-muted">Sem squads disponiveis</span>
        )}
      </div>
    </article>
  )
})

interface GroupListProps {
  groups: Group[]
  manageableSquads: GroupAccessSquad[]
  mondayResponsibleBoards: MondayResponsibleBoardOption[]
  isAdmin: boolean
  canManage: boolean
  supportAccountSlug: SupportAccountSlug
}

export function GroupList({
  groups,
  manageableSquads,
  mondayResponsibleBoards,
  isAdmin,
  canManage,
  supportAccountSlug,
}: GroupListProps) {
  const router = useRouter()
  const hasInitialAttention = groups.some(groupHasMondayRoutingIssue)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<GroupListFilter>(() =>
    isAdmin || canManage ? (hasInitialAttention ? 'attention' : 'all') : 'unlinked'
  )
  const [renderState, setRenderState] = useState(() => ({ key: '', extra: 0 }))
  const [isSyncingCatalog, startSyncCatalogTransition] = useTransition()
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  const lastManualMutationAtRef = useRef(0)
  const autoSyncStorageKey = `${AUTO_SYNC_STORAGE_KEY}:${supportAccountSlug}`
  const markManualMutation = useCallback(() => {
    lastManualMutationAtRef.current = Date.now()
  }, [])

  const syncCatalog = useCallback(async (showToast: boolean) => {
    const response = await fetch('/api/groups/sync-catalog', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ supportAccountSlug }),
    })

    const payload = await response.json().catch(() => null) as {
      error?: string
      insertedCount?: number
      updatedCount?: number
      skippedCount?: number
      totalFromZapi?: number
    } | null

    if (!response.ok) {
      throw new Error(payload?.error ?? 'Erro ao sincronizar grupos.')
    }

    const insertedCount = payload?.insertedCount ?? 0
    const updatedCount = payload?.updatedCount ?? 0
    const totalFromZapi = payload?.totalFromZapi ?? 0
    const importedCount = insertedCount + updatedCount

    if (typeof window !== 'undefined') {
      window.localStorage.setItem(autoSyncStorageKey, String(Date.now()))
    }

    if (showToast) {
      const message = importedCount > 0
        ? `${importedCount} grupos sincronizados da Z-API. Revise as pendencias de squad/Monday.`
        : `${totalFromZapi} grupos conferidos. Nada novo para importar.`

      import('sonner').then(({ toast }) => toast.success(message)).catch(() => {})
    }

    const recentlyChangedGroup = Date.now() - lastManualMutationAtRef.current < 30_000
    if (importedCount > 0 && !recentlyChangedGroup) {
      router.refresh()
    }
  }, [autoSyncStorageKey, router, supportAccountSlug])

  function handleSyncCatalog() {
    startSyncCatalogTransition(async () => {
      try {
        await syncCatalog(true)
      } catch (error) {
        import('sonner')
          .then(({ toast }) => toast.error(error instanceof Error ? error.message : 'Erro ao sincronizar grupos.'))
          .catch(() => {})
      }
    })
  }

  useEffect(() => {
    if (!canManage || typeof window === 'undefined') {
      return
    }

    const lastSyncAt = Number(window.localStorage.getItem(autoSyncStorageKey) ?? 0)
    if (Date.now() - lastSyncAt < AUTO_SYNC_TTL_MS) {
      return
    }

    let cancelled = false
    const browserWindow = window as Window & typeof globalThis

    const runSync = () => {
      if (cancelled) {
        return
      }

      startSyncCatalogTransition(async () => {
        try {
          await syncCatalog(false)
        } catch {
          // Keep the first paint fast; the manual button still surfaces errors.
        }
      })
    }

    if ('requestIdleCallback' in browserWindow) {
      const idleId = browserWindow.requestIdleCallback(runSync, {
        timeout: AUTO_SYNC_DELAY_MS,
      })

      return () => {
        cancelled = true
        browserWindow.cancelIdleCallback(idleId)
      }
    }

    const timeoutId = window.setTimeout(runSync, AUTO_SYNC_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timeoutId)
    }
  }, [autoSyncStorageKey, canManage, syncCatalog])

  const filtered = useMemo(() => {
    return filterVisibleGroups(groups, search, filter)
  }, [groups, filter, search])
  const renderKey = useMemo(
    () => [filter, search.trim().toLowerCase(), filtered.length].join('::'),
    [filter, filtered.length, search]
  )
  const baseRenderCount = Math.min(filtered.length, INITIAL_GROUP_RENDER_COUNT)
  const incrementalRenderCount = renderState.key === renderKey ? Math.max(0, renderState.extra) : 0
  const effectiveRenderCount = Math.min(
    filtered.length,
    baseRenderCount + incrementalRenderCount
  )
  const renderedGroups = useMemo(
    () => filtered.slice(0, effectiveRenderCount),
    [effectiveRenderCount, filtered]
  )

  const unlinkedCount = groups.filter((group) => group.linked_squads.length === 0).length
  const linkedCount = groups.filter((group) => group.linked_squads.length > 0).length
  const attentionCount = groups.filter(groupHasMondayRoutingIssue).length
  const attentionBreakdown = useMemo(() => {
    return groups.reduce(
      (counts, group) => {
        const issueKind = getGroupRoutingIssueKind(group)
        if (issueKind === 'missing_squad') {
          counts.missingSquad += 1
        } else if (issueKind === 'missing_monday') {
          counts.missingMonday += 1
        }

        return counts
      },
      { missingSquad: 0, missingMonday: 0 }
    )
  }, [groups])
  const readyCount = Math.max(0, groups.length - attentionCount)

  useEffect(() => {
    const node = loadMoreRef.current
    if (!node) {
      return
    }

    if (effectiveRenderCount >= filtered.length) {
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          return
        }

        setRenderState((current) => {
          const currentExtra = current.key === renderKey ? current.extra : 0
          const nextExtra = Math.min(
            Math.max(0, filtered.length - baseRenderCount),
            currentExtra + GROUP_RENDER_CHUNK_SIZE
          )

          if (current.key === renderKey && current.extra === nextExtra) {
            return current
          }

          return { key: renderKey, extra: nextExtra }
        })
      },
      {
        root: null,
        rootMargin: '360px 0px',
      }
    )

    observer.observe(node)
    return () => observer.disconnect()
  }, [baseRenderCount, effectiveRenderCount, filtered.length, renderKey])

  return (
    <div className="groups-panel-stack">
      {canManage && attentionCount > 0 ? (
        <div className="groups-alert-strip" role="status">
          <strong>{attentionCount} grupos em pendencia operacional</strong>
          <span>Squad + comunicador Monday deixam a cadencia pronta automaticamente.</span>
        </div>
      ) : null}
      {canManage ? (
        <div className="groups-summary-strip" aria-label="Resumo de grupos">
          <button
            type="button"
            className={`groups-summary-pill ${filter === 'attention' ? 'active' : ''}`}
            onClick={() => setFilter('attention')}
          >
            <span>{attentionCount}</span>
            <small>Pendencias</small>
          </button>
          <button
            type="button"
            className={`groups-summary-pill ${filter === 'unlinked' ? 'active' : ''}`}
            onClick={() => setFilter('unlinked')}
          >
            <span>{attentionBreakdown.missingSquad}</span>
            <small>Sem squad</small>
          </button>
          <button
            type="button"
            className="groups-summary-pill"
            onClick={() => setFilter('attention')}
          >
            <span>{attentionBreakdown.missingMonday}</span>
            <small>Sem Monday</small>
          </button>
          <button
            type="button"
            className={`groups-summary-pill ${filter === 'linked' ? 'active' : ''}`}
            onClick={() => setFilter('linked')}
          >
            <span>{readyCount}</span>
            <small>Prontos</small>
          </button>
        </div>
      ) : null}
      <div className="groups-toolbar">
        <div className="inp-wrap groups-search">
          <Search className="inp-icon groups-search-icon" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar grupo..."
            className="inp with-icon"
          />
        </div>
        {canManage ? (
          <button
            type="button"
            className="btn btn-ghost groups-sync-button"
            onClick={handleSyncCatalog}
            disabled={isSyncingCatalog}
          >
            {isSyncingCatalog ? 'Sincronizando...' : 'Sincronizar grupos'}
          </button>
        ) : null}
        <div className="tab-strip">
          <button
            className={`tab-btn ${filter === 'attention' ? 'active' : ''}`}
            onClick={() => setFilter('attention')}
          >
            Pendencias ({attentionCount})
          </button>
          <button
            className={`tab-btn ${filter === 'unlinked' ? 'active' : ''}`}
            onClick={() => setFilter('unlinked')}
          >
            Nao Vinculados ({unlinkedCount})
          </button>
          <button
            className={`tab-btn ${filter === 'linked' ? 'active' : ''}`}
            onClick={() => setFilter('linked')}
          >
            Vinculados ({linkedCount})
          </button>
          <button
            className={`tab-btn ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            Todos ({groups.length})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state groups-empty-state">
          <div className="empty-label">
            {search
              ? 'Nenhum grupo encontrado'
              : filter === 'attention'
                ? 'Nenhuma pendencia de squad/Monday'
                : filter === 'unlinked'
                ? 'Todos os grupos estao vinculados!'
                : 'Nenhum grupo vinculado ainda'}
          </div>
        </div>
      ) : (
        <div className="groups-list-wrap">
          <div className="groups-list-header" aria-hidden="true">
            <span>Grupo</span>
            <span>Squad / Monday</span>
          </div>
          <div className="groups-list">
            {renderedGroups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                manageableSquads={manageableSquads}
                mondayResponsibleBoards={mondayResponsibleBoards}
                isAdmin={isAdmin}
                canManage={canManage}
                onMutationStart={markManualMutation}
              />
            ))}
          </div>
          {effectiveRenderCount < filtered.length ? (
            <div ref={loadMoreRef} aria-hidden="true" className="groups-load-more-sentinel" />
          ) : null}
        </div>
      )}
    </div>
  )
}
