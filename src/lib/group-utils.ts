import { formatDirectContactPhone, normalizeDirectContactPhone } from '@/lib/inbox/private-contact'

export function isGroupPhone(phone: string | null | undefined): boolean {
  if (!phone) return false
  return phone.endsWith('-group') || phone.endsWith('@g.us')
}

export function normalizeGroupPhone(phone: string | null | undefined): string {
  if (!phone) return ''
  return phone.endsWith('@g.us') ? phone.replace(/@g\.us$/i, '-group') : phone
}

export function toZapiPhone(phone: string | null | undefined): string {
  if (!phone) return ''
  const trimmed = phone.trim()
  if (!trimmed) return ''
  if (trimmed.endsWith('@g.us')) return normalizeGroupPhone(trimmed)
  if (trimmed.endsWith('@s.whatsapp.net')) return trimmed.replace(/@s\.whatsapp\.net$/i, '')
  return trimmed
}

export function isOpaqueGroupIdentifier(
  value: string | null | undefined,
  phone?: string | null | undefined
): boolean {
  const trimmed = value?.trim()
  if (!trimmed) return true

  const normalizedPhone = normalizeGroupPhone(phone)
  const normalizedValue = normalizeGroupPhone(trimmed)

  if (normalizedPhone && normalizedValue === normalizedPhone) return true
  if (/^\d{8,}-group$/i.test(normalizedValue)) return true
  if (/^\d{8,}@g\.us$/i.test(trimmed)) return true
  if (/^\d{8,}$/.test(trimmed)) return true

  return false
}

export function getGroupDisplayName(
  name: string | null | undefined,
  phone: string | null | undefined
): string {
  const trimmedName = name?.trim()
  if (trimmedName && !isOpaqueGroupIdentifier(trimmedName, phone)) {
    return trimmedName
  }

  return 'Grupo'
}

export function getFallbackGroupDisplayName(
  phone: string | null | undefined,
  supportAccountLabel?: string | null
): string {
  const digits = normalizeGroupPhone(phone).replace(/\D/g, '')
  const suffix = digits.slice(-4)
  const label = supportAccountLabel?.trim()

  if (label && suffix) {
    return `Grupo ${label} ${suffix}`
  }

  if (suffix) {
    return `Grupo ${suffix}`
  }

  return label ? `Grupo ${label}` : 'Grupo'
}

export function isOpaqueDirectIdentifier(
  value: string | null | undefined,
  phone?: string | null | undefined
): boolean {
  const trimmed = value?.trim()
  if (!trimmed) return true

  const normalizedPhone = normalizeDirectContactPhone(phone)
  const normalizedValue = normalizeDirectContactPhone(trimmed)

  if (normalizedPhone && normalizedValue && normalizedPhone === normalizedValue) {
    return true
  }

  if (/^\d{8,}$/.test(trimmed)) {
    return true
  }

  if (/^\d{8,}@(c\.us|s\.whatsapp\.net)$/i.test(trimmed)) {
    return true
  }

  if (/^\+?\d[\d\s().-]{7,}$/.test(trimmed)) {
    return true
  }

  return false
}

export function getContactDisplayName(
  name: string | null | undefined,
  phone: string | null | undefined
): string {
  const trimmedName = name?.trim()

  if (isGroupPhone(phone)) {
    return getGroupDisplayName(trimmedName, phone)
  }

  if (trimmedName && !isOpaqueDirectIdentifier(trimmedName, phone)) {
    return trimmedName
  }

  return phone ? formatDirectContactPhone(phone) : 'Contato desconhecido'
}

export function getSafeAvatarUrl(avatarUrl: string | null | undefined): string | null {
  const trimmed = avatarUrl?.trim()
  if (!trimmed) return null

  const normalized = trimmed.toLowerCase()
  if (
    normalized === 'null' ||
    normalized === 'undefined' ||
    normalized === 'none' ||
    normalized === 'nan'
  ) {
    return null
  }

  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed
  }

  return null
}

function normalizeGroupSenderProfileName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

export function buildGroupSenderProfileKey(
  groupPhone: string | null | undefined,
  senderName: string | null | undefined
): string | null {
  const normalizedGroupPhone = normalizeGroupPhone(groupPhone).trim().toLowerCase()
  const normalizedSenderName = normalizeGroupSenderProfileName(senderName)

  if (!normalizedGroupPhone || !normalizedSenderName) {
    return null
  }

  return `group-sender:${normalizedGroupPhone}:${normalizedSenderName}`
}

type GroupLike = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
  avatar_url?: string | null
}

function scoreGroupRecord(group: GroupLike): number {
  const canonicalPhone = normalizeGroupPhone(group.phone)
  const displayName = group.name?.trim() ?? ''

  let score = 0
  if (group.phone === canonicalPhone) score += 1
  if (displayName) score += 2
  if (displayName && !isOpaqueGroupIdentifier(displayName, canonicalPhone)) score += 3
  if (group.default_squad_id) score += 2
  if (getSafeAvatarUrl(group.avatar_url)) score += 1

  return score
}

export function dedupeGroups<T extends GroupLike>(groups: T[]): T[] {
  const byPhone = new Map<string, T>()

  for (const group of groups) {
    if (!isGroupPhone(group.phone)) continue

    const key = normalizeGroupPhone(group.phone)
    const current = byPhone.get(key)

    if (!current || scoreGroupRecord(group) > scoreGroupRecord(current)) {
      byPhone.set(key, group)
    }
  }

  return Array.from(byPhone.values())
}
