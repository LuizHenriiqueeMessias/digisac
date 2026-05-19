import type { ZApiMessagePayload } from '../types/zapi.js'

type ContactLike = {
  vCard?: string
  phones?: string[]
  displayName?: string
}

export function extractContactBody(payload: ZApiMessagePayload): string {
  const list: ContactLike[] = []
  if (payload.contact) list.push(payload.contact)
  if (Array.isArray(payload.contacts)) list.push(...payload.contacts)
  if (list.length === 0) return ''

  const entries = list
    .map((c) => {
      const name = c.displayName?.trim() || extractVCardName(c.vCard) || 'Sem nome'
      const phones = (c.phones?.length ? c.phones : extractVCardPhones(c.vCard))
        .map((p) => p.trim())
        .filter(Boolean)
      return { name, phones }
    })
    .filter((c) => c.name || c.phones.length > 0)

  if (entries.length === 0) return ''

  if (entries.length === 1) {
    const { name, phones } = entries[0]
    const phoneLines = phones.map((p) => `📞 ${p}`).join('\n')
    return phoneLines ? `📇 Contato: ${name}\n${phoneLines}` : `📇 Contato: ${name}`
  }

  const lines = entries.map(({ name, phones }) => {
    const phoneStr = phones.length ? ` — ${phones.join(', ')}` : ''
    return `• ${name}${phoneStr}`
  })
  return `📇 Contatos compartilhados (${entries.length}):\n${lines.join('\n')}`
}

export function extractVCardName(vCard: string | undefined): string {
  if (!vCard) return ''
  const fn = vCard.match(/^FN:(.+)$/m)
  return fn?.[1]?.trim() ?? ''
}

export function extractVCardPhones(vCard: string | undefined): string[] {
  if (!vCard) return []
  const matches = vCard.matchAll(/TEL[^:]*:(\+?[\d\s().-]+)/g)
  return Array.from(matches).map((m) => m[1].trim()).filter(Boolean)
}
