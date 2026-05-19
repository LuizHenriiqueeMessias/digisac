import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((body, init) => ({ _data: body, status: init?.status ?? 200 })),
  },
}))

vi.mock('server-only', () => ({}))

const mockGetUser = vi.fn()
const mockSupabaseFrom = vi.fn()
const mockAdminFrom = vi.fn()
const mockCreateUser = vi.fn()
const mockDeleteUser = vi.fn()
const mockFetchManagedSquads = vi.fn()
const mockWriteAuditEvent = vi.fn()
const mockGetAuditRequestContext = vi.fn(() => ({}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockGetUser },
      from: mockSupabaseFrom,
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        createUser: mockCreateUser,
        deleteUser: mockDeleteUser,
      },
    },
    from: mockAdminFrom,
  })),
}))

vi.mock('@/lib/auth/squad-access', () => ({
  fetchManagedSquads: mockFetchManagedSquads,
}))

vi.mock('@/lib/audit/audit-log', () => ({
  getAuditRequestContext: mockGetAuditRequestContext,
  writeAuditEvent: mockWriteAuditEvent,
}))

const { POST } = await import('./route')

const squads = [
  { id: 'squad-crow', name: 'Crow' },
  { id: 'squad-jaguar', name: 'Jaguar' },
]

function makeRequest(body: unknown) {
  return {
    json: async () => body,
    headers: { get: vi.fn(() => null) },
    method: 'POST',
    url: 'http://localhost/api/admin/users',
  } as never
}

function mockActor(role: string) {
  mockGetUser.mockResolvedValue({
    data: { user: { id: 'actor-1', email: 'supervisor@example.com' } },
  })

  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'profiles') {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { role, full_name: 'Supervisor Teste' },
          error: null,
        }),
      }
    }

    throw new Error(`Unexpected supabase table: ${table}`)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockWriteAuditEvent.mockResolvedValue(true)
  mockDeleteUser.mockResolvedValue({ error: null })
  mockFetchManagedSquads.mockResolvedValue([{ id: 'squad-crow', name: 'Crow' }])
  mockCreateUser.mockResolvedValue({
    data: { user: { id: 'new-agent', email: 'agent@example.com' } },
    error: null,
  })

  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'squads') {
      return {
        select: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: squads, error: null }),
      }
    }

    if (table === 'profiles') {
      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
        delete: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ error: null }),
      }
    }

    if (table === 'squad_members') {
      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
      }
    }

    throw new Error(`Unexpected admin table: ${table}`)
  })
})

describe('POST /api/admin/users', () => {
  it('allows a supervisor to create an agent inside a managed squad', async () => {
    mockActor('supervisor')
    const profileInsert = vi.fn().mockResolvedValue({ error: null })
    const squadMemberInsert = vi.fn().mockResolvedValue({ error: null })

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'squads') {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: squads, error: null }),
        }
      }

      if (table === 'profiles') {
        return {
          insert: profileInsert,
          delete: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ error: null }),
        }
      }

      if (table === 'squad_members') {
        return { insert: squadMemberInsert }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const response = await POST(makeRequest({
      email: 'AGENT@example.com',
      password: 'Temp1234!',
      fullName: 'Agente Novo',
      role: 'agent',
      squadIds: ['squad-crow'],
    }))

    expect(response.status).toBe(201)
    expect(mockCreateUser).toHaveBeenCalledWith({
      email: 'agent@example.com',
      password: 'Temp1234!',
      email_confirm: true,
      user_metadata: { full_name: 'Agente Novo' },
    })
    expect(profileInsert).toHaveBeenCalledWith({
      user_id: 'new-agent',
      full_name: 'Agente Novo',
      role: 'agent',
    })
    expect(squadMemberInsert).toHaveBeenCalledWith([
      { user_id: 'new-agent', squad_id: 'squad-crow', role: 'agent' },
    ])
    expect(mockWriteAuditEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'user.created',
        targetUserId: 'new-agent',
        metadata: expect.objectContaining({
          assignedSquadIds: ['squad-crow'],
          createdBySupervisor: true,
          targetRole: 'agent',
        }),
      })
    )
  })

  it('blocks a supervisor from creating another supervisor', async () => {
    mockActor('supervisor')

    const response = await POST(makeRequest({
      email: 'lead@example.com',
      password: 'Temp1234!',
      fullName: 'Supervisor Novo',
      role: 'supervisor',
      squadIds: ['squad-crow'],
    }))

    expect(response.status).toBe(403)
    expect(response._data).toMatchObject({ error: 'Supervisores podem criar apenas atendentes.' })
    expect(mockCreateUser).not.toHaveBeenCalled()
  })

  it('blocks a supervisor from assigning an agent to an unmanaged squad', async () => {
    mockActor('supervisor')

    const response = await POST(makeRequest({
      email: 'agent@example.com',
      password: 'Temp1234!',
      fullName: 'Agente Novo',
      role: 'agent',
      squadIds: ['squad-jaguar'],
    }))

    expect(response.status).toBe(403)
    expect(response._data).toMatchObject({ error: 'Sem permissao para vincular um ou mais squads' })
    expect(mockCreateUser).not.toHaveBeenCalled()
  })
})