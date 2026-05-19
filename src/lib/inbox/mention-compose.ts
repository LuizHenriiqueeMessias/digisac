export interface MentionableParticipant {
  phone: string
  lid?: string | null
  name: string
  aliases?: string[]
}

export interface MentionSelection {
  id: string
  label: string
}

const MENTION_ALL_PATTERN = /@todos\b/gi

function normalizeMentionTransportPhone(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/\D/g, '')
}

function normalizeMentionSearchValue(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .trim()
}

export function getMentionTriggerAtCursor(
  value: string,
  cursor: number
): { triggerIndex: number; query: string } | null {
  const textBeforeCursor = value.slice(0, cursor)
  const atIndex = textBeforeCursor.lastIndexOf('@')

  if (atIndex === -1) {
    return null
  }

  if (atIndex > 0 && !/\s/.test(textBeforeCursor[atIndex - 1] ?? '')) {
    return null
  }

  const mentionFragment = textBeforeCursor.slice(atIndex + 1)
  if (/\s/.test(mentionFragment)) {
    return null
  }

  return {
    triggerIndex: atIndex,
    query: normalizeMentionSearchValue(mentionFragment),
  }
}

export function getParticipantMentionIdentifier(participant: MentionableParticipant): string {
  return normalizeMentionTransportPhone(participant.phone)
}

export function participantMatchesMentionQuery(
  participant: MentionableParticipant,
  query: string
): boolean {
  const normalizedQuery = normalizeMentionSearchValue(query)
  if (!normalizedQuery) {
    return true
  }

  const candidates = [participant.name, ...(participant.aliases ?? [])]
  return candidates.some((candidate) =>
    normalizeMentionSearchValue(candidate).includes(normalizedQuery)
  )
}

export function upsertMentionSelection(
  selections: MentionSelection[],
  participant: MentionableParticipant
): MentionSelection[] {
  const nextSelection = {
    id: getParticipantMentionIdentifier(participant),
    label: `@${participant.name}`,
  }

  const withoutExisting = selections.filter((selection) => selection.id !== nextSelection.id)
  return [...withoutExisting, nextSelection]
}

export function replaceMentionLabelsWithIdentifiers(
  text: string,
  selections: MentionSelection[],
  participants: MentionableParticipant[] = []
): string {
  void participants
  let nextText = text
  const orderedSelections = [...selections].sort((left, right) => right.label.length - left.label.length)

  for (const selection of orderedSelections) {
    nextText = nextText.replaceAll(selection.label, `@${selection.id}`)
  }

  return nextText
}

export function normalizeMentionAllTransportText(text: string): string {
  return text
    .replace(MENTION_ALL_PATTERN, 'Todos')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export function collectMentionIdentifiersForText(
  text: string,
  participants: MentionableParticipant[],
  selections: MentionSelection[]
): string[] {
  const mentionedIds = new Set<string>()

  if (/@todos\b/i.test(text)) {
    for (const participant of participants) {
      const identifier = getParticipantMentionIdentifier(participant)
      if (identifier) {
        mentionedIds.add(identifier)
      }
    }
  }

  for (const selection of selections) {
    if (selection.id && text.includes(selection.label)) {
      mentionedIds.add(selection.id)
    }
  }

  return Array.from(mentionedIds)
}
