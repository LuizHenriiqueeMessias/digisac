import Link from 'next/link'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  GroupList,
  type GroupMondayInteractionLink,
  type MondayResponsibleBoardOption,
} from '@/components/groups/group-list'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { canManageGroups, canViewGroups, resolveAppRole } from '@/lib/auth/roles'
import { fetchAllGroupContacts } from '@/lib/groups/group-catalog'
import { ensureRecentGroupCatalogSync } from '@/lib/groups/zapi-group-sync'
import {
  canViewGroupInCatalog,
  extractMembershipSquads,
  resolveManageableSquads,
  type GroupAccessMembershipRow,
  type GroupAccessSquad,
} from '@/lib/groups/group-access'
import {
  getGroupLinkedSquadIds,
  mergePrimaryAndLinkedSquads,
} from '@/lib/groups/group-links'
import { dedupeGroups, getGroupDisplayName, normalizeGroupPhone } from '@/lib/group-utils'
import { buildFallbackMondayResponsibleBoards } from '@/lib/monday-interaction-responsible-boards'
import {
  SUPPORT_ACCOUNT_COOKIE_KEY,
  SUPPORT_ACCOUNT_OPTIONS,
  getSupportAccountById,
  getSupportAccountBySlug,
  isAllowedForSelectedSupportAccount,
  isSharedSupportGroupName,
} from '@/lib/support-accounts'

export const dynamic = 'force-dynamic'

type GroupCatalogRow = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
  avatar_url: string | null
  support_account_id: string | null
}

type MondayInteractionGroupLinkRow = {
  contact_id: string | null
  squad_id: string | null
  responsible_board_id: string | null
  monday_interaction_responsible_boards:
    | MondayResponsibleBoardOption
    | MondayResponsibleBoardOption[]
    | null
}

type MondayInteractionAuditLinkRow = {
  entity_id: string | null
  squad_id: string | null
  metadata: unknown
  created_at: string
}

type GroupsPageProps = {
  searchParams: Promise<{
    account?: string
  }>
}

function isMissingMondayInteractionTableError(error: { message?: string } | null) {
  return /monday_interaction_(?:responsible_boards|group_links)|schema cache|does not exist/i.test(
    error?.message ?? ''
  )
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
}

export default async function GroupsPage({ searchParams }: GroupsPageProps) {
  const params = await searchParams
  const cookieStore = await cookies()
  const selectedSupportAccount = params.account
    ? getSupportAccountBySlug(params.account)
    : getSupportAccountById(cookieStore.get(SUPPORT_ACCOUNT_COOKIE_KEY)?.value)
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const admin = createAdminClient()
  const [profileResponse, membershipResponse, squadsResponse] = await Promise.all([
    supabase
      .from('profiles')
      .select('role')
      .eq('user_id', user.id)
      .single(),
    supabase
      .from('squad_members')
      .select('squad_id, squads!squad_members_squad_id_fkey(id, name)')
      .eq('user_id', user.id),
    supabase
      .from('squads')
      .select('id, name')
      .order('name'),
  ])

  const role = resolveAppRole(profileResponse.data?.role, user.email)
  if (!canViewGroups(role)) {
    redirect('/unauthorized')
  }

  const isAdmin = role === 'admin'
  const canManage = canManageGroups(role)
  const membershipSquads = extractMembershipSquads(
    (membershipResponse.data ?? []) as GroupAccessMembershipRow[]
  )
  const allSquads = (squadsResponse.data ?? []) as GroupAccessSquad[]
  const managedSquads = role === 'supervisor'
    ? allSquads
    : resolveManageableSquads(user.email, membershipSquads, allSquads, isAdmin)

  try {
    const accountsToRefresh = Array.from(
      new Map(
        [
          selectedSupportAccount,
          ...SUPPORT_ACCOUNT_OPTIONS,
        ].map((account) => [account.id, account])
      ).values()
    )

    await Promise.all(
      accountsToRefresh.map((account) =>
        ensureRecentGroupCatalogSync(
          admin as unknown as Parameters<typeof ensureRecentGroupCatalogSync>[0],
          undefined,
          {
            supportAccountId: account.id,
            supportAccountSlug: account.slug,
          }
        )
      )
    )
  } catch (error) {
    console.warn('[groups-page] failed to refresh group catalog before render', {
      supportAccountSlug: selectedSupportAccount.slug,
      error,
    })
  }

  const groupsResponse = await fetchAllGroupContacts(
    admin as unknown as Parameters<typeof fetchAllGroupContacts>[0],
    undefined
  ) as GroupCatalogRow[]

  const groups = groupsResponse.filter((group) =>
    isAllowedForSelectedSupportAccount(
      group.support_account_id,
      group.name,
      selectedSupportAccount.id
    )
  )
  const groupsById = new Map(groups.map((group) => [group.id, group]))
  const fallbackMondayResponsibleBoards = buildFallbackMondayResponsibleBoards(allSquads)
  const mondayResponsibleBoards = canManage
    ? await admin
        .from('monday_interaction_responsible_boards')
        .select('id, squad_id, responsible_name, monday_board_id, enabled')
        .eq('enabled', true)
        .order('responsible_name')
        .then((response) => {
          if (response.error) {
            console.warn('[groups-page] failed to load monday responsible boards', {
              error: response.error,
            })
            if (isMissingMondayInteractionTableError(response.error)) {
              return fallbackMondayResponsibleBoards
            }

            return [] as MondayResponsibleBoardOption[]
          }

          const tableBoards = (response.data ?? []) as MondayResponsibleBoardOption[]
          return tableBoards.length > 0 ? tableBoards : fallbackMondayResponsibleBoards
        })
    : []

  const [groupConversationRows, groupLinkRows, groupInteractionRows, auditInteractionRows] = groups.length === 0
    ? [[], [], [], []]
    : await Promise.all([
        admin
          .from('conversations')
          .select('contact_id, squad_id, squads(id, name)')
          .eq('status', 'open')
          .in('contact_id', groups.map((group) => group.id))
          .limit(5000)
          .then((response) => response.data ?? []),
        admin
          .from('group_squad_links')
          .select('contact_id, squad_id, squads(id, name)')
          .in('contact_id', groups.map((group) => group.id))
          .limit(5000)
          .then((response) => response.data ?? []),
        admin
          .from('monday_interaction_group_links')
          .select(`
            contact_id,
            squad_id,
            responsible_board_id,
            monday_interaction_responsible_boards(
              id,
              squad_id,
              responsible_name,
              monday_board_id,
              enabled
            )
          `)
          .in('contact_id', groups.map((group) => group.id))
          .eq('enabled', true)
          .eq('monday_interaction_responsible_boards.enabled', true)
          .limit(5000)
          .then((response) => {
            if (response.error) {
              console.warn('[groups-page] failed to load monday interaction group links', {
                error: response.error,
              })
              return [] as MondayInteractionGroupLinkRow[]
            }

            return (response.data ?? []) as MondayInteractionGroupLinkRow[]
          }),
        admin
          .from('audit_events')
          .select('entity_id, squad_id, metadata, created_at')
          .eq('action', 'group.monday_interaction.updated')
          .eq('entity_type', 'group')
          .eq('status', 'success')
          .order('created_at', { ascending: true })
          .limit(10000)
          .then((response) => {
            if (response.error) {
              console.warn('[groups-page] failed to load monday interaction audit links', {
                error: response.error,
              })
              return [] as MondayInteractionAuditLinkRow[]
            }

            return (response.data ?? []) as MondayInteractionAuditLinkRow[]
          }),
      ])

  const linkedSquadsByPhone = new Map<string, GroupAccessSquad[]>()
  const interactionLinksByPhone = new Map<string, GroupMondayInteractionLink[]>()

  const addLinkedSquadByContactId = (
    contactId: string | null,
    squad: GroupAccessSquad | null
  ) => {
    if (!contactId || !squad) {
      return
    }

    const group = groupsById.get(contactId)
    if (!group) {
      return
    }

    const phoneKey = normalizeGroupPhone(group.phone)
    const current = linkedSquadsByPhone.get(phoneKey) ?? []

    if (!current.some((linkedSquad) => linkedSquad.id === squad.id)) {
      linkedSquadsByPhone.set(phoneKey, [...current, squad])
    }
  }

  const setInteractionLinkByContactId = (
    contactId: string | null,
    link: GroupMondayInteractionLink | null
  ) => {
    if (!contactId || !link?.squad_id) {
      return
    }

    const group = groupsById.get(contactId)
    if (!group) {
      return
    }

    const phoneKey = normalizeGroupPhone(group.phone)
    const current = interactionLinksByPhone.get(phoneKey) ?? []
    const existingIndex = current.findIndex((currentLink) => currentLink.squad_id === link.squad_id)

    if (existingIndex === -1) {
      interactionLinksByPhone.set(phoneKey, [...current, link])
      return
    }

    const nextLinks = [...current]
    nextLinks[existingIndex] = link
    interactionLinksByPhone.set(phoneKey, nextLinks)
  }

  const removeInteractionLinkByContactId = (
    contactId: string | null,
    squadId: string | null
  ) => {
    if (!contactId || !squadId) {
      return
    }

    const group = groupsById.get(contactId)
    if (!group) {
      return
    }

    const phoneKey = normalizeGroupPhone(group.phone)
    const current = interactionLinksByPhone.get(phoneKey) ?? []
    const nextLinks = current.filter((link) => link.squad_id !== squadId)

    if (nextLinks.length === 0) {
      interactionLinksByPhone.delete(phoneKey)
      return
    }

    interactionLinksByPhone.set(phoneKey, nextLinks)
  }

  const addInteractionLinkByContactId = (row: MondayInteractionGroupLinkRow) => {
    if (!row.contact_id || !row.squad_id || !row.responsible_board_id) {
      return
    }

    const responsibleBoard = Array.isArray(row.monday_interaction_responsible_boards)
      ? row.monday_interaction_responsible_boards[0] ?? null
      : row.monday_interaction_responsible_boards ?? null

    if (!responsibleBoard) {
      return
    }

    setInteractionLinkByContactId(row.contact_id, {
      squad_id: row.squad_id,
      responsible_board_id: row.responsible_board_id,
      responsible_name: responsibleBoard.responsible_name,
      monday_board_id: responsibleBoard.monday_board_id,
    })
  }

  const applyAuditInteractionLink = (row: MondayInteractionAuditLinkRow) => {
    const metadata = asRecord(row.metadata)
    const squadId = row.squad_id ?? readString(metadata.squadId)
    const contactIds = readStringArray(metadata.relatedContactIds)
    const relatedContactIds = contactIds.length > 0
      ? contactIds
      : [readString(metadata.contactId) ?? row.entity_id].filter((value): value is string => Boolean(value))
    const responsibleBoardId = readString(metadata.responsibleBoardId)
    const responsibleName = readString(metadata.responsibleName)
    const mondayBoardId = readString(metadata.mondayBoardId)

    if (!squadId) {
      return
    }

    if (!responsibleBoardId || !responsibleName || !mondayBoardId) {
      for (const contactId of relatedContactIds) {
        removeInteractionLinkByContactId(contactId, squadId)
      }
      return
    }

    for (const contactId of relatedContactIds) {
      setInteractionLinkByContactId(contactId, {
        squad_id: squadId,
        responsible_board_id: responsibleBoardId,
        responsible_name: responsibleName,
        monday_board_id: mondayBoardId,
      })
    }
  }

  for (const row of groupConversationRows as Array<{
    contact_id: string | null
    squad_id: string | null
    squads: GroupAccessSquad | GroupAccessSquad[] | null
  }>) {
    const relatedSquad = Array.isArray(row.squads) ? row.squads[0] ?? null : row.squads ?? null
    if (!relatedSquad) {
      continue
    }

    addLinkedSquadByContactId(row.contact_id, relatedSquad)
  }

  for (const row of groupLinkRows as Array<{
    contact_id: string | null
    squad_id: string | null
    squads: GroupAccessSquad | GroupAccessSquad[] | null
  }>) {
    const relatedSquad = Array.isArray(row.squads) ? row.squads[0] ?? null : row.squads ?? null
    addLinkedSquadByContactId(row.contact_id, relatedSquad)
  }

  for (const row of groupInteractionRows as MondayInteractionGroupLinkRow[]) {
    addInteractionLinkByContactId(row)
  }

  for (const row of auditInteractionRows as MondayInteractionAuditLinkRow[]) {
    applyAuditInteractionLink(row)
  }

  const visibleGroupSquadIds = new Set(managedSquads.map((squad) => squad.id))
  const scopedGroups = isAdmin
    ? groups
    : groups.filter((group) => {
        if (isSharedSupportGroupName(group.name)) {
          return true
        }

        const linkedSquadIds = getGroupLinkedSquadIds(
          group.default_squad_id,
          linkedSquadsByPhone.get(normalizeGroupPhone(group.phone)) ?? []
        )

        return canViewGroupInCatalog(linkedSquadIds, visibleGroupSquadIds, isAdmin, canManage)
      })

  const normalizedGroups = dedupeGroups(scopedGroups)
    .map((group) => ({
      ...group,
      phone: normalizeGroupPhone(group.phone),
      name: getGroupDisplayName(group.name, group.phone),
      is_shared_support_group: isSharedSupportGroupName(group.name),
      linked_squads: mergePrimaryAndLinkedSquads(
        group.default_squad_id,
        linkedSquadsByPhone.get(normalizeGroupPhone(group.phone)) ?? [],
        allSquads
      ),
      monday_interaction_links:
        interactionLinksByPhone.get(normalizeGroupPhone(group.phone)) ?? [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

  return (
    <div className="page-enter">
      <div className="pg-header pg-header--with-actions">
        <div>
          <div className="pg-eyebrow">configuracao - grupos</div>
          <h1 className="pg-title">GRUPOS</h1>
          <div className="pg-sub">
            Conta ativa: {selectedSupportAccount.label}. Vincule os grupos aos squads certos.
          </div>
        </div>
        <div
          className="support-account-switch support-account-switch--page"
          role="group"
          aria-label="Conta de atendimento"
        >
          {SUPPORT_ACCOUNT_OPTIONS.map((account) => (
            <Link
              key={account.id}
              href={`/groups?account=${account.slug}`}
              className={`support-account-switch__option ${account.id === selectedSupportAccount.id ? 'is-active' : ''}`}
              aria-current={account.id === selectedSupportAccount.id ? 'page' : undefined}
            >
              <span>{account.label}</span>
              <small>{account.description}</small>
            </Link>
          ))}
        </div>
      </div>
      <div className="pg-body">
        <GroupList
          groups={normalizedGroups}
          manageableSquads={managedSquads}
          mondayResponsibleBoards={mondayResponsibleBoards}
          isAdmin={isAdmin}
          canManage={canManage}
          supportAccountSlug={selectedSupportAccount.slug}
        />
      </div>
    </div>
  )
}
