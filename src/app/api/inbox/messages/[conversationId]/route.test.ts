import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((body, init) => ({ _data: body, status: init?.status ?? 200 })),
  },
}))

vi.mock('server-only', () => ({}))

const mockGetUser = vi.fn()
const mockAdminFrom = vi.fn()
const mockCanUseAgentInboxApi = vi.fn((_role: unknown) => true)
const mockResolveAppRole = vi.fn((_role: unknown) => 'agent')
const mockUserHasConversationAccess = vi.fn((
  _supabase: unknown,
  _userId: unknown,
  _conversationId: unknown,
  _role: unknown,
  _userEmail: unknown
) => Promise.resolve(true))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockGetUser },
      from: mockAdminFrom,
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
  })),
}))

vi.mock('@/lib/auth/roles', () => ({
  canUseAgentInboxApi: (role: unknown) => mockCanUseAgentInboxApi(role),
  resolveAppRole: (role: unknown) => mockResolveAppRole(role),
}))

vi.mock('@/lib/auth/squad-access', () => ({
  userHasConversationAccess: (
    supabase: unknown,
    userId: unknown,
    conversationId: unknown,
    role: unknown,
    userEmail: unknown
  ) => mockUserHasConversationAccess(supabase, userId, conversationId, role, userEmail),
}))

type QueryState = {
  eqs: Array<[string, unknown]>
  ins: Array<[string, unknown[]]>
  lt?: [string, unknown]
  limitValue?: number
}

function createAwaitableQuery(
  resolver: (state: QueryState) => { data: unknown; error: unknown } | Promise<{ data: unknown; error: unknown }>
) {
  const state: QueryState = {
    eqs: [],
    ins: [],
  }

  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      state.eqs.push([column, value])
      return query
    }),
    in: vi.fn((column: string, values: unknown[]) => {
      state.ins.push([column, values])
      return query
    }),
    lt: vi.fn((column: string, value: unknown) => {
      state.lt = [column, value]
      return query
    }),
    order: vi.fn(() => query),
    limit: vi.fn((value: number) => {
      state.limitValue = value
      return query
    }),
    maybeSingle: vi.fn(async () => resolver(state)),
    single: vi.fn(async () => resolver(state)),
    then: (resolve: (value: { data: unknown; error: unknown }) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(resolver(state)).then(resolve, reject),
  }

  return query
}

function findEq(state: QueryState, column: string): unknown {
  return state.eqs.find(([candidate]) => candidate === column)?.[1]
}

function findIn(state: QueryState, column: string): unknown[] {
  return (state.ins.find(([candidate]) => candidate === column)?.[1] ?? []) as unknown[]
}

describe('GET /api/inbox/messages/[conversationId]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
          email: 'agent@example.com',
        },
      },
    })
  })

  it('includes older messages from closed sibling conversations when the chat is a group', async () => {
    const currentConversationId = 'conv-open'
    const closedConversationId = 'conv-closed'
    const contactId = 'contact-group'
    const supportAccountId = 'account-1'

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createAwaitableQuery((state) => {
          if (findEq(state, 'user_id')) {
            return { data: { role: 'agent' }, error: null }
          }

          return {
            data: [{ user_id: 'user-1', full_name: 'Thiago' }],
            error: null,
          }
        })
      }

      if (table === 'squad_members') {
        return createAwaitableQuery(() => ({
          data: [{ user_id: 'user-1', squad: { name: 'Monkey' } }],
          error: null,
        }))
      }

      if (table === 'contacts') {
        return createAwaitableQuery(() => ({
          data: [{ id: contactId }],
          error: null,
        }))
      }

      if (table === 'conversations') {
        return createAwaitableQuery((state) => {
          if (findEq(state, 'id') === currentConversationId) {
            return {
              data: {
                id: currentConversationId,
                squad_id: 'squad-monkey',
                contact_id: contactId,
                assigned_user_id: null,
                support_account_id: supportAccountId,
                contact: { phone: '120363405090834265-group' },
                squad: { name: 'Monkey' },
              },
              error: null,
            }
          }

          const requestedContactIds = findIn(state, 'contact_id')
          if (requestedContactIds.includes(contactId)) {
            const filteredToOpen = findEq(state, 'status') === 'open'

            return {
              data: filteredToOpen
                ? [{ id: currentConversationId }]
                : [{ id: currentConversationId }, { id: closedConversationId }],
              error: null,
            }
          }

          return { data: [], error: null }
        })
      }

      if (table === 'messages') {
        return createAwaitableQuery((state) => {
          const conversationIds = findIn(state, 'conversation_id')

          if (conversationIds.includes(currentConversationId)) {
            return {
              data: [
                {
                  id: 'msg-open-1',
                  conversation_id: currentConversationId,
                  body: '*Thiago / Monkey:*\nMensagem mais nova',
                  direction: 'outbound',
                  status: 'sent',
                  sender_name: 'Thiago / Monkey',
                  external_id: 'ext-open-1',
                  created_at: '2026-04-22T19:03:45Z',
                  media_type: null,
                  media_url: null,
                  edited_at: null,
                  edited_by: null,
                  original_body: null,
                  edit_count: 0,
                },
              ],
              error: null,
            }
          }

          if (conversationIds.includes(closedConversationId)) {
            return {
              data: [
                {
                  id: 'msg-closed-1',
                  conversation_id: closedConversationId,
                  body: 'Boa tarde',
                  direction: 'inbound',
                  status: 'received',
                  sender_name: 'Brilhante Joias',
                  external_id: 'ext-closed-1',
                  created_at: '2026-03-31T16:08:48Z',
                  media_type: null,
                  media_url: null,
                  edited_at: null,
                  edited_by: null,
                  original_body: null,
                  edit_count: 0,
                },
              ],
              error: null,
            }
          }

          return { data: [], error: null }
        })
      }

      throw new Error(`Unexpected table: ${table}`)
    })

    const { GET } = await import('./route')

    const response = await GET(
      { url: `http://localhost/api/inbox/messages/${currentConversationId}` } as Request,
      { params: Promise.resolve({ conversationId: currentConversationId }) }
    )

    expect(response.status).toBe(200)
    expect(response._data).toHaveLength(2)
    expect(response._data.map((message: { id: string }) => message.id)).toEqual([
      'msg-closed-1',
      'msg-open-1',
    ])
  }, 45000)
})
