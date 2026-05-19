'use client'

import { useEffect, useState, useCallback, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'

/**
 * Hook that subscribes to SLA broadcast events on squad channels.
 * Returns a Set of conversation IDs with active SLA alerts.
 *
 * Listens for:
 * - sla_triggered: adds conversation_id to the Set
 * - sla_resolved: removes conversation_id from the Set
 *
 * Also fetches initial active alerts on mount (scoped to user's squads via RLS).
 *
 * @param squadIds - Array of squad IDs the user belongs to. Subscribes to all channels.
 */
export function useSlaAlerts(squadIds: string[]) {
  const [alertedIds, setAlertedIds] = useState<Set<string>>(new Set())
  const squadIdsKey = squadIds.join(',')
  const stableSquadIds = useMemo(
    () => (squadIdsKey ? squadIdsKey.split(',') : []),
    [squadIdsKey]
  )

  // Fetch initial active alerts on mount (RLS scopes to user's squads)
  useEffect(() => {
    if (stableSquadIds.length === 0) return

    const supabase = createClient()

    async function fetchActiveAlerts() {
      const { data } = await supabase
        .from('sla_alerts')
        .select('conversation_id, conversations!inner(squad_id)')
        .is('resolved_at', null)
        .in('conversations.squad_id', stableSquadIds)

      if (data) {
        setAlertedIds(new Set(data.map((a) => a.conversation_id)))
      }
    }

    fetchActiveAlerts()
  }, [stableSquadIds])

  // Subscribe to broadcast events on all squad channels
  useEffect(() => {
    if (stableSquadIds.length === 0) return

    const supabase = createClient()

    const channels = stableSquadIds.map((squadId) =>
      supabase
        .channel(`sla:${squadId}`)
        .on('broadcast', { event: 'sla_triggered' }, (payload) => {
          const convId = payload.payload?.conversation_id as string | undefined
          if (convId) {
            setAlertedIds((prev) => new Set([...prev, convId]))
          }
        })
        .on('broadcast', { event: 'sla_resolved' }, (payload) => {
          const convId = payload.payload?.conversation_id as string | undefined
          if (convId) {
            setAlertedIds((prev) => {
              const next = new Set(prev)
              next.delete(convId)
              return next
            })
          }
        })
        .subscribe()
    )

    return () => {
      channels.forEach((ch) => supabase.removeChannel(ch))
    }
  }, [stableSquadIds])

  const isAlerted = useCallback(
    (conversationId: string) => alertedIds.has(conversationId),
    [alertedIds]
  )

  return { alertedIds, isAlerted }
}
