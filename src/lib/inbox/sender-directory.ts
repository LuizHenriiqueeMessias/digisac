export type SenderDirectoryProfile = {
  user_id: string | null
  full_name: string | null
}

export type SenderDirectoryMembership = {
  user_id: string | null
  squad_name: string | null
}

export type SenderDirectory = Map<string, string>

export function normalizeSenderDirectoryKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function normalizeDisplayPart(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function splitSenderParts(value: string | null | undefined): string[] {
  return normalizeDisplayPart(value)
    .split('/')
    .map((part) => normalizeDisplayPart(part))
    .filter(Boolean)
}

export function buildSenderDirectory(
  profiles: SenderDirectoryProfile[],
  memberships: SenderDirectoryMembership[]
): SenderDirectory {
  const squadsByUserId = new Map<string, Map<string, string>>()

  for (const membership of memberships) {
    const userId = normalizeDisplayPart(membership.user_id)
    const squadName = normalizeDisplayPart(membership.squad_name)
    const squadKey = normalizeSenderDirectoryKey(squadName)

    if (!userId || !squadName || !squadKey) {
      continue
    }

    const userSquads = squadsByUserId.get(userId) ?? new Map<string, string>()
    userSquads.set(squadKey, squadName)
    squadsByUserId.set(userId, userSquads)
  }

  const directory: SenderDirectory = new Map()

  for (const profile of profiles) {
    const userId = normalizeDisplayPart(profile.user_id)
    const fullName = normalizeDisplayPart(profile.full_name)
    const nameKey = normalizeSenderDirectoryKey(fullName)
    const squadNames = Array.from(squadsByUserId.get(userId)?.values() ?? [])

    if (!userId || !fullName || !nameKey || squadNames.length !== 1) {
      continue
    }

    directory.set(nameKey, `${fullName} / ${squadNames[0]}`)
  }

  return directory
}

export function resolveSenderFromDirectory(
  value: string | null | undefined,
  directory: SenderDirectory
): string | null {
  const senderName = normalizeDisplayPart(value)
  if (!senderName) {
    return null
  }

  const parts = splitSenderParts(senderName)
  if (parts.length >= 2) {
    return parts.join(' / ')
  }

  return directory.get(normalizeSenderDirectoryKey(senderName)) ?? null
}
