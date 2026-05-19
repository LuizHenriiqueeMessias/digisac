export interface PrivateContactParticipant {
  phone: string
  name: string
  aliases?: string[]
}

function buildBrazilMobilePhoneAlternate(phone: string): string | null {
  if (!phone.startsWith('55')) {
    return null
  }

  const nationalNumber = phone.slice(2)
  if (nationalNumber.length !== 10 && nationalNumber.length !== 11) {
    return null
  }

  const areaCode = nationalNumber.slice(0, 2)
  const subscriber = nationalNumber.slice(2)

  if (subscriber.length === 9 && subscriber.startsWith('9')) {
    return `55${areaCode}${subscriber.slice(1)}`
  }

  if (subscriber.length === 8) {
    return `55${areaCode}9${subscriber}`
  }

  return null
}

function buildDirectContactDigitsVariants(phone: string): string[] {
  const normalized = normalizeDirectContactPhone(phone)

  if (!normalized) {
    return []
  }

  const variants = new Set([normalized])
  const brazilAlternate = buildBrazilMobilePhoneAlternate(normalized)

  if (brazilAlternate) {
    variants.add(brazilAlternate)
  }

  return Array.from(variants)
}

function normalizeSearchValue(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeDirectContactPhone(value: string | null | undefined): string | null {
  const trimmed = value?.trim()

  if (!trimmed || trimmed.endsWith('-group') || /@g\.us$/i.test(trimmed) || /@lid$/i.test(trimmed)) {
    return null
  }

  const digits = trimmed
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/\D/g, '')

  return digits.length >= 10 ? digits : null
}

export function buildDirectContactPhoneVariants(phone: string): string[] {
  return Array.from(
    new Set(
      buildDirectContactDigitsVariants(phone).flatMap((variant) => [
        variant,
        `+${variant}`,
        `${variant}@c.us`,
        `${variant}@s.whatsapp.net`,
      ])
    )
  )
}

export function areEquivalentDirectContactPhones(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const leftVariants = buildDirectContactDigitsVariants(left ?? '')
  const rightVariants = new Set(buildDirectContactDigitsVariants(right ?? ''))

  if (leftVariants.length === 0 || rightVariants.size === 0) {
    return false
  }

  return leftVariants.some((variant) => rightVariants.has(variant))
}

export function formatDirectContactPhone(value: string | null | undefined): string {
  const normalized = normalizeDirectContactPhone(value)

  if (!normalized) {
    return value?.trim() || 'Nao informado'
  }

  if (normalized.length === 13) {
    return `+${normalized.slice(0, 2)} ${normalized.slice(2, 4)} ${normalized.slice(4, 9)}-${normalized.slice(9)}`
  }

  if (normalized.length === 12) {
    return `+${normalized.slice(0, 2)} ${normalized.slice(2, 4)} ${normalized.slice(4, 8)}-${normalized.slice(8)}`
  }

  if (normalized.length === 11) {
    return `(${normalized.slice(0, 2)}) ${normalized.slice(2, 7)}-${normalized.slice(7)}`
  }

  if (normalized.length === 10) {
    return `(${normalized.slice(0, 2)}) ${normalized.slice(2, 6)}-${normalized.slice(6)}`
  }

  return normalized
}

export function getPrivateContactDisplayName(
  name: string | null | undefined,
  phone: string
): string {
  const trimmedName = name?.trim()
  return trimmedName || formatDirectContactPhone(phone)
}

export function participantMatchesPrivateSearch(
  participant: PrivateContactParticipant,
  query: string
): boolean {
  const normalizedQuery = normalizeSearchValue(query)

  if (!normalizedQuery) {
    return true
  }

  const haystacks = [
    participant.name,
    participant.phone,
    ...(participant.aliases ?? []),
  ]

  return haystacks.some((value) => normalizeSearchValue(value).includes(normalizedQuery))
}
