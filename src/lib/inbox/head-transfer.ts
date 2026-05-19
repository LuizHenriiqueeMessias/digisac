export interface HeadTransferTarget {
  squadName: string
  headName: string
  email: string
}

const HEAD_TRANSFER_TARGETS: HeadTransferTarget[] = [
  { squadName: 'Sphynx', headName: 'Vinicius', email: 'viniciusberteloni@gmail.com' },
  { squadName: 'Jaguar', headName: 'Machado', email: 'lucasepho@gmail.com' },
  { squadName: 'Jaguar', headName: 'Milena', email: 'milenadepaulasantiago@gmail.com' },
  { squadName: 'Black Panther', headName: 'Lucas Rosa', email: 'lucas.202312005@unilasalle.edu.br' },
  { squadName: 'Monkey', headName: 'Davi Aguiar', email: 'daviaguiar@gmail.com' },
  { squadName: 'Financeiro', headName: 'Maria Gabriela', email: 'elevateecomadm@gmail.com' },
  { squadName: 'Financeiro', headName: 'Isabelle Neri', email: 'isabelleneri9@gmail.com' },
]

const COORDINATOR_EMAILS = new Set<string>(['negryklyver@gmail.com'])

function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function dedupeTargetsBySquad(targets: HeadTransferTarget[]): HeadTransferTarget[] {
  return Array.from(
    new Map(
      targets.map((target) => [normalizeHeadTransferSquadName(target.squadName), target])
    ).values()
  )
}

export function normalizeHeadTransferSquadName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function getHeadTransferTargetsForEmail(
  email: string | null | undefined
): HeadTransferTarget[] {
  const normalizedEmail = normalizeEmail(email)

  if (!normalizedEmail) {
    return []
  }

  if (COORDINATOR_EMAILS.has(normalizedEmail)) {
    return dedupeTargetsBySquad([...HEAD_TRANSFER_TARGETS])
  }

  return dedupeTargetsBySquad(
    HEAD_TRANSFER_TARGETS.filter((target) => normalizeEmail(target.email) === normalizedEmail)
  )
}

export function getHeadTransferTargetForSquadName(
  squadName: string | null | undefined
): HeadTransferTarget | null {
  const normalizedSquadName = normalizeHeadTransferSquadName(squadName)

  if (!normalizedSquadName) {
    return null
  }

  return HEAD_TRANSFER_TARGETS.find(
    (target) => normalizeHeadTransferSquadName(target.squadName) === normalizedSquadName
  ) ?? null
}

export function getHeadTransferTargetForHeadName(
  headName: string | null | undefined
): HeadTransferTarget | null {
  const normalizedHeadName = normalizeHeadTransferSquadName(headName)

  if (!normalizedHeadName) {
    return null
  }

  return HEAD_TRANSFER_TARGETS.find(
    (target) => normalizeHeadTransferSquadName(target.headName) === normalizedHeadName
  ) ?? null
}

export function canUserTransferClients(email: string | null | undefined): boolean {
  return getHeadTransferTargetsForEmail(email).length > 0
}

export function canTransferClientToSquad(
  email: string | null | undefined,
  squadName: string | null | undefined
): boolean {
  const normalizedSquadName = normalizeHeadTransferSquadName(squadName)

  if (!normalizedSquadName) {
    return false
  }

  return getHeadTransferTargetsForEmail(email).some(
    (target) => normalizeHeadTransferSquadName(target.squadName) === normalizedSquadName
  )
}
