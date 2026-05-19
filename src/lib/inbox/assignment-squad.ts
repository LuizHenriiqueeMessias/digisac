import type { AppRole } from '@/lib/auth/roles'

type ResolveAssigneeSquadOptions = {
  role: AppRole
  userSquadIds: string[]
  conversationSquadId: string
  requestedSquadFilter?: string | null
}

function normalizeRequestedSquad(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed && trimmed !== 'ALL' ? trimmed : null
}

export function resolveAssigneeSquadId({
  role,
  userSquadIds,
  conversationSquadId,
  requestedSquadFilter,
}: ResolveAssigneeSquadOptions): string {
  const requestedSquadId = normalizeRequestedSquad(requestedSquadFilter)
  const canUseRequestedSquad =
    requestedSquadId &&
    (role === 'admin' || role === 'supervisor' || userSquadIds.includes(requestedSquadId))

  if (canUseRequestedSquad) {
    return requestedSquadId
  }

  if (userSquadIds.includes(conversationSquadId)) {
    return conversationSquadId
  }

  if (role !== 'admin' && userSquadIds.length === 1) {
    return userSquadIds[0]
  }

  if (role === 'admin' || role === 'supervisor') {
    return conversationSquadId
  }

  return userSquadIds[0] ?? conversationSquadId
}
