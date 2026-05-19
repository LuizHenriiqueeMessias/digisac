import 'server-only'

import type { createAdminClient } from '@/lib/supabase/admin'
import type { AppRole } from '@/lib/auth/roles'
import { resolveAssigneeSquadId } from '@/lib/inbox/assignment-squad'
import {
  fetchServiceResponsibleRoster,
  getUserServiceResponsibleSquadIds,
} from '@/lib/inbox/service-responsibles'
import type { ConversationWithContact } from '@/types/inbox'

type AdminClient = ReturnType<typeof createAdminClient>

type ConversationPreferenceRow = {
  conversation_id: string
  is_pinned: boolean | null
  is_muted: boolean | null
}

type AssignedProfileRow = {
  user_id: string
  full_name: string | null
}

type ConversationAssigneeRow = {
  conversation_id: string
  user_id: string
  created_at: string | null
}

type UserSquadMembershipRow = {
  squad_id: string | null
}

export type ConversationSquadMember = {
  userId: string
  fullName: string
  role: string | null
  isServiceResponsible?: boolean
  serviceResponsibleSquadIds?: string[]
}

export type ConversationAssignableMembers = {
  squadId: string
  squadName: string | null
  members: ConversationSquadMember[]
  usesServiceResponsibleRoster: boolean
}

export type ConversationAssignedProfile = {
  user_id: string
  full_name: string
}

export function isConversationPinned(conversation: ConversationWithContact): boolean {
  return conversation.is_pinned === true
}

export function isConversationMuted(conversation: ConversationWithContact): boolean {
  return conversation.is_muted === true
}

export function compareConversationPins(
  left: ConversationWithContact,
  right: ConversationWithContact
): number {
  const leftPinned = isConversationPinned(left)
  const rightPinned = isConversationPinned(right)

  if (leftPinned !== rightPinned) {
    return leftPinned ? -1 : 1
  }

  return 0
}

export async function hydrateConversationSettings(
  admin: AdminClient,
  userId: string,
  conversations: ConversationWithContact[]
): Promise<ConversationWithContact[]> {
  if (conversations.length === 0) {
    return conversations
  }

  const conversationIds = Array.from(new Set(conversations.map((conversation) => conversation.id)))
  const assignmentsResponsePromise = admin
    .from('conversation_assignees')
    .select('conversation_id, user_id, created_at')
    .in('conversation_id', conversationIds)
    .order('created_at', { ascending: true })

  const [preferencesResponse, assignmentsResponse] = await Promise.all([
    admin
      .from('conversation_user_preferences')
      .select('conversation_id, is_pinned, is_muted')
      .eq('user_id', userId)
      .in('conversation_id', conversationIds),
    assignmentsResponsePromise,
  ])

  if (preferencesResponse.error) {
    throw preferencesResponse.error
  }

  if (assignmentsResponse.error) {
    throw assignmentsResponse.error
  }

  const preferencesByConversationId = new Map<string, ConversationPreferenceRow>()
  for (const preference of (preferencesResponse.data ?? []) as ConversationPreferenceRow[]) {
    preferencesByConversationId.set(preference.conversation_id, preference)
  }

  const assigneeIdsByConversationId = new Map<string, string[]>()
  const assignedUserIds = new Set<string>()

  for (const assignment of (assignmentsResponse.data ?? []) as ConversationAssigneeRow[]) {
    const current = assigneeIdsByConversationId.get(assignment.conversation_id) ?? []
    if (!current.includes(assignment.user_id)) {
      current.push(assignment.user_id)
    }

    assigneeIdsByConversationId.set(assignment.conversation_id, current)
    assignedUserIds.add(assignment.user_id)
  }

  for (const conversation of conversations) {
    if (conversation.assigned_user_id) {
      assignedUserIds.add(conversation.assigned_user_id)
    }
  }

  const profilesResponse = assignedUserIds.size > 0
    ? await admin
        .from('profiles')
        .select('user_id, full_name')
        .in('user_id', Array.from(assignedUserIds))
    : { data: [], error: null }

  if (profilesResponse.error) {
    throw profilesResponse.error
  }

  const profilesByUserId = new Map<string, AssignedProfileRow>()
  for (const profile of (profilesResponse.data ?? []) as AssignedProfileRow[]) {
    profilesByUserId.set(profile.user_id, profile)
  }

  return conversations.map((conversation) => {
    const preference = preferencesByConversationId.get(conversation.id)
    const assigneeIds = assigneeIdsByConversationId.get(conversation.id) ?? (
      conversation.assigned_user_id ? [conversation.assigned_user_id] : []
    )
    const assignedProfiles = assigneeIds
      .map((assignedUserId) => profilesByUserId.get(assignedUserId))
      .filter((profile): profile is AssignedProfileRow => Boolean(profile))
      .map((profile) => ({
        user_id: profile.user_id,
        full_name: profile.full_name ?? 'Atendente',
      }))
    const assignedProfile = assignedProfiles[0] ?? null

    return {
      ...conversation,
      assigned_user_id: conversation.assigned_user_id ?? assignedProfile?.user_id ?? null,
      assigned_user_ids: assigneeIds,
      is_pinned: preference?.is_pinned === true,
      is_muted: preference?.is_muted === true,
      assigned_profile: assignedProfile,
      assigned_profiles: assignedProfiles,
    }
  })
}

export async function readConversationAssignedProfiles(
  admin: AdminClient,
  conversationId: string,
  legacyAssignedUserId?: string | null
): Promise<ConversationAssignedProfile[]> {
  const { data: assignments, error: assignmentsError } = await admin
    .from('conversation_assignees')
    .select('conversation_id, user_id, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })

  if (assignmentsError) {
    throw assignmentsError
  }

  const userIds = Array.from(
    new Set([
      ...((assignments ?? []) as ConversationAssigneeRow[]).map((assignment) => assignment.user_id),
      ...(legacyAssignedUserId ? [legacyAssignedUserId] : []),
    ])
  )

  if (userIds.length === 0) {
    return []
  }

  const { data: profiles, error: profilesError } = await admin
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', userIds)

  if (profilesError) {
    throw profilesError
  }

  const profilesByUserId = new Map(
    ((profiles ?? []) as AssignedProfileRow[]).map((profile) => [profile.user_id, profile])
  )

  return userIds.map((profileUserId) => {
    const profile = profilesByUserId.get(profileUserId)
    return {
      user_id: profileUserId,
      full_name: profile?.full_name?.trim() || 'Atendente',
    }
  })
}

async function readConversationAssigneeIds(
  admin: AdminClient,
  conversationId: string
): Promise<string[]> {
  const { data, error } = await admin
    .from('conversation_assignees')
    .select('user_id, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })

  if (error) {
    throw error
  }

  return ((data ?? []) as Array<{ user_id: string }>).map((assignment) => assignment.user_id)
}

async function syncPrimaryConversationAssignee(
  admin: AdminClient,
  conversationId: string,
  preferredUserId?: string | null
): Promise<string | null> {
  const assigneeIds = await readConversationAssigneeIds(admin, conversationId)
  const primaryAssigneeId =
    preferredUserId && assigneeIds.includes(preferredUserId)
      ? preferredUserId
      : assigneeIds[0] ?? null

  const { error } = await admin
    .from('conversations')
    .update({ assigned_user_id: primaryAssigneeId })
    .eq('id', conversationId)

  if (error) {
    throw error
  }

  return primaryAssigneeId
}

export async function replaceConversationAssignees(
  admin: AdminClient,
  conversationId: string,
  userIds: string[],
  actorUserId: string
): Promise<string | null> {
  const uniqueUserIds = Array.from(new Set(userIds.filter(Boolean)))
  const { error: deleteError } = await admin
    .from('conversation_assignees')
    .delete()
    .eq('conversation_id', conversationId)

  if (deleteError) {
    throw deleteError
  }

  if (uniqueUserIds.length > 0) {
    const { error: insertError } = await admin
      .from('conversation_assignees')
      .insert(
        uniqueUserIds.map((assignedUserId) => ({
          conversation_id: conversationId,
          user_id: assignedUserId,
          assigned_by: actorUserId,
        }))
      )

    if (insertError) {
      throw insertError
    }
  }

  return syncPrimaryConversationAssignee(admin, conversationId, uniqueUserIds[0] ?? null)
}

export async function toggleConversationAssignee(
  admin: AdminClient,
  conversationId: string,
  assignedUserId: string,
  actorUserId: string
): Promise<string | null> {
  const { data: existing, error: existingError } = await admin
    .from('conversation_assignees')
    .select('conversation_id, user_id')
    .eq('conversation_id', conversationId)
    .eq('user_id', assignedUserId)
    .maybeSingle()

  if (existingError) {
    throw existingError
  }

  if (existing) {
    const { error: deleteError } = await admin
      .from('conversation_assignees')
      .delete()
      .eq('conversation_id', conversationId)
      .eq('user_id', assignedUserId)

    if (deleteError) {
      throw deleteError
    }

    return syncPrimaryConversationAssignee(admin, conversationId)
  }

  const { error: insertError } = await admin
    .from('conversation_assignees')
    .insert({
      conversation_id: conversationId,
      user_id: assignedUserId,
      assigned_by: actorUserId,
    })

  if (insertError) {
    throw insertError
  }

  return syncPrimaryConversationAssignee(admin, conversationId, assignedUserId)
}

export async function fetchConversationSquadMembers(
  admin: AdminClient,
  squadId: string
): Promise<ConversationSquadMember[]> {
  const { data, error } = await admin
    .from('squad_members')
    .select('user_id, role, profiles!squad_members_profile_fkey(user_id, full_name)')
    .eq('squad_id', squadId)
    .order('role', { ascending: false })

  if (error) {
    throw error
  }

  return ((data ?? []) as Array<{
    user_id: string
    role: string | null
    profiles:
      | { user_id: string; full_name: string | null }
      | Array<{ user_id: string; full_name: string | null }>
      | null
  }>)
    .map((member) => {
      const profile = Array.isArray(member.profiles)
        ? member.profiles[0]
        : member.profiles

      return {
        userId: member.user_id,
        fullName: profile?.full_name?.trim() || 'Atendente',
        role: member.role,
      }
    })
    .sort((left, right) => left.fullName.localeCompare(right.fullName, 'pt-BR'))
}

async function fetchUserSquadIds(admin: AdminClient, userId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('squad_members')
    .select('squad_id')
    .eq('user_id', userId)

  if (error) {
    throw error
  }

  return Array.from(
    new Set(
      ((data ?? []) as UserSquadMembershipRow[])
        .map((membership) => membership.squad_id)
        .filter((squadId): squadId is string => Boolean(squadId))
    )
  )
}

async function readSquadName(admin: AdminClient, squadId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('squads')
    .select('name')
    .eq('id', squadId)
    .maybeSingle()

  if (error) {
    throw error
  }

  return data?.name ?? null
}

export function resolveAssignableMembersForRole(
  members: ConversationSquadMember[],
  squadId: string,
  serviceResponsibleRoster: Map<string, Set<string>>,
  options: {
    userId: string
    role: AppRole
  }
): Pick<ConversationAssignableMembers, 'members' | 'usesServiceResponsibleRoster'> {
  const serviceResponsibleIds = serviceResponsibleRoster.get(squadId) ?? new Set<string>()
  const usesServiceResponsibleRoster = serviceResponsibleIds.size > 0
  const rosterMembers = usesServiceResponsibleRoster
    ? members.filter((member) => serviceResponsibleIds.has(member.userId))
    : members
  const markedMembers = rosterMembers.map((member) => ({
    ...member,
    isServiceResponsible: serviceResponsibleIds.has(member.userId),
    serviceResponsibleSquadIds: getUserServiceResponsibleSquadIds(
      member.userId,
      [squadId],
      serviceResponsibleRoster
    ),
  }))
  const assignableMembers =
    options.role === 'agent'
      ? markedMembers.filter((member) => member.userId === options.userId)
      : markedMembers

  return {
    members: assignableMembers,
    usesServiceResponsibleRoster,
  }
}

export async function fetchConversationAssignableMembers(
  admin: AdminClient,
  options: {
    conversationSquadId: string
    userId: string
    role: AppRole
    requestedSquadFilter?: string | null
  }
): Promise<ConversationAssignableMembers> {
  const userSquadIds = await fetchUserSquadIds(admin, options.userId)
  const squadId = resolveAssigneeSquadId({
    role: options.role,
    userSquadIds,
    conversationSquadId: options.conversationSquadId,
    requestedSquadFilter: options.requestedSquadFilter,
  })

  const [members, squadName] = await Promise.all([
    fetchConversationSquadMembers(admin, squadId),
    readSquadName(admin, squadId),
  ])
  const serviceResponsibleRoster = await fetchServiceResponsibleRoster(admin, [squadId])
  const assignable = resolveAssignableMembersForRole(members, squadId, serviceResponsibleRoster, {
    role: options.role,
    userId: options.userId,
  })

  return {
    squadId,
    squadName,
    members: assignable.members,
    usesServiceResponsibleRoster: assignable.usesServiceResponsibleRoster,
  }
}
