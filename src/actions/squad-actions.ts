'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { squadSchema, addMemberSchema } from '@/lib/validations/squad'
import { canManageSquads, normalizeAppRole } from '@/lib/auth/roles'

export type ActionState = {
  errors?: { name?: string[] }
  message?: string
  success?: boolean
}

async function requireSquadManager() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { supabase, allowed: false }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  return {
    supabase,
    allowed: canManageSquads(normalizeAppRole(profile?.role)),
  }
}

export async function createSquad(
  prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, allowed } = await requireSquadManager()

  if (!allowed) {
    return { message: 'Sem permissao para criar squads.' }
  }

  const validated = squadSchema.safeParse({ name: formData.get('name') })
  if (!validated.success) {
    return { errors: validated.error.flatten().fieldErrors }
  }

  const { data, error } = await supabase
    .from('squads')
    .insert({ name: validated.data.name })
    .select()
    .single()

  if (!data || error) {
    return { message: 'Erro ao salvar. Tente novamente.' }
  }

  revalidatePath('/squads')
  return { success: true, message: 'Squad criado com sucesso.' }
}

export async function updateSquad(
  prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, allowed } = await requireSquadManager()

  if (!allowed) {
    return { message: 'Sem permissao para editar squads.' }
  }

  const id = formData.get('id') as string
  if (!id) {
    return { message: 'Erro ao salvar. Tente novamente.' }
  }

  const validated = squadSchema.safeParse({ name: formData.get('name') })
  if (!validated.success) {
    return { errors: validated.error.flatten().fieldErrors }
  }

  const { data, error } = await supabase
    .from('squads')
    .update({ name: validated.data.name })
    .eq('id', id)
    .select()
    .single()

  if (!data || error) {
    return { message: 'Erro ao salvar. Tente novamente.' }
  }

  revalidatePath('/squads')
  return { success: true, message: 'Squad atualizado.' }
}

export async function deleteSquad(id: string): Promise<{ error?: string }> {
  const { supabase, allowed } = await requireSquadManager()

  if (!allowed) {
    return { error: 'Sem permissao para excluir squads.' }
  }

  const { error } = await supabase.from('squads').delete().eq('id', id)

  if (error) {
    return { error: 'Erro ao excluir. Tente novamente.' }
  }

  revalidatePath('/squads')
  return {}
}

export type MemberActionState = {
  errors?: { user_id?: string[]; role?: string[] }
  message?: string
  success?: boolean
}

export async function addMember(
  prevState: MemberActionState,
  formData: FormData
): Promise<MemberActionState> {
  const supabase = await createClient()

  const squad_id = formData.get('squad_id') as string
  const validated = addMemberSchema.safeParse({
    user_id: formData.get('user_id'),
    role: formData.get('role'),
  })

  if (!validated.success) {
    return { errors: validated.error.flatten().fieldErrors }
  }

  const { data, error } = await supabase
    .from('squad_members')
    .insert({ squad_id, user_id: validated.data.user_id, role: validated.data.role })
    .select()
    .single()

  if (error?.code === '23505') {
    return { message: 'Este usuario ja e membro deste squad.' }
  }

  if (error || !data) {
    return { message: 'Erro ao salvar. Tente novamente.' }
  }

  revalidatePath(`/squads/${squad_id}/members`)
  return { success: true }
}

export async function removeMember(
  squadId: string,
  userId: string
): Promise<{ error?: string }> {
  const supabase = await createClient()

  const { error } = await supabase
    .from('squad_members')
    .delete()
    .eq('squad_id', squadId)
    .eq('user_id', userId)

  if (error) {
    return { error: 'Erro ao remover. Tente novamente.' }
  }

  revalidatePath(`/squads/${squadId}/members`)
  return {}
}

export async function updateMemberRole(
  squadId: string,
  userId: string,
  newRole: 'leader' | 'agent'
): Promise<{ error?: string }> {
  const supabase = await createClient()

  const { error } = await supabase
    .from('squad_members')
    .update({ role: newRole })
    .eq('squad_id', squadId)
    .eq('user_id', userId)

  if (error) {
    return { error: 'Erro ao atualizar. Tente novamente.' }
  }

  revalidatePath(`/squads/${squadId}/members`)
  return {}
}
