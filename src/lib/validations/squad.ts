import { z } from 'zod'

export const squadSchema = z.object({
  name: z.string().min(1, 'O nome do squad é obrigatório.').max(100, 'O nome não pode ter mais de 100 caracteres.'),
})

export const addMemberSchema = z.object({
  user_id: z.string().uuid('Selecione um usuário válido.'),
  role: z.enum(['leader', 'agent'], { message: 'Função deve ser líder ou atendente.' }),
})

export type SquadFormValues = z.infer<typeof squadSchema>
export type AddMemberFormValues = z.infer<typeof addMemberSchema>
