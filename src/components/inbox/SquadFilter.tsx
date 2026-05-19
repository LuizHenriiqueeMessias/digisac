'use client'

import { Check, ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useInboxStore } from '@/lib/inbox/store'

interface SquadFilterProps {
  squads: Array<{ id: string; name: string }>
  allLabel: string
}

export function SquadFilter({ squads, allLabel }: SquadFilterProps) {
  const squadFilter = useInboxStore((state) => state.squadFilter)
  const setSquadFilter = useInboxStore((state) => state.setSquadFilter)
  const selectedLabel =
    squadFilter === 'ALL'
      ? allLabel
      : squads.find((squad) => squad.id === squadFilter)?.name ?? allLabel
  const triggerLabel = squadFilter === 'ALL' ? 'Squads' : selectedLabel

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inbox-filter-trigger inbox-filter-trigger--squad"
          aria-label="Filtrar por squad"
          title={selectedLabel}
        >
          <span className="inbox-filter-trigger__label">{triggerLabel}</span>
          <ChevronDown size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="inbox-filter-menu"
      >
        <DropdownMenuItem
          onSelect={() => setSquadFilter('ALL')}
          className="inbox-filter-menu__item"
        >
          <span>{allLabel}</span>
          {squadFilter === 'ALL' ? (
            <Check size={14} className="inbox-filter-menu__check" />
          ) : null}
        </DropdownMenuItem>

        {squads.map((squad) => (
          <DropdownMenuItem
            key={squad.id}
            onSelect={() => setSquadFilter(squad.id)}
            className="inbox-filter-menu__item"
          >
            <span>{squad.name}</span>
            {squadFilter === squad.id ? (
              <Check size={14} className="inbox-filter-menu__check" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
