import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeAppRole, type AppRole } from '@/lib/auth/roles'

type ProfileAuditRow = {
  user_id: string
  full_name: string | null
  role: string | null
  squad_members?: Array<{
    role: string | null
    squad?: { name?: string | null } | Array<{ name?: string | null }> | null
  }> | null
}

type AuthAuditUser = {
  id: string
  email?: string | null
  email_confirmed_at?: string | null
}

export type AccessAuditSample = {
  userId: string
  email: string | null
  name: string
  role: AppRole
  issue: string
}

export type AccessAuditSnapshot = {
  generatedAt: string
  authUsers: number
  profiles: number
  confirmedUsers: number
  missingProfiles: number
  profilesWithoutAuth: number
  unconfirmedUsers: number
  operationalWithoutSquad: number
  invalidRoleProfiles: number
  samples: AccessAuditSample[]
}

const KNOWN_ROLE_TOKENS = new Set([
  'admin',
  'administrador',
  'administrator',
  'leader',
  'lider',
  'lead',
  'supervisor',
  'supervisora',
  'agent',
  'atendente',
  'attendant',
  'usuario',
  'user',
])

function normalizeRoleToken(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .trim()
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function getDisplayName(profile: ProfileAuditRow | undefined, fallbackEmail?: string | null): string {
  return profile?.full_name?.trim() || fallbackEmail?.trim() || 'Usuario sem nome'
}

function hasSquad(profile: ProfileAuditRow): boolean {
  return (profile.squad_members ?? []).some((member) => Boolean(firstRelation(member.squad)?.name))
}

async function listAllAuthUsers(supabase: SupabaseClient): Promise<AuthAuditUser[]> {
  const users: AuthAuditUser[] = []
  let page = 1
  const perPage = 1000

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage })
    if (error) {
      throw error
    }

    const pageUsers = (data.users ?? []) as AuthAuditUser[]
    users.push(...pageUsers)

    if (pageUsers.length < perPage) {
      break
    }

    page += 1
  }

  return users
}

async function listProfiles(supabase: SupabaseClient): Promise<ProfileAuditRow[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('user_id, full_name, role, squad_members(role, squad:squads(name))')

  if (error) {
    throw error
  }

  return (data ?? []) as unknown as ProfileAuditRow[]
}

export async function getAccessAuditSnapshot(
  supabase: SupabaseClient,
  options: { sampleLimit?: number } = {}
): Promise<AccessAuditSnapshot> {
  const sampleLimit = options.sampleLimit ?? 6
  const [authUsers, profiles] = await Promise.all([
    listAllAuthUsers(supabase),
    listProfiles(supabase),
  ])

  const authById = new Map(authUsers.map((user) => [user.id, user]))
  const profileByUserId = new Map(profiles.map((profile) => [profile.user_id, profile]))
  const samples: AccessAuditSample[] = []

  for (const authUser of authUsers) {
    const profile = profileByUserId.get(authUser.id)
    if (!profile) {
      samples.push({
        userId: authUser.id,
        email: authUser.email ?? null,
        name: authUser.email ?? 'Usuario sem perfil',
        role: 'agent',
        issue: 'Sem profile no banco',
      })
    }

    if (!authUser.email_confirmed_at) {
      samples.push({
        userId: authUser.id,
        email: authUser.email ?? null,
        name: getDisplayName(profile, authUser.email),
        role: normalizeAppRole(profile?.role),
        issue: 'Email sem confirmacao',
      })
    }
  }

  for (const profile of profiles) {
    const authUser = authById.get(profile.user_id)
    const role = normalizeAppRole(profile.role)
    const roleToken = normalizeRoleToken(profile.role)

    if (!authUser) {
      samples.push({
        userId: profile.user_id,
        email: null,
        name: getDisplayName(profile),
        role,
        issue: 'Profile sem usuario no Auth',
      })
    }

    if (!KNOWN_ROLE_TOKENS.has(roleToken)) {
      samples.push({
        userId: profile.user_id,
        email: authUser?.email ?? null,
        name: getDisplayName(profile, authUser?.email),
        role,
        issue: `Cargo bruto invalido: ${profile.role ?? 'vazio'}`,
      })
    }

    if ((role === 'agent' || role === 'leader') && !hasSquad(profile)) {
      samples.push({
        userId: profile.user_id,
        email: authUser?.email ?? null,
        name: getDisplayName(profile, authUser?.email),
        role,
        issue: 'Atendente/lider sem team',
      })
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    authUsers: authUsers.length,
    profiles: profiles.length,
    confirmedUsers: authUsers.filter((user) => Boolean(user.email_confirmed_at)).length,
    missingProfiles: authUsers.filter((user) => !profileByUserId.has(user.id)).length,
    profilesWithoutAuth: profiles.filter((profile) => !authById.has(profile.user_id)).length,
    unconfirmedUsers: authUsers.filter((user) => !user.email_confirmed_at).length,
    operationalWithoutSquad: profiles.filter((profile) => {
      const role = normalizeAppRole(profile.role)
      return (role === 'agent' || role === 'leader') && !hasSquad(profile)
    }).length,
    invalidRoleProfiles: profiles.filter((profile) => !KNOWN_ROLE_TOKENS.has(normalizeRoleToken(profile.role))).length,
    samples: samples.slice(0, sampleLimit),
  }
}
