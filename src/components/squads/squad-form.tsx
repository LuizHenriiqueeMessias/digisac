'use client'

import { useEffect, useEffectEvent, useActionState, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { squadSchema, type SquadFormValues } from '@/lib/validations/squad'
import { createSquad, updateSquad, type ActionState } from '@/actions/squad-actions'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'

const initialState: ActionState = {}

interface SquadFormProps {
  squad?: { id: string; name: string }
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function SquadForm({ squad, open, onOpenChange }: SquadFormProps) {
  const isEditMode = !!squad

  const [internalOpen, setInternalOpen] = useState(false)
  const isOpen = isEditMode ? (open ?? false) : internalOpen

  const action = isEditMode ? updateSquad : createSquad
  const [state, formAction, isPending] = useActionState(action, initialState)

  const form = useForm<SquadFormValues>({
    resolver: zodResolver(squadSchema),
    defaultValues: { name: squad?.name ?? '' },
  })

  const handleSuccess = useEffectEvent(() => {
    form.reset({ name: '' })
    if (isEditMode) {
      onOpenChange?.(false)
    } else {
      setInternalOpen(false)
    }
  })

  useEffect(() => {
    if (state.success) {
      handleSuccess()
    }
  }, [state.success])

  useEffect(() => {
    if (state.errors?.name) {
      form.setError('name', { message: state.errors.name[0] })
    }
  }, [state.errors, form])

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      form.reset({ name: squad?.name ?? '' })
    }
    if (isEditMode) {
      onOpenChange?.(nextOpen)
    } else {
      setInternalOpen(nextOpen)
    }
  }

  return (
    <>
      {!isEditMode && (
        <button className="btn btn-primary" onClick={() => setInternalOpen(true)}>
          + Novo Squad
        </button>
      )}

      <Dialog open={isOpen} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{isEditMode ? 'Editar Squad' : 'Novo Squad'}</DialogTitle>
          </DialogHeader>

          <Form {...form}>
            <form action={formAction} className="space-y-4">
              {isEditMode && <input type="hidden" name="id" value={squad.id} />}

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel style={{ fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)' }}>
                      Nome do Squad
                    </FormLabel>
                    <FormControl>
                      <input className="inp" placeholder="Ex: Suporte Técnico" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {state.message && !state.success && (
                <p style={{ fontSize: 12, color: 'var(--red)', fontFamily: 'var(--f-mono)' }}>{state.message}</p>
              )}

              <DialogFooter>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => handleOpenChange(false)}
                  disabled={isPending}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={isPending}>
                  {isPending ? 'Salvando...' : 'Salvar'}
                </button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  )
}
