'use client'

import { Check, ChevronDown, UserRound } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  ASSIGNEE_FILTER_ALL,
  ASSIGNEE_FILTER_UNASSIGNED,
  normalizeAssigneeFilter,
} from '@/lib/inbox/assignee-filter'
import type { InboxAssigneeMember } from '@/lib/inbox/queries'

interface AssigneeFilterProps {
  members: InboxAssigneeMember[]
  value: string
  currentUserId: string
  lockedToCurrentUser?: boolean
  onChange: (value: string) => void
}

function getRoleLabel(role: string | null): string {
  if (role === 'leader') return 'Lider'
  if (role === 'supervisor') return 'Supervisor'
  return 'Atendente'
}

function getMemberSubtitle(member: InboxAssigneeMember): string {
  const squadLabel = member.squadNames.length > 0 ? member.squadNames.join(', ') : 'Squad'
  if (member.isServiceResponsible) {
    return `Responsavel oficial / ${squadLabel}`
  }

  return `${getRoleLabel(member.role)} / ${squadLabel}`
}

export function AssigneeFilter({
  members,
  value,
  currentUserId,
  lockedToCurrentUser = false,
  onChange,
}: AssigneeFilterProps) {
  const normalizedValue = normalizeAssigneeFilter(value)
  const selectedMember = members.find((member) => member.userId === normalizedValue)
  const currentUserMember = members.find((member) => member.userId === currentUserId)
  const selectedLabel =
    normalizedValue === ASSIGNEE_FILTER_ALL
      ? 'Responsaveis'
      : normalizedValue === ASSIGNEE_FILTER_UNASSIGNED
        ? 'Sem responsavel'
        : normalizedValue === currentUserId
          ? 'Meus clientes'
          : selectedMember?.fullName ?? 'Responsavel'

  const renderCheck = (optionValue: string) =>
    normalizedValue === optionValue ? (
      <Check size={14} className="inbox-filter-menu__check" />
    ) : null

  if (lockedToCurrentUser) {
    return (
      <button
        type="button"
        className="inbox-filter-trigger inbox-filter-trigger--assignee inbox-filter-trigger--locked"
        aria-label="Filtro fixo nos meus clientes"
        title="Atendentes veem somente clientes com a propria tag"
        disabled
      >
        <UserRound size={14} aria-hidden="true" />
        <span className="inbox-filter-trigger__label">Meus clientes</span>
      </button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inbox-filter-trigger inbox-filter-trigger--assignee"
          aria-label="Filtrar por responsavel"
          title={selectedLabel}
        >
          <UserRound size={14} aria-hidden="true" />
          <span className="inbox-filter-trigger__label">{selectedLabel}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="inbox-filter-menu inbox-filter-menu--assignee"
      >
        <DropdownMenuItem
          onSelect={() => onChange(ASSIGNEE_FILTER_ALL)}
          className="inbox-filter-menu__item"
        >
          <span>Todos os clientes</span>
          {renderCheck(ASSIGNEE_FILTER_ALL)}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => onChange(currentUserId)}
          className="inbox-filter-menu__item"
        >
          <span className="inbox-filter-menu__copy">
            <strong>Meus clientes</strong>
            <small>{currentUserMember ? getMemberSubtitle(currentUserMember) : 'Seu usuario'}</small>
          </span>
          {renderCheck(currentUserId)}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => onChange(ASSIGNEE_FILTER_UNASSIGNED)}
          className="inbox-filter-menu__item"
        >
          <span>Sem responsavel</span>
          {renderCheck(ASSIGNEE_FILTER_UNASSIGNED)}
        </DropdownMenuItem>

        {members.length > 0 ? <DropdownMenuSeparator className="inbox-filter-menu__separator" /> : null}

        {members.map((member) => (
          <DropdownMenuItem
            key={member.userId}
            onSelect={() => onChange(member.userId)}
            className="inbox-filter-menu__item"
          >
            <span className="inbox-filter-menu__copy">
              <strong>{member.fullName}</strong>
              <small>{getMemberSubtitle(member)}</small>
            </span>
            {renderCheck(member.userId)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
