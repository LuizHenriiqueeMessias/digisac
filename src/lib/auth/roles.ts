export const APP_ROLES = ['admin', 'leader', 'supervisor', 'agent'] as const

export type AppRole = (typeof APP_ROLES)[number]

const SUPERVISOR_EMAILS = new Set([
  'viniciusberteloni@gmail.com',
  'milenadepaulasantiago@gmail.com',
  'lucasepho@gmail.com',
  'lucas.202312005@unilasalle.edu.br',
  'elevateecomadm@gmail.com',
  'isabelleneri9@gmail.com',
  'daviaguiar@gmail.com',
])

function normalizeRoleToken(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .trim()
}

function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

export function normalizeAppRole(role: string | null | undefined): AppRole {
  const normalized = normalizeRoleToken(role)

  if (['admin', 'administrador', 'administrator', 'master', 'owner', 'dono'].includes(normalized)) {
    return 'admin'
  }

  if (['leader', 'lider', 'lead'].includes(normalized)) {
    return 'leader'
  }

  if (['supervisor', 'supervisora'].includes(normalized)) {
    return 'supervisor'
  }

  if (['agent', 'atendente', 'attendant', 'usuario', 'user'].includes(normalized)) {
    return 'agent'
  }

  return 'agent'
}

export function isAppRole(role: unknown): role is AppRole {
  return typeof role === 'string' && APP_ROLES.includes(role as AppRole)
}

export function resolveAppRole(
  role: string | null | undefined,
  email?: string | null
): AppRole {
  const normalizedRole = normalizeAppRole(role)

  if (normalizedRole === 'admin') {
    return 'admin'
  }

  if (normalizedRole === 'supervisor' || SUPERVISOR_EMAILS.has(normalizeEmail(email))) {
    return 'supervisor'
  }

  return normalizedRole
}

export function getRoleLabel(role: string | null | undefined, email?: string | null): string {
  const normalizedRoleToken = normalizeRoleToken(role)

  if (['master', 'owner', 'dono'].includes(normalizedRoleToken)) {
    return 'Master'
  }

  switch (resolveAppRole(role, email)) {
    case 'admin':
      return 'Administrador'
    case 'leader':
      return 'Lider'
    case 'supervisor':
      return 'Supervisor'
    default:
      return 'Atendente'
  }
}

export function canManageSquads(role: string | null | undefined): boolean {
  return normalizeAppRole(role) === 'admin'
}

export function canViewSquads(role: string | null | undefined): boolean {
  return ['admin', 'leader', 'supervisor', 'agent'].includes(normalizeAppRole(role))
}

export function canManageGroups(role: string | null | undefined): boolean {
  const normalized = normalizeAppRole(role)
  return normalized === 'admin' || normalized === 'leader' || normalized === 'supervisor'
}

export function canViewGroups(role: string | null | undefined): boolean {
  return ['admin', 'leader', 'supervisor', 'agent'].includes(normalizeAppRole(role))
}

export function canViewDashboard(role: string | null | undefined): boolean {
  return ['admin', 'leader', 'supervisor'].includes(normalizeAppRole(role))
}

export function canViewOperations(role: string | null | undefined): boolean {
  return ['admin', 'supervisor'].includes(normalizeAppRole(role))
}

export function canUseAgentInboxApi(role: string | null | undefined): boolean {
  const normalized = normalizeAppRole(role)
  return (
    normalized === 'admin' ||
    normalized === 'agent' ||
    normalized === 'supervisor' ||
    normalized === 'leader'
  )
}
