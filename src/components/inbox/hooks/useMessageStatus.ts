'use client'
import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'

interface UseMessageStatusOptions {
  squadId: string
  onStatusUpdate: (messageId: string, status: string) => void
  enabled?: boolean
}

export function useMessageStatusRealtime({
  squadId,
  onStatusUpdate,
  enabled = true,
}: UseMessageStatusOptions) {
  useEffect(() => {
    if (!enabled || !squadId) return

    const supabase = createClient()

    const channel = supabase
      .channel(`squad:${squadId}`)
      .on('broadcast', { event: 'message_status' }, ({ payload }) => {
        const { message_id, status } = payload as { message_id: string; status: string }
        onStatusUpdate(message_id, status)
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [squadId, enabled])
  // NOTE: onStatusUpdate intentionally excluded from deps — should be a stable ref (useCallback) in parent
}
