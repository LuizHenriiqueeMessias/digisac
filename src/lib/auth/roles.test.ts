import { describe, expect, it } from 'vitest'
import {
  canUseAgentInboxApi,
  canManageGroups,
  canManageSquads,
  canViewDashboard,
  canViewGroups,
  canViewOperations,
  canViewSquads,
  getRoleLabel,
  normalizeAppRole,
  resolveAppRole,
} from './roles'

describe('roles', () => {
  it('normalizes legacy and portuguese role names', () => {
    expect(normalizeAppRole('agent')).toBe('agent')
    expect(normalizeAppRole('Atendente')).toBe('agent')
    expect(normalizeAppRole('Lider')).toBe('leader')
    expect(normalizeAppRole('Supervisor')).toBe('supervisor')
    expect(normalizeAppRole('administrador')).toBe('admin')
    expect(normalizeAppRole('master')).toBe('admin')
  })

  it('returns friendly labels for normalized roles', () => {
    expect(getRoleLabel('admin')).toBe('Administrador')
    expect(getRoleLabel('master')).toBe('Master')
    expect(getRoleLabel('leader')).toBe('Lider')
    expect(getRoleLabel('supervisor')).toBe('Supervisor')
    expect(getRoleLabel('atendente')).toBe('Atendente')
  })

  it('upgrades configured head emails to supervisor without needing a db role migration', () => {
    expect(resolveAppRole('agent', 'viniciusberteloni@gmail.com')).toBe('supervisor')
    expect(resolveAppRole('agent', 'isabelleneri9@gmail.com')).toBe('supervisor')
    expect(resolveAppRole('leader', 'daviaguiar@gmail.com')).toBe('supervisor')
    expect(getRoleLabel('agent', 'viniciusberteloni@gmail.com')).toBe('Supervisor')
    expect(getRoleLabel('leader', 'daviaguiar@gmail.com')).toBe('Supervisor')
    expect(resolveAppRole('leader', 'someone@example.com')).toBe('leader')
  })

  it('keeps attendant access read-only for squads and groups', () => {
    expect(canViewSquads('atendente')).toBe(true)
    expect(canViewGroups('agent')).toBe(true)
    expect(canManageSquads('agent')).toBe(false)
    expect(canManageGroups('agent')).toBe(false)
  })

  it('gives supervisors lead access in the app and agent access in the inbox api', () => {
    expect(canUseAgentInboxApi('admin')).toBe(true)
    expect(canViewSquads('supervisor')).toBe(true)
    expect(canViewGroups('supervisor')).toBe(true)
    expect(canManageSquads('supervisor')).toBe(false)
    expect(canManageGroups('supervisor')).toBe(true)
    expect(canViewDashboard('supervisor')).toBe(true)
    expect(canViewOperations('supervisor')).toBe(true)
    expect(canViewOperations('leader')).toBe(false)
    expect(canViewOperations('agent')).toBe(false)
    expect(canUseAgentInboxApi('supervisor')).toBe(true)
    expect(canUseAgentInboxApi('leader')).toBe(true)
  })
})
