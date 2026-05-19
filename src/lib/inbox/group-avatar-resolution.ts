import { buildGroupSenderProfileKey } from '@/lib/group-utils'

export interface GroupAvatarParticipant {
  name: string
  aliases: string[]
  avatarUrl: string | null
}

export interface GroupAvatarSenderProfile {
  name: string
  avatarUrl: string | null
  aliases: string[]
}

export interface SavedGroupSenderContact {
  phone: string
  name: string | null
  avatar_url: string | null
}

export function normalizeAvatarNameKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function getAvatarNameMatchScore(left: string, right: string): number {
  const normalizedLeft = normalizeAvatarNameKey(left)
  const normalizedRight = normalizeAvatarNameKey(right)

  if (!normalizedLeft || !normalizedRight) return 0
  if (normalizedLeft === normalizedRight) return 100
  if (
    normalizedLeft.startsWith(normalizedRight) ||
    normalizedRight.startsWith(normalizedLeft) ||
    normalizedLeft.includes(normalizedRight) ||
    normalizedRight.includes(normalizedLeft)
  ) {
    return 80
  }

  const leftTokens = normalizedLeft.split(' ').filter((token) => token.length > 1)
  const rightTokens = normalizedRight.split(' ').filter((token) => token.length > 1)
  const rightTokenSet = new Set(rightTokens)
  const overlap = leftTokens.filter((token) => rightTokenSet.has(token)).length

  if (overlap === 0) return 0

  return 40 + overlap * 10 - Math.abs(leftTokens.length - rightTokens.length)
}

export function attachObservedSenderAliases<T extends { aliases: string[] }>(
  participants: T[],
  observedSenderNames: string[]
): T[] {
  const extraAliasesByIndex = new Map<number, Set<string>>()

  for (const senderName of observedSenderNames) {
    const normalizedSender = normalizeAvatarNameKey(senderName)
    if (!normalizedSender) continue

    let bestIndex = -1
    let bestScore = 0
    let secondBestScore = 0
    let alreadyCovered = false

    for (const [index, participant] of participants.entries()) {
      if (participant.aliases.some((alias) => normalizeAvatarNameKey(alias) === normalizedSender)) {
        alreadyCovered = true
        break
      }

      const candidateScore = participant.aliases.reduce((score, alias) => (
        Math.max(score, getAvatarNameMatchScore(senderName, alias))
      ), 0)

      if (candidateScore > bestScore) {
        secondBestScore = bestScore
        bestScore = candidateScore
        bestIndex = index
        continue
      }

      if (candidateScore > secondBestScore) {
        secondBestScore = candidateScore
      }
    }

    if (alreadyCovered || bestIndex === -1 || bestScore < 45) {
      continue
    }

    const isStrongButAmbiguous = bestScore >= 80 && secondBestScore >= bestScore
    const isLooseAndTooClose = bestScore < 80 && secondBestScore >= bestScore - 10

    if (isStrongButAmbiguous || isLooseAndTooClose) {
      continue
    }

    const aliases = extraAliasesByIndex.get(bestIndex) ?? new Set<string>()
    aliases.add(senderName)
    extraAliasesByIndex.set(bestIndex, aliases)
  }

  return participants.map((participant, index) => {
    const extraAliases = extraAliasesByIndex.get(index)
    if (!extraAliases || extraAliases.size === 0) {
      return participant
    }

    return {
      ...participant,
      aliases: Array.from(new Set([...participant.aliases, ...extraAliases])),
    }
  })
}

export function buildAvatarCoverageKeys(
  participants: Array<{ avatarUrl?: string | null; aliases: string[] }>
): Set<string> {
  return new Set(
    participants.flatMap((participant) =>
      participant.avatarUrl
        ? participant.aliases.map((alias) => normalizeAvatarNameKey(alias)).filter(Boolean)
        : []
    )
  )
}

export function buildSyntheticSenderProfiles(
  groupPhone: string,
  observedSenderNames: string[],
  syntheticContactsByKey: Map<string, SavedGroupSenderContact>
): GroupAvatarSenderProfile[] {
  const seen = new Set<string>()
  const senderProfiles: GroupAvatarSenderProfile[] = []

  for (const senderName of observedSenderNames) {
    const normalizedSender = normalizeAvatarNameKey(senderName)
    if (!normalizedSender || seen.has(normalizedSender)) {
      continue
    }

    const syntheticKey = buildGroupSenderProfileKey(groupPhone, senderName)
    const syntheticContact = syntheticKey ? syntheticContactsByKey.get(syntheticKey) ?? null : null
    const avatarUrl = syntheticContact?.avatar_url?.trim() ?? null

    if (!avatarUrl) {
      continue
    }

    senderProfiles.push({
      name: senderName,
      avatarUrl,
      aliases: [senderName],
    })
    seen.add(normalizedSender)
  }

  return senderProfiles
}

export function buildSyntheticSenderCoverage(
  groupPhone: string,
  observedSenderNames: string[],
  syntheticContactsByKey: Map<string, SavedGroupSenderContact>
): Set<string> {
  return new Set(
    observedSenderNames
      .filter((senderName) => {
        const syntheticKey = buildGroupSenderProfileKey(groupPhone, senderName)
        return Boolean(syntheticKey && syntheticContactsByKey.has(syntheticKey))
      })
      .map((senderName) => normalizeAvatarNameKey(senderName))
      .filter(Boolean)
  )
}

export function mergeSenderProfiles(
  ...profileLists: GroupAvatarSenderProfile[][]
): GroupAvatarSenderProfile[] {
  const merged = new Map<string, GroupAvatarSenderProfile>()

  for (const profile of profileLists.flat()) {
    const normalizedName = normalizeAvatarNameKey(profile.name)
    if (!normalizedName || merged.has(normalizedName)) {
      continue
    }

    merged.set(normalizedName, profile)
  }

  return Array.from(merged.values())
}
