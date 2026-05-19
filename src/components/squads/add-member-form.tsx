'use client'

import { useActionState, useEffect, useEffectEvent, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { addMember } from '@/actions/squad-actions'
import { addMemberSchema, type AddMemberFormValues } from '@/lib/validations/squad'

type AvailableUser = {
  user_id: string
  full_name: string
}

type AddMemberFormProps = {
  squadId: string
  availableUsers: AvailableUser[]
}

const initialState = { success: false, message: undefined, errors: undefined }

export function AddMemberForm({ squadId, availableUsers }: AddMemberFormProps) {
  const [open, setOpen] = useState(false)
  const [state, formAction, isPending] = useActionState(addMember, initialState)

  const form = useForm<AddMemberFormValues>({
    resolver: zodResolver(addMemberSchema),
    defaultValues: {
      user_id: '',
      role: 'agent',
    },
  })
  const selectedUserId = useWatch({ control: form.control, name: 'user_id' })
  const selectedRole = useWatch({ control: form.control, name: 'role' })

  const handleSuccess = useEffectEvent(() => {
    setOpen(false)
    form.reset()
  })

  useEffect(() => {
    if (state.success) {
      handleSuccess()
    }
  }, [state.success])

  function handleOpenChange(value: boolean) {
    setOpen(value)
    if (!value) {
      form.reset()
    }
  }

  const isEmpty = availableUsers.length === 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button className="btn btn-primary" disabled={isEmpty}>
          {isEmpty ? 'Todos ja sao membros' : 'Adicionar Membro'}
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle style={{ fontFamily: 'var(--f-display)', fontWeight: 700, textTransform: 'uppercase' }}>
            Adicionar Membro
          </DialogTitle>
        </DialogHeader>

        <form action={formAction} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <input type="hidden" name="squad_id" value={squadId} />

          <div>
            <label
              htmlFor="user_id"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Usuario
            </label>
            <Select
              name="user_id"
              value={selectedUserId}
              onValueChange={(value) => form.setValue('user_id', value)}
              disabled={isPending}
            >
              <SelectTrigger id="user_id" className="elevax-form-select">
                <SelectValue placeholder="Selecione um usuario" />
              </SelectTrigger>
              <SelectContent>
                {availableUsers.map((user) => (
                  <SelectItem key={user.user_id} value={user.user_id}>
                    {user.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {state.errors?.user_id && (
              <p style={{ fontSize: 11, color: 'var(--red)', fontFamily: 'var(--f-mono)', marginTop: 4 }}>{state.errors.user_id[0]}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="role"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Funcao
            </label>
            <Select
              name="role"
              value={selectedRole}
              onValueChange={(value) => form.setValue('role', value as 'leader' | 'agent')}
              disabled={isPending}
            >
              <SelectTrigger id="role" className="elevax-form-select">
                <SelectValue placeholder="Selecione a funcao" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="leader">Lider</SelectItem>
                <SelectItem value="agent">Atendente</SelectItem>
              </SelectContent>
            </Select>
            {state.errors?.role && (
              <p style={{ fontSize: 11, color: 'var(--red)', fontFamily: 'var(--f-mono)', marginTop: 4 }}>{state.errors.role[0]}</p>
            )}
          </div>

          {state.message && (
            <p style={{ fontSize: 11, color: 'var(--red)', fontFamily: 'var(--f-mono)' }}>{state.message}</p>
          )}

          <DialogFooter>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => handleOpenChange(false)}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={isPending}>
              {isPending ? 'Adicionando...' : 'Adicionar'}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
