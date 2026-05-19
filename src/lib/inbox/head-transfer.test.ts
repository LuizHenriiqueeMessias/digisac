import { describe, expect, it } from 'vitest'
import {
  canTransferClientToSquad,
  canUserTransferClients,
  getHeadTransferTargetForHeadName,
  getHeadTransferTargetForSquadName,
  getHeadTransferTargetsForEmail,
  normalizeHeadTransferSquadName,
} from './head-transfer'

describe('head-transfer', () => {
  it('returns only the mapped squad for each head email', () => {
    expect(getHeadTransferTargetsForEmail('viniciusberteloni@gmail.com')).toEqual([
      {
        squadName: 'Sphynx',
        headName: 'Vinicius',
        email: 'viniciusberteloni@gmail.com',
      },
    ])
  })

  it('gives the coordinator access to every configured squad', () => {
    const targets = getHeadTransferTargetsForEmail('negryklyver@gmail.com')

    expect(targets).toHaveLength(5)
    expect(targets.map((target) => target.squadName)).toContain('Financeiro')
    expect(targets.map((target) => target.squadName)).toContain('Jaguar')
    expect(targets.map((target) => target.squadName)).toContain('Monkey')
  })

  it('matches squad names accent-insensitively', () => {
    expect(normalizeHeadTransferSquadName('Jaguar')).toBe('jaguar')
    expect(canTransferClientToSquad('milenadepaulasantiago@gmail.com', 'Jaguar')).toBe(true)
    expect(canTransferClientToSquad('milenadepaulasantiago@gmail.com', 'Juda')).toBe(false)
  })

  it('returns configured metadata for a squad name', () => {
    expect(getHeadTransferTargetForSquadName('financeiro')).toEqual({
      squadName: 'Financeiro',
      headName: 'Maria Gabriela',
      email: 'elevateecomadm@gmail.com',
    })
  })

  it('returns configured metadata for a head name', () => {
    expect(getHeadTransferTargetForHeadName('maria gabriela')).toEqual({
      squadName: 'Financeiro',
      headName: 'Maria Gabriela',
      email: 'elevateecomadm@gmail.com',
    })
  })

  it('maps Davi to Monkey', () => {
    expect(getHeadTransferTargetsForEmail('daviaguiar@gmail.com')).toEqual([
      {
        squadName: 'Monkey',
        headName: 'Davi Aguiar',
        email: 'daviaguiar@gmail.com',
      },
    ])
    expect(canTransferClientToSquad('daviaguiar@gmail.com', 'Monkey')).toBe(true)
  })

  it('allows Isabelle to transfer clients for Financeiro', () => {
    expect(getHeadTransferTargetsForEmail('isabelleneri9@gmail.com')).toEqual([
      {
        squadName: 'Financeiro',
        headName: 'Isabelle Neri',
        email: 'isabelleneri9@gmail.com',
      },
    ])
    expect(canUserTransferClients('isabelleneri9@gmail.com')).toBe(true)
    expect(canTransferClientToSquad('isabelleneri9@gmail.com', 'Financeiro')).toBe(true)
  })

  it('rejects users outside the allowlist', () => {
    expect(canUserTransferClients('nao-existe@teste.com')).toBe(false)
    expect(canTransferClientToSquad('nao-existe@teste.com', 'Sphynx')).toBe(false)
  })
})
