'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface DashboardFiltersProps {
  squads: Array<{ id: string; name: string }>
  responsibles: Array<{ name: string; userId: string }>
  clients?: Array<{ name: string; conversationId: string }>
  currentSquad?: string
  currentResponsible?: string
  currentClient?: string
  currentPeriod?: string
  allowAllSquads?: boolean
}

export function DashboardFilters({
  squads,
  responsibles,
  currentSquad,
  currentResponsible,
  currentPeriod,
  allowAllSquads = false,
}: DashboardFiltersProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  function updateFilter(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString())

    if (key === 'squad' && value === '__all__') {
      params.set(key, value)
    } else if (value === '__all__' || value === '') {
      params.delete(key)
    } else {
      params.set(key, value)
    }

    if (key === 'squad') {
      params.delete('agent')
      params.delete('responsible')
      params.delete('client')
    }

    if (key === 'responsible') {
      params.delete('agent')
      params.delete('client')
    }

    const queryString = params.toString()
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false })
  }

  return (
    <div className="ops-filters">
      <div className="ops-filter-field">
        <span>Periodo</span>
        <Select
          value={currentPeriod || 'day'}
          onValueChange={(value) => updateFilter('period', value)}
        >
          <SelectTrigger className="ops-filter-select">
            <SelectValue placeholder="Periodo" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="day">Hoje</SelectItem>
            <SelectItem value="week">Esta semana</SelectItem>
            <SelectItem value="month">Este mes</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="ops-filter-field">
        <span>Squad</span>
        <Select
          value={currentSquad || '__all__'}
          onValueChange={(value) => updateFilter('squad', value)}
        >
          <SelectTrigger className="ops-filter-select">
            <SelectValue placeholder="Squad" />
          </SelectTrigger>
          <SelectContent>
            {allowAllSquads ? <SelectItem value="__all__">Todos os squads</SelectItem> : null}
            {squads.map((squad) => (
              <SelectItem key={squad.id} value={squad.id}>
                {squad.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="ops-filter-field">
        <span>Atendente</span>
        <Select
          value={currentResponsible || '__all__'}
          onValueChange={(value) => updateFilter('responsible', value)}
          disabled={!currentSquad || currentSquad === '__all__' || responsibles.length === 0}
        >
          <SelectTrigger className="ops-filter-select">
            <SelectValue placeholder="Atendente" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Todos os responsaveis</SelectItem>
            {responsibles.map((responsible) => (
              <SelectItem key={responsible.userId} value={responsible.userId}>
                {responsible.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
