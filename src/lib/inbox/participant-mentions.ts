import { getMentionLookupKeys } from './message-format'

export interface MentionDisplayParticipant {
  phone?: string | null
  lid?: string | null
  name?: string | null
}

export function extendMentionDisplayMap(
  seedMap: Record<string, string>,
  participants: MentionDisplayParticipant[]
): Record<string, string> {
  const nextMap = { ...seedMap }

  for (const participant of participants) {
    const displayName = participant.name?.trim()
    if (!displayName) continue

    const identifiers = new Set<string>([
      ...getMentionLookupKeys(participant.phone),
      ...getMentionLookupKeys(participant.lid),
    ])

    for (const identifier of identifiers) {
      nextMap[identifier] = displayName
    }
  }

  return nextMap
}
