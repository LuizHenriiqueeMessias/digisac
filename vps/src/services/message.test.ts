import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ZApiMessagePayload } from '../types/zapi.js'

// Mock uploadMediaFromUrl
const mockUploadMediaFromUrl = vi.fn()
vi.mock('./mediaUpload.js', () => ({
  uploadMediaFromUrl: (...args: unknown[]) => mockUploadMediaFromUrl(...args),
}))

const mockResolveSlaAlert = vi.fn()
vi.mock('./sla.js', () => ({
  resolveSlaAlert: (...args: unknown[]) => mockResolveSlaAlert(...args),
}))

const mockResolveSlaGroupFollowups = vi.fn()
vi.mock('./slaGroupFollowup.js', () => ({
  isSlaGroupFollowupEnabled: () => process.env.ENABLE_SLA_GROUP_FOLLOWUPS === 'true',
  resolveSlaGroupFollowups: (...args: unknown[]) => mockResolveSlaGroupFollowups(...args),
}))

// Mock supabaseAdmin
const mockFrom = vi.fn()
const mockRpc = vi.fn()
const mockChannel = vi.fn()
const mockRemoveChannel = vi.fn()
const mockFetch = vi.fn()

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
    channel: (...args: unknown[]) => mockChannel(...args),
    removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
  },
}))

// Helper: full ZApiMessagePayload with sensible defaults (text-only)
function makePayload(overrides: Partial<ZApiMessagePayload> = {}): ZApiMessagePayload {
  return {
    instanceId: 'inst-1',
    messageId: 'msg-1',
    phone: '120363123456@g.us',
    connectedPhone: '5511999999999',
    senderName: 'Test User',
    fromMe: false,
    isGroup: true,
    type: 'ReceivedCallback',
    text: { message: 'Hello' },
    momment: 1700000000000,
    status: 'RECEIVED',
    chatName: 'Test Group',
    broadcast: false,
    isEdit: false,
    isStatusReply: false,
    waitingMessage: false,
    ...overrides,
  }
}

// Conversation mock object returned from DB
const MOCK_CONVERSATION = { id: 'conv-abc', squad_id: 'squad-1' }
const MOCK_CONTACT = { id: 'contact-xyz', default_squad_id: 'squad-1' }

function makeStoredMessage(
  overrides: Partial<{
    id: string
    conversation_id: string
    body: string
    direction: string
    status: string
    sender_name: string | null
    external_id: string | null
    created_at: string
    media_type: string | null
    media_url: string | null
    edited_at: string | null
    edited_by: string | null
    original_body: string | null
    edit_count: number | null
  }> = {}
) {
  return {
    id: 'db-msg-1',
    conversation_id: MOCK_CONVERSATION.id,
    body: 'Hello',
    direction: 'inbound',
    status: 'delivered',
    sender_name: 'Test User',
    external_id: 'msg-1',
    created_at: '2023-11-14T22:13:20.000Z',
    media_type: null,
    media_url: null,
    edited_at: null,
    edited_by: null,
    original_body: null,
    edit_count: null,
    ...overrides,
  }
}

function makeMessagesBuilder(
  onUpsert?: (data: unknown) => void,
  result = makeStoredMessage(),
  existing: ReturnType<typeof makeStoredMessage> | null = null
) {
  const filters: Record<string, unknown> = {}
  const insertBuilder = {
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: result, error: null }),
  }

  const builder = {
    upsert: vi.fn().mockImplementation((data: unknown) => {
      onUpsert?.(data)
      return insertBuilder
    }),
    insert: vi.fn().mockImplementation((data: unknown) => {
      onUpsert?.(data)
      return insertBuilder
    }),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockImplementation((column: string, value: unknown) => {
      filters[column] = value
      return builder
    }),
    is: vi.fn().mockImplementation((column: string, value: unknown) => {
      filters[column] = value
      return builder
    }),
    maybeSingle: vi.fn().mockImplementation(async () => {
      if (existing && filters.external_id === existing.external_id) {
        return { data: existing, error: null }
      }

      if (
        existing &&
        filters.conversation_id === existing.conversation_id &&
        filters.direction === existing.direction &&
        filters.body === existing.body &&
        filters.created_at === existing.created_at &&
        filters.media_type === existing.media_type &&
        filters.media_url === existing.media_url
      ) {
        return { data: existing, error: null }
      }

      return { data: null, error: null }
    }),
    single: vi.fn().mockResolvedValue({ data: result, error: null }),
  }

  return builder
}

function findContactUpsertByPhone(captured: unknown, phone: string) {
  if (Array.isArray(captured)) {
    return captured.find(
      (entry): entry is { phone: string; name?: string; avatar_url?: string | null } =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        'phone' in entry &&
        entry.phone === phone
    ) ?? null
  }

  if (captured && typeof captured === 'object' && 'phone' in captured && captured.phone === phone) {
    return captured
  }

  return null
}

// Setup mockFrom to simulate full DB interactions for processInboundMessage
function setupMocks() {
  mockRpc.mockResolvedValue({ error: null })
  mockChannel.mockReturnValue({ send: vi.fn().mockResolvedValue({}) })
  mockRemoveChannel.mockResolvedValue({})

  mockFrom.mockImplementation((table: string) => {
    if (table === 'contacts') {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
        upsert: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    }
    if (table === 'conversations') {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
        insert: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    }
    if (table === 'messages') {
      return makeMessagesBuilder()
    }
    if (table === 'squad_members') {
      return {
        select: vi.fn().mockResolvedValue({ data: [], error: null }),
      }
    }
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    }
  })
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  process.env.ZAPI_INSTANCE_ID = 'test-instance'
  process.env.ZAPI_TOKEN = 'test-token'
  process.env.ZAPI_CLIENT_TOKEN = 'test-client-token'
  delete process.env.ENABLE_SLA_GROUP_FOLLOWUPS
  vi.stubGlobal('fetch', mockFetch)
  mockResolveSlaAlert.mockResolvedValue(undefined)
  mockResolveSlaGroupFollowups.mockResolvedValue(undefined)
  mockFetch.mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue({
      isGroup: true,
      name: null,
      profileThumbnail: null,
    }),
  })
  setupMocks()
})

describe('resolveZapiMomentCreatedAt', () => {
  it('keeps millisecond Z-API moments exactly', async () => {
    const { resolveZapiMomentCreatedAt } = await import('./message.js')

    expect(
      resolveZapiMomentCreatedAt(Date.parse('2026-04-11T23:30:00.000-03:00'))
    ).toBe('2026-04-12T02:30:00.000Z')
  })

  it('accepts second-based Z-API moments without shifting to 1970', async () => {
    const { resolveZapiMomentCreatedAt } = await import('./message.js')

    expect(
      resolveZapiMomentCreatedAt(
        Math.floor(Date.parse('2026-04-11T23:30:00.000-03:00') / 1000)
      )
    ).toBe('2026-04-12T02:30:00.000Z')
  })

  it('falls back to processing time for invalid or future moments', async () => {
    const { resolveZapiMomentCreatedAt } = await import('./message.js')
    const now = Date.parse('2026-04-15T12:00:00.000Z')

    expect(resolveZapiMomentCreatedAt(0, now)).toBe('2026-04-15T12:00:00.000Z')
    expect(resolveZapiMomentCreatedAt(Date.parse('2026-04-15T14:00:01.000Z'), now)).toBe(
      '2026-04-15T12:00:00.000Z'
    )
  })
})

describe('processInboundMessage', () => {
  it('keeps group replies inbound when the client name matches a squad member', async () => {
    let insertedMessage: unknown = null
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            insertedMessage = data
          },
          makeStoredMessage({
            direction: 'inbound',
            sender_name: 'Lucas Rosa',
          })
        )
      }

      if (table === 'squad_members') {
        return {
          select: vi.fn().mockResolvedValue({
            data: [
              {
                squad_id: MOCK_CONVERSATION.squad_id,
                profiles: { full_name: 'Lucas Rosa' },
              },
            ],
            error: null,
          }),
        }
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({ senderName: 'Lucas Rosa' }))

    expect(insertedMessage).toMatchObject({
      direction: 'inbound',
      sender_name: 'Lucas Rosa',
    })
    expect(mockRpc).toHaveBeenCalledWith('increment_unread', { conv_id: MOCK_CONVERSATION.id })
    expect(conversationUpdates).toContainEqual({ last_inbound_at: '2023-11-14T22:13:20.000Z' })
    expect(mockResolveSlaAlert).not.toHaveBeenCalled()
  }, 10000)

  it('keeps app-authored group echoes outbound when the body prefix belongs to the squad', async () => {
    let insertedMessage: unknown = null
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            insertedMessage = data
          },
          makeStoredMessage({
            direction: 'outbound',
            body: '*Yuri Rosa / TikTok:* Bom dia pessoal, tudo bem?',
            sender_name: 'Elevate Ecom',
          })
        )
      }

      if (table === 'squad_members') {
        return {
          select: vi.fn().mockResolvedValue({
            data: [
              {
                squad_id: MOCK_CONVERSATION.squad_id,
                profiles: { full_name: 'Yuri Rosa' },
              },
            ],
            error: null,
          }),
        }
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({
      senderName: 'Elevate Ecom',
      text: { message: '*Yuri Rosa / TikTok:* Bom dia pessoal, tudo bem?' },
    }))

    expect(insertedMessage).toMatchObject({
      direction: 'outbound',
      sender_name: 'Elevate Ecom',
      body: '*Yuri Rosa / TikTok:* Bom dia pessoal, tudo bem?',
    })
    expect(mockRpc).not.toHaveBeenCalledWith('increment_unread', expect.anything())
    expect(conversationUpdates).toContainEqual({ last_outbound_at: '2023-11-14T22:13:20.000Z' })
    expect(mockResolveSlaAlert).toHaveBeenCalledWith(MOCK_CONVERSATION.id, MOCK_CONVERSATION.squad_id)
  }, 10000)

  it('updates the existing inbound row when a webhook edit arrives for the same message id', async () => {
    const messageUpdates: Array<{ id: unknown; data: unknown }> = []
    const existingMessage = makeStoredMessage({
      id: 'db-msg-editable',
      external_id: 'msg-edit-1',
      direction: 'inbound',
      sender_name: 'Pietra | Marketplace',
      body: 'Boa tarde! Sabem me re4spop',
      created_at: '2026-04-23T17:05:26.000Z',
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const selectBuilder = {
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return selectBuilder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return selectBuilder
          }),
          neq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[`neq:${column}`] = value
            return selectBuilder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === existingMessage.external_id) {
              return { data: existingMessage, error: null }
            }

            return { data: null, error: null }
          }),
          then: (onFulfilled: (value: { data: unknown[]; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected),
        }

        return {
          select: vi.fn().mockReturnValue(selectBuilder),
          update: vi.fn().mockImplementation((data: unknown) => ({
            eq: vi.fn().mockImplementation(async (column: string, value: unknown) => {
              if (column === 'id') {
                messageUpdates.push({ id: value, data })
              }

              return { error: null }
            }),
          })),
          insert: vi.fn(),
          upsert: vi.fn(),
        }
      }

      if (table === 'squad_members') {
        return {
          select: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({
      messageId: 'msg-edit-1',
      senderName: 'Pietra | Marketplace',
      text: { message: 'Boa tarde! Sabem me responder se teria como fazer cadastro em massa?' },
      momment: Date.parse('2026-04-23T17:05:26.000Z'),
      isEdit: true,
    }))

    expect(messageUpdates).toContainEqual({
      id: 'db-msg-editable',
      data: expect.objectContaining({
        body: 'Boa tarde! Sabem me responder se teria como fazer cadastro em massa?',
        edited_at: '2026-04-23T17:05:26.000Z',
        edited_by: null,
        original_body: 'Boa tarde! Sabem me re4spop',
        edit_count: 1,
      }),
    })
    expect(mockRpc).not.toHaveBeenCalledWith('increment_unread', expect.anything())
    expect(mockResolveSlaAlert).not.toHaveBeenCalled()
  }, 10000)

  it('keeps a client message inbound when the name matches a member from another squad', async () => {
    let insertedMessage: unknown = null
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            insertedMessage = data
          },
          makeStoredMessage({
            direction: 'inbound',
            sender_name: 'Mateus',
          })
        )
      }

      if (table === 'squad_members') {
        return {
          select: vi.fn().mockResolvedValue({
            data: [
              {
                squad_id: 'other-squad',
                profiles: { full_name: 'Mateus' },
              },
            ],
            error: null,
          }),
        }
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({ senderName: 'Mateus', text: { message: 'Boaaaaaa tarde. Tudo certo?' } }))

    expect(insertedMessage).toMatchObject({
      direction: 'inbound',
      sender_name: 'Mateus',
      body: 'Boaaaaaa tarde. Tudo certo?',
    })
    expect(mockRpc).toHaveBeenCalledWith('increment_unread', { conv_id: MOCK_CONVERSATION.id })
    expect(conversationUpdates).toContainEqual({ last_inbound_at: '2023-11-14T22:13:20.000Z' })
    expect(mockResolveSlaAlert).not.toHaveBeenCalled()
  }, 10000)

  it('uses the configured fallback squad when an unlinked group opens a new conversation', async () => {
    process.env.DEFAULT_SQUAD_ID = 'triage-squad'

    let insertedConversation: unknown = null

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactRow = { id: 'contact-unlinked', default_squad_id: null, name: 'Grupo', avatar_url: null }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contactRow, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { id: 'conv-new', squad_id: 'triage-squad' }, error: null }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedConversation = data
            return insertBuilder
          }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder()
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({ phone: '120363400000000000@g.us' }))

    expect(insertedConversation).toMatchObject({
      contact_id: 'contact-unlinked',
      squad_id: 'triage-squad',
      status: 'open',
    })
    expect(mockChannel).toHaveBeenCalledWith('squad:triage-squad')
  }, 10000)

  it('syncs an existing open conversation to the explicit group squad before publishing', async () => {
    const syncedSquadId = 'squad-explicit'
    const originalConversation = { id: 'conv-legacy', squad_id: 'squad-old' }
    const syncedConversation = { id: 'conv-legacy', squad_id: syncedSquadId }
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactRow = { id: 'contact-linked', default_squad_id: syncedSquadId, name: 'Grupo', avatar_url: null }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contactRow, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: syncedConversation, error: null }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: originalConversation, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: syncedConversation, error: null }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder()
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(makePayload({ phone: '120363411111111111@g.us' }))

    expect(conversationUpdates).toContainEqual({ squad_id: syncedSquadId })
    expect(mockChannel).toHaveBeenCalledWith(`squad:${syncedSquadId}`)
  })

  it('stores semantic group name and authoritative chat thumbnail instead of trusting webhook groupPic', async () => {
    const metadataAvatar = 'https://cdn.example.com/group-thumbnail.png'
    const capturedContactUpsertArg: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'ThaBeauty - Shopee',
        profileThumbnail: metadataAvatar,
      }),
    })

    const payload = makePayload({
      phone: '12036340949485731@g.us',
      chatName: undefined,
      groupName: 'ThaBeauty - Shopee',
      groupPic: 'https://cdn.example.com/member-photo-mistaken-as-group.png',
      senderPhoto: 'https://cdn.example.com/person.png',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'ThaBeauty - Shopee',
      avatar_url: metadataAvatar,
    })
  })

  it('does not use senderPhoto as a group avatar fallback when the webhook omits groupPic', async () => {
    const capturedContactUpsertArg: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const payload = makePayload({
      phone: '12036340949485731@g.us',
      groupName: 'Grupo com Avatar',
      groupPic: undefined,
      senderPhoto: 'https://cdn.example.com/fallback-group.png',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo com Avatar',
      avatar_url: null,
    })
  })

  it('does not trust webhook groupPic for groups when chat metadata is unavailable', async () => {
    const capturedContactUpsertArg: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: false,
      json: vi.fn().mockResolvedValue({}),
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const payload = makePayload({
      phone: '12036340949485731-group',
      groupName: 'Grupo confiavel',
      groupPic: 'https://cdn.example.com/misleading-last-speaker.png',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo confiavel',
      avatar_url: null,
    })
  })

  it('does not use chatPhoto/chatImage as a group avatar fallback when groupPic is missing', async () => {
    const capturedContactUpsertArg: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'Grupo estavel',
        profileThumbnail: null,
      }),
    })

    const payload = makePayload({
      phone: '12036340949485731-group',
      groupName: 'Grupo estavel',
      groupPic: undefined,
      chatPhoto: 'https://cdn.example.com/member-chat-photo.png',
      chatImage: 'https://cdn.example.com/member-chat-image.png',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo estavel',
      avatar_url: null,
    })
  })

  it('uses chats metadata thumbnail as the authoritative group avatar when groupPic is missing', async () => {
    const capturedContactUpsertArg: unknown[] = []
    const metadataAvatar = 'https://cdn.example.com/group-thumbnail.png'

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'Grupo com thumbnail',
        profileThumbnail: metadataAvatar,
      }),
    })

    const payload = makePayload({
      phone: '12036340949485731-group',
      groupName: 'Grupo com thumbnail',
      groupPic: undefined,
      chatPhoto: 'https://cdn.example.com/member-chat-photo.png',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo com thumbnail',
      avatar_url: metadataAvatar,
    })
  })

  it('falls back to a generic label when the webhook only has the group id', async () => {
    const capturedContactUpsertArg: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder()
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const payload = makePayload({
      phone: '12036340949485731@g.us',
      chatName: '12036340949485731-group',
      groupName: undefined,
      groupPic: undefined,
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(findContactUpsertByPhone(capturedContactUpsertArg, '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo',
      avatar_url: null,
    })
  })

  it('skips inbound webhook rows that have neither body nor media', async () => {
    const messagesBuilder = makeMessagesBuilder()
    const messagesUpsertSpy = messagesBuilder.upsert

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return messagesBuilder
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const payload = makePayload({
      text: { message: '' },
      senderName: '',
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(messagesUpsertSpy).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('image payload: calls uploadMediaFromUrl and inserts row with media_type=image and media_url set', async () => {
    const imageUrl = 'https://z-api.io/tmp/img.jpg'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-1.jpeg'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      text: undefined,
      image: { imageUrl, mimeType: 'image/jpeg', caption: 'Look at this' },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            capturedUpsertArg = data
          },
          makeStoredMessage({
            id: 'db-msg-2',
            external_id: 'msg-2',
            body: '',
            media_type: 'audio',
            media_url: mockPublicUrl,
          })
        )
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    // uploadMediaFromUrl must be called with the imageUrl
    expect(mockUploadMediaFromUrl).toHaveBeenCalledWith(
      imageUrl,
      expect.stringContaining('msg-1'),
      'image/jpeg'
    )

    // upsert must include media_type: 'image' and media_url set
    expect(capturedUpsertArg).toMatchObject({
      media_type: 'image',
      media_url: mockPublicUrl,
    })
  })

  it('document payload: stores Office documents with the real file extension', async () => {
    const documentUrl = 'https://z-api.io/tmp/document'
    const mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-doc.docx'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      messageId: 'msg-doc',
      text: undefined,
      document: {
        documentUrl,
        fileName: 'relatorio.docx',
        mimeType,
      },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            capturedUpsertArg = data
          },
          makeStoredMessage({
            id: 'db-msg-doc',
            external_id: 'msg-doc',
            body: 'relatorio.docx',
            media_type: 'document',
            media_url: mockPublicUrl,
          })
        )
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(mockUploadMediaFromUrl).toHaveBeenCalledWith(
      documentUrl,
      'conv-abc/msg-doc.docx',
      mimeType
    )
    expect(capturedUpsertArg).toMatchObject({
      body: 'relatorio.docx',
      media_type: 'document',
      media_url: mockPublicUrl,
    })
  })

  it('audio payload: calls uploadMediaFromUrl and inserts row with media_type=audio', async () => {
    const audioUrl = 'https://z-api.io/tmp/audio.ogg'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-2.ogg'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      messageId: 'msg-2',
      text: undefined,
      audio: { audioUrl, ptt: true },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            capturedUpsertArg = data
          },
          makeStoredMessage({
            id: 'db-msg-3',
            external_id: 'msg-3',
            body: '',
            media_type: 'sticker',
            media_url: mockPublicUrl,
          })
        )
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    // uploadMediaFromUrl must be called with the audioUrl
    expect(mockUploadMediaFromUrl).toHaveBeenCalledWith(
      audioUrl,
      expect.stringContaining('msg-2'),
      'audio/ogg; codecs=opus'
    )

    // upsert must include media_type: 'audio'
    expect(capturedUpsertArg).toMatchObject({
      media_type: 'audio',
      media_url: mockPublicUrl,
    })
  })

  it('video payload: uploads video media and stores caption with media_type=video', async () => {
    const videoUrl = 'https://z-api.io/tmp/video.mp4'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-video.mp4'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      messageId: 'msg-video',
      text: undefined,
      video: { videoUrl, mimeType: 'video/mp4', caption: 'Podem ajustar o preco?' },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            capturedUpsertArg = data
          },
          makeStoredMessage({
            id: 'db-msg-video',
            external_id: 'msg-video',
            body: 'Podem ajustar o preco?',
            media_type: 'video',
            media_url: mockPublicUrl,
          })
        )
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(mockUploadMediaFromUrl).toHaveBeenCalledWith(
      videoUrl,
      expect.stringContaining('msg-video'),
      'video/mp4'
    )

    expect(capturedUpsertArg).toMatchObject({
      body: 'Podem ajustar o preco?',
      media_type: 'video',
      media_url: mockPublicUrl,
    })
  })

  it('sticker payload: uploads sticker media and stores media_type=sticker', async () => {
    const stickerUrl = 'https://z-api.io/tmp/sticker.webp'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-3.webp'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      messageId: 'msg-3',
      text: undefined,
      sticker: { stickerUrl, mimeType: 'image/webp' },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder(
          (data) => {
            capturedUpsertArg = data
          },
          makeStoredMessage({
            body: 'Look at this',
            media_type: 'image',
            media_url: mockPublicUrl,
          })
        )
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(mockUploadMediaFromUrl).toHaveBeenCalledWith(
      stickerUrl,
      expect.stringContaining('msg-3'),
      'image/webp'
    )

    expect(capturedUpsertArg).toMatchObject({
      media_type: 'sticker',
      media_url: mockPublicUrl,
      body: '',
    })
  })

  it('falls back to image storage when the database still rejects sticker media_type', async () => {
    const stickerUrl = 'https://z-api.io/tmp/sticker.webp'
    const mockPublicUrl = 'https://supabase.co/storage/v1/object/public/media/conv-abc/msg-3.webp'
    mockUploadMediaFromUrl.mockResolvedValue(mockPublicUrl)

    const payload = makePayload({
      messageId: 'msg-sticker-fallback',
      text: undefined,
      sticker: { stickerUrl, mimeType: 'image/webp' },
    })

    const capturedUpserts: unknown[] = []
    const filters: Record<string, unknown> = {}
    const messagesBuilder = {
      upsert: vi.fn().mockImplementation((data: unknown) => {
        capturedUpserts.push(data)
        return messagesBuilder
      }),
      insert: vi.fn().mockImplementation((data: unknown) => {
        capturedUpserts.push(data)
        return messagesBuilder
      }),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockImplementation((column: string, value: unknown) => {
        filters[column] = value
        return messagesBuilder
      }),
      is: vi.fn().mockImplementation((column: string, value: unknown) => {
        filters[column] = value
        return messagesBuilder
      }),
      maybeSingle: vi.fn().mockImplementation(async () => {
        if (filters.external_id === 'msg-sticker-fallback') {
          return { data: null, error: null }
        }

        if (filters.conversation_id === MOCK_CONVERSATION.id) {
          return { data: null, error: null }
        }

        return { data: null, error: null }
      }),
      single: vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: {
            code: '23514',
            message:
              'new row for relation "messages" violates check constraint "messages_media_type_check"',
          },
        })
        .mockResolvedValueOnce({
          data: makeStoredMessage({
            id: 'db-msg-sticker-fallback',
            external_id: 'msg-sticker-fallback',
            body: '[[_sticker_]]',
            media_type: 'image',
            media_url: mockPublicUrl,
          }),
          error: null,
        }),
    }

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return messagesBuilder
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpserts).toHaveLength(2)
    expect(capturedUpserts[0]).toMatchObject({
      media_type: 'sticker',
      body: '',
    })
    expect(capturedUpserts[1]).toMatchObject({
      media_type: 'image',
      body: '[[_sticker_]]',
    })
  })

  it('text-only payload: does NOT call uploadMediaFromUrl, inserts with media_type=null and media_url=null', async () => {
    const payload = makePayload({
      text: { message: 'Hello world' },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    // uploadMediaFromUrl must NOT be called
    expect(mockUploadMediaFromUrl).not.toHaveBeenCalled()

    // upsert must include media_type: null and media_url: null
    expect(capturedUpsertArg).toMatchObject({
      media_type: null,
      media_url: null,
      body: 'Hello world',
    })
  })

  it('prefers alternate text fields when the primary text payload degrades to question marks', async () => {
    const payload = makePayload({
      text: { message: '????????' },
      body: '🙏🏼🙏🏼',
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      body: '🙏🏼🙏🏼',
      media_type: null,
    })
  })
  it('stores inbound replies using the quoted format rendered by the chat UI', async () => {
    const payload = makePayload({
      text: undefined,
      extendedTextMessage: {
        text: 'Tudo certo, vou verificar',
        contextInfo: {
          participant: '5511999999999@s.whatsapp.net',
          quotedMessage: {
            conversation: 'Pode ver isso para mim?',
          },
        },
      },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      body: '*Respondendo a Voce:*\n> Pode ver isso para mim?\n\nTudo certo, vou verificar',
      media_type: null,
    })
  })

  it('stores inbound replies from Z-API quotedMsg body instead of a generic placeholder', async () => {
    const payload = makePayload({
      text: { message: 'Sim, podemos' },
      quotedMsg: {
        body: 'Bom dia pessoal! Aqui esta o relatorio consolidado.',
        senderName: 'Mateus',
      },
    } as Partial<ZApiMessagePayload>)

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      body: '*Respondendo a Mateus:*\n> Bom dia pessoal! Aqui esta o relatorio consolidado.\n\nSim, podemos',
      media_type: null,
    })
  })

  it('stores inbound replies from Z-API referenceMessageId using the referenced message', async () => {
    const payload = makePayload({
      messageId: 'msg-reply',
      referenceMessageId: 'msg-original',
      text: { message: 'Quem vai ficar no seu lugar com a conta da shopee?' },
    })
    const referencedMessage = makeStoredMessage({
      id: 'db-original',
      conversation_id: MOCK_CONVERSATION.id,
      body: '*Mateus / Black Panther:*\nEu entendo o seu ponto e estou acompanhando.',
      direction: 'outbound',
      sender_name: 'Mateus / Black Panther',
      external_id: 'msg-original',
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        }, makeStoredMessage({ external_id: 'msg-reply' }), referencedMessage)
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      body: '*Respondendo a Voce:*\n> Eu entendo o seu ponto e estou acompanhando.\n\nQuem vai ficar no seu lugar com a conta da shopee?',
      media_type: null,
    })
  })

  it('stores inbound replies to quoted view-once photos with a resolved media label', async () => {
    const payload = makePayload({
      text: undefined,
      extendedTextMessage: {
        text: 'O brabo',
        contextInfo: {
          participant: '5511999999999@s.whatsapp.net',
          quotedMessage: {
            viewOnceMessage: {
              message: {
                imageMessage: {},
              },
            },
          },
        },
      },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      body: '*Respondendo a Voce:*\n> Imagem\n\nO brabo',
      media_type: null,
    })
  })

  it('persists inbound view-once images as regular image media for the inbox renderer', async () => {
    mockUploadMediaFromUrl.mockResolvedValue('https://example.com/storage/view-once-photo.jpg')

    const payload = makePayload({
      text: undefined,
      viewOnceMessageV2: {
        message: {
          imageMessage: {
            imageUrl: 'https://example.com/wa/view-once-photo.jpg',
            mimeType: 'image/jpeg',
          },
        },
      },
    })

    let capturedUpsertArg: unknown = null
    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          upsert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          single: vi.fn().mockResolvedValue({ data: MOCK_CONTACT, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: MOCK_CONVERSATION, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          capturedUpsertArg = data
        })
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(payload)

    expect(capturedUpsertArg).toMatchObject({
      media_type: 'image',
      media_url: 'https://example.com/storage/view-once-photo.jpg',
      body: '',
    })
  })

  it('ignores delivery callbacks routed through the message webhook', async () => {
    const { processWebhookMessage } = await import('./message.js')

    await processWebhookMessage(
      makePayload({
        fromMe: true,
        type: 'DeliveryCallback',
        text: undefined,
        message: undefined,
        body: undefined,
      })
    )

    expect(
      mockFrom.mock.calls.some(([table]) =>
        table === 'contacts' ||
        table === 'conversations' ||
        table === 'messages'
      )
    ).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('normalizes outbound group webhooks flagged with isGroup even when Z-API sends bare numeric phone', async () => {
    process.env.DEFAULT_SQUAD_ID = 'squad-monkey'

    const outboundGroupPayload = makePayload({
      messageId: 'msg-outbound-group-numeric',
      phone: '120363420140630075',
      isGroup: true,
      fromMe: true,
      senderName: 'CodeHub / TI',
      chatName: '120363420140630075',
      groupName: undefined,
      text: { message: 'Teste no grupo oficial' },
    })

    const upsertedContacts: unknown[] = []
    const insertedConversations: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/chats/120363420140630075-group')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: true,
            name: 'Monkey - Elevate',
            profileThumbnail: 'https://pps.whatsapp.net/group-monkey.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({
          isGroup: true,
          name: 'Monkey - Elevate',
          profileThumbnail: null,
        }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.phone === '120363420140630075-group') {
              return { data: null, error: null }
            }

            return { data: null, error: null }
          }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            upsertedContacts.push(data)
            return builder
          }),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-monkey-official',
              phone: '120363420140630075-group',
              default_squad_id: 'squad-monkey',
              name: 'Monkey - Elevate',
              avatar_url: 'https://pps.whatsapp.net/group-monkey.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'conv-monkey-official', squad_id: 'squad-monkey', contact_id: 'contact-monkey-official' },
            error: null,
          }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedConversations.push(data)
            return insertBuilder
          }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder()
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundGroupPayload)

    expect(findContactUpsertByPhone(upsertedContacts[0], '120363420140630075-group')).toMatchObject({
      phone: '120363420140630075-group',
      name: 'Monkey - Elevate',
      avatar_url: 'https://pps.whatsapp.net/group-monkey.jpg',
    })
    expect(insertedConversations[0]).toMatchObject({
      contact_id: 'contact-monkey-official',
      squad_id: 'squad-monkey',
      status: 'open',
    })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-monkey')
  })

  it('does not persist outbound group webhook echoes into every linked squad conversation', async () => {
    process.env.DEFAULT_SQUAD_ID = 'squad-monkey'

    const outboundGroupPayload = makePayload({
      messageId: 'msg-outbound-shared-group',
      phone: '120363420140630075',
      isGroup: true,
      fromMe: true,
      senderName: 'Milena',
      chatName: 'Monkey - Elevate',
      groupName: 'Monkey - Elevate',
      text: { message: '*Milena / Judá:* Bom dia' },
    })

    const insertedMessages: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'Monkey - Elevate',
        profileThumbnail: 'https://pps.whatsapp.net/group-monkey.jpg',
      }),
    } as unknown as Response)

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({
            data: [{ id: 'contact-monkey-official' }],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-monkey-official',
              phone: '120363420140630075-group',
              default_squad_id: 'squad-monkey',
              name: 'Monkey - Elevate',
              avatar_url: 'https://pps.whatsapp.net/group-monkey.jpg',
            },
            error: null,
          }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-monkey-official',
              phone: '120363420140630075-group',
              default_squad_id: 'squad-monkey',
              name: 'Monkey - Elevate',
              avatar_url: 'https://pps.whatsapp.net/group-monkey.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => {
            if (filters.status === 'open') {
              return {
                data: [
                  { id: 'conv-monkey', squad_id: 'squad-monkey', contact_id: 'contact-monkey-official' },
                  { id: 'conv-black-panther', squad_id: 'squad-black-panther', contact_id: 'contact-monkey-official' },
                ],
                error: null,
              }
            }

            return { data: [], error: null }
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'conv-new', squad_id: 'squad-monkey', contact_id: 'contact-monkey-official' },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          insertedMessages.push(data)
        })
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundGroupPayload)

    expect(insertedMessages).toHaveLength(1)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-monkey',
      direction: 'outbound',
    })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-monkey')
    expect(mockChannel).not.toHaveBeenCalledWith('squad:squad-black-panther')
  })

  it('creates a contact and open conversation for a direct message sent from the connected phone', async () => {
    process.env.DEFAULT_SQUAD_ID = 'triage-squad'

    const directPayload = makePayload({
      messageId: 'msg-outbound-phone',
      phone: '5511912345678',
      isGroup: false,
      fromMe: true,
      senderName: 'Cliente Novo',
      chatName: 'Cliente Novo',
      text: { message: 'Oi, falei pelo celular' },
    })

    const upsertedContacts: unknown[] = []
    const insertedConversations: unknown[] = []
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []
    const storedMessage = makeStoredMessage({
      id: 'db-msg-outbound-phone',
      conversation_id: 'conv-direct-new',
      external_id: 'msg-outbound-phone',
      direction: 'outbound',
      body: 'Oi, falei pelo celular',
      sender_name: null,
      media_type: null,
      media_url: null,
    })

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511912345678')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-direct.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511912345678')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Cliente Novo',
            profileThumbnail: 'https://pps.whatsapp.net/contact-direct.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Cliente Novo', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            upsertedContacts.push(data)
            return builder
          }),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-direct-new',
              default_squad_id: null,
              name: 'Cliente Novo',
              avatar_url: 'https://pps.whatsapp.net/contact-direct.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { id: 'conv-direct-new', squad_id: 'triage-squad' }, error: null }),
        }
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedConversations.push(data)
            return insertBuilder
          }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: storedMessage, error: null }),
        }
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-outbound-phone') {
              return { data: null, error: null }
            }
            if (filters.conversation_id === 'conv-direct-new') {
              return { data: null, error: null }
            }
            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return insertBuilder
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(directPayload)

    expect(findContactUpsertByPhone(upsertedContacts[0], '5511912345678')).toMatchObject({
      phone: '5511912345678',
      name: 'Cliente Novo',
      avatar_url: 'https://pps.whatsapp.net/contact-direct.jpg',
    })
    expect(insertedConversations).toContainEqual({
      contact_id: 'contact-direct-new',
      squad_id: 'triage-squad',
      status: 'open',
    })
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-direct-new',
      external_id: 'msg-outbound-phone',
      direction: 'outbound',
      body: 'Oi, falei pelo celular',
      sender_name: null,
    })
    expect(conversationUpdates).toContainEqual(
      expect.objectContaining({ last_outbound_at: expect.any(String) })
    )
    expect(mockResolveSlaAlert).toHaveBeenCalledWith('conv-direct-new', 'triage-squad')
    expect(mockResolveSlaGroupFollowups).not.toHaveBeenCalled()
    expect(mockChannel).toHaveBeenCalledWith('squad:triage-squad')
  })

  it('does not duplicate an outbound message already stored by the app send route', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-app-outbound',
      phone: '5511988887777',
      isGroup: false,
      fromMe: true,
      senderName: 'Cliente App',
      chatName: 'Cliente App',
      text: { message: '*Agent:* Mensagem via app' },
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-existing-outbound',
      conversation_id: 'conv-existing-direct',
      external_id: 'msg-app-outbound',
      direction: 'outbound',
      body: '*Agent:* Mensagem via app',
      sender_name: 'Agent',
      media_type: null,
      media_url: null,
    })

    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-app.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Cliente App',
            profileThumbnail: 'https://pps.whatsapp.net/contact-app.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Cliente App', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-app',
                phone: '5511988887777',
                default_squad_id: 'squad-1',
                name: 'Cliente App',
                avatar_url: 'https://pps.whatsapp.net/contact-app.jpg',
              },
            ],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-app',
              phone: '5511988887777',
              default_squad_id: 'squad-1',
              name: 'Cliente App',
              avatar_url: 'https://pps.whatsapp.net/contact-app.jpg',
            },
            error: null,
          }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-app',
              default_squad_id: 'squad-1',
              name: 'Cliente App',
              avatar_url: 'https://pps.whatsapp.net/contact-app.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-1' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-app-outbound') {
              return { data: existingOutbound, error: null }
            }

            if (filters.conversation_id === 'conv-existing-direct') {
              return { data: null, error: null }
            }

            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(conversationUpdates).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate an outbound media webhook echo when Z-API returns a different media URL', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-app-image',
      phone: '5511988887777',
      isGroup: false,
      fromMe: true,
      senderName: 'Cliente App',
      chatName: 'Cliente App',
      image: {
        imageUrl: 'https://z-api.io/tmp/msg-app-image.jpeg',
        caption: '',
        mimeType: 'image/jpeg',
      },
      momment: Date.parse('2026-04-14T13:13:53.000Z'),
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-existing-image',
      conversation_id: 'conv-existing-direct',
      external_id: 'msg-app-image',
      direction: 'outbound',
      body: 'Captura de tela 2026-04-14 101331.png',
      sender_name: 'Higor Caue / Zero',
      created_at: '2026-04-14T13:13:52.163Z',
      media_type: 'image',
      media_url: 'https://example.com/storage/outbound/app-upload.png',
    })

    mockUploadMediaFromUrl.mockResolvedValue('https://example.com/storage/webhook/msg-app-image.jpeg')

    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-app.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Cliente App',
            profileThumbnail: 'https://pps.whatsapp.net/contact-app.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Cliente App', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contact = {
          id: 'contact-app',
          phone: '5511988887777',
          default_squad_id: 'squad-1',
          name: 'Cliente App',
          avatar_url: 'https://pps.whatsapp.net/contact-app.jpg',
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [contact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: contact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-1' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-app-image') {
              return { data: existingOutbound, error: null }
            }

            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(conversationUpdates).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate an outbound @todos webhook echo when the app already saved the compact mention text', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-webhook-outbound-plain',
      phone: '5547997539380',
      isGroup: false,
      fromMe: true,
      senderName: 'Joao Miguel',
      chatName: 'Joao Miguel',
      text: { message: '@todos, Digisac ON Qualquer duvida, bug ou sugestao, por favor, nos informe' },
      momment: Date.parse('2026-04-08T16:30:03.000Z'),
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-existing-prefixed',
      conversation_id: 'conv-existing-direct',
      external_id: 'msg-app-route-outbound',
      direction: 'outbound',
      body: '*Maria Gabriela:* Todos, Digisac ON Qualquer duvida, bug ou sugestao, por favor, nos informe',
      sender_name: 'Maria Gabriela',
      created_at: '2026-04-08T16:30:00.000Z',
      media_type: null,
      media_url: null,
    })

    const insertedMessages: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-finance.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Joao Miguel',
            profileThumbnail: 'https://pps.whatsapp.net/contact-finance.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Joao Miguel', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-finance',
                phone: '5547997539380',
                default_squad_id: 'squad-fin',
                name: 'Joao Miguel',
                avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
              },
            ],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-finance',
              phone: '5547997539380',
              default_squad_id: 'squad-fin',
              name: 'Joao Miguel',
              avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
            },
            error: null,
          }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-finance',
              default_squad_id: 'squad-fin',
              name: 'Joao Miguel',
              avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-fin' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation(() => updateBuilder),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => ({
            data:
              filters.conversation_id === 'conv-existing-direct' && filters.direction === 'outbound'
                ? [existingOutbound]
                : [],
            error: null,
          })),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate a TikTok outbound group message when Z-API echoes it as inbound', async () => {
    const inboundEchoPayload = makePayload({
      messageId: 'msg-zapi-tiktok-echo',
      phone: '12036340949485731@g.us',
      isGroup: true,
      fromMe: false,
      senderName: 'Elevate Ecom',
      chatName: 'Elevate Ecom',
      groupName: 'Elevate Ecom',
      text: { message: 'Bom dia pessoal, tudo bem?' },
      momment: Date.parse('2026-04-16T16:34:05.000Z'),
    })

    const contact = {
      id: 'contact-tiktok-group',
      phone: '12036340949485731-group',
      default_squad_id: 'squad-tiktok',
      name: 'Elevate Ecom',
      avatar_url: null,
    }
    const conversation = {
      id: 'conv-tiktok',
      squad_id: 'squad-tiktok',
      contact_id: 'contact-tiktok-group',
      support_account_id: null,
    }
    const existingOutbound = makeStoredMessage({
      id: 'db-msg-yuri-tiktok',
      conversation_id: 'conv-tiktok',
      external_id: 'msg-app-yuri',
      direction: 'outbound',
      body: '*Yuri Rosa / TikTok:* Bom dia pessoal, tudo bem?',
      sender_name: 'Yuri Rosa / TikTok',
      created_at: '2026-04-16T16:34:00.000Z',
      media_type: null,
      media_url: null,
    })

    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'Elevate Ecom',
        profileThumbnail: null,
      }),
    } as unknown as Response)

    mockFrom.mockImplementation((table: string) => {
      if (table === 'support_accounts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'contacts') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          in: vi.fn().mockResolvedValue({ data: [{ id: contact.id }], error: null }),
          limit: vi.fn().mockResolvedValue({ data: [contact], error: null }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.phone === contact.phone) {
              return { data: contact, error: null }
            }

            return { data: null, error: null }
          }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contact, error: null }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'group_squad_links') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [], error: null }),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'conversations') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [conversation], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: conversation, error: null }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return {
              eq: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: conversation, error: null }),
            }
          }),
        }

        return builder
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => ({
            data:
              filters.conversation_id === 'conv-tiktok' && filters.direction === 'outbound'
                ? [existingOutbound]
                : [],
            error: null,
          })),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(inboundEchoPayload, {
      slug: 'tiktok',
      name: 'TikTok',
      instanceId: 'tiktok-instance',
      token: 'tiktok-token',
      clientToken: 'tiktok-client',
      defaultSquadId: 'squad-tiktok',
    })

    expect(insertedMessages).toHaveLength(0)
    expect(conversationUpdates).toHaveLength(0)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate an outbound webhook echo created after editing a message', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-webhook-edit-echo',
      phone: '5511988887777',
      isGroup: false,
      fromMe: true,
      senderName: 'Cliente App',
      chatName: 'Cliente App',
      text: { message: 'dfca' },
      momment: Date.parse('2026-04-16T13:52:00.000Z'),
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-edited',
      conversation_id: 'conv-existing-direct',
      external_id: 'original-whatsapp-id',
      direction: 'outbound',
      body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* dfca',
      sender_name: 'AVANTI A / TI / TRIAGEM / SEM SQUAD',
      created_at: '2026-04-16T13:40:00.000Z',
      edited_at: '2026-04-16T13:42:00.000Z',
      edited_by: 'user-1',
      original_body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* Novo Link ELEVAX',
      edit_count: 1,
      media_type: null,
      media_url: null,
    })

    const insertedMessages: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-app.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511988887777')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Cliente App',
            profileThumbnail: 'https://pps.whatsapp.net/contact-app.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Cliente App', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contact = {
          id: 'contact-app',
          phone: '5511988887777',
          default_squad_id: 'squad-1',
          name: 'Cliente App',
          avatar_url: 'https://pps.whatsapp.net/contact-app.jpg',
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [contact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: contact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-1' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => ({
            data:
              filters.conversation_id === 'conv-existing-direct' && filters.direction === 'outbound'
                ? [existingOutbound]
                : [],
            error: null,
          })),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate an outbound webhook echo when the agent prefix differs from the app display name', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-webhook-outbound-prefixed',
      phone: '5547997539380',
      isGroup: false,
      fromMe: true,
      senderName: 'Joao Miguel',
      chatName: 'Joao Miguel',
      text: { message: '*Joacir Benini - Monkey:* Boa tarde pessoal, tudo bem com voces??' },
      momment: Date.parse('2026-04-13T20:02:33.000Z'),
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-existing-different-prefix',
      conversation_id: 'conv-existing-direct',
      external_id: 'msg-app-route-outbound',
      direction: 'outbound',
      body: '*Joacir Benini - Monkey / Monkey:* Boa tarde pessoal, tudo bem com voces??',
      sender_name: 'Joacir Benini - Monkey / Monkey',
      created_at: '2026-04-13T20:02:32.000Z',
      media_type: null,
      media_url: null,
    })

    const insertedMessages: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-finance.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Joao Miguel',
            profileThumbnail: 'https://pps.whatsapp.net/contact-finance.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Joao Miguel', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contact = {
          id: 'contact-finance',
          phone: '5547997539380',
          default_squad_id: 'squad-fin',
          name: 'Joao Miguel',
          avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [contact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: contact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: contact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-fin' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation(() => updateBuilder),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => ({
            data:
              filters.conversation_id === 'conv-existing-direct' && filters.direction === 'outbound'
                ? [existingOutbound]
                : [],
            error: null,
          })),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('does not duplicate an outbound document webhook echo when Z-API returns a duplicated file extension', async () => {
    const outboundPayload = makePayload({
      messageId: 'msg-webhook-outbound-document',
      phone: '5547997539380',
      isGroup: false,
      fromMe: true,
      senderName: 'Joao Miguel',
      chatName: 'Joao Miguel',
      document: {
        documentUrl: 'https://example.com/zapi-document.docx',
        fileName: 'pentest_axoly_18032026.docx.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      momment: Date.parse('2026-04-09T14:00:21.000Z'),
    })

    const existingOutbound = makeStoredMessage({
      id: 'db-msg-existing-document',
      conversation_id: 'conv-existing-direct',
      external_id: 'msg-app-route-document',
      direction: 'outbound',
      body: 'pentest_axoly_18032026.docx',
      sender_name: 'Maria Gabriela',
      created_at: '2026-04-09T14:00:20.905Z',
      media_type: 'document',
      media_url: 'https://example.com/app-upload.docx',
    })

    const insertedMessages: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://pps.whatsapp.net/contact-finance.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5547997539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Joao Miguel',
            profileThumbnail: 'https://pps.whatsapp.net/contact-finance.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Joao Miguel', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-finance',
                phone: '5547997539380',
                default_squad_id: 'squad-fin',
                name: 'Joao Miguel',
                avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
              },
            ],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-finance',
              phone: '5547997539380',
              default_squad_id: 'squad-fin',
              name: 'Joao Miguel',
              avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
            },
            error: null,
          }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-finance',
              default_squad_id: 'squad-fin',
              name: 'Joao Miguel',
              avatar_url: 'https://pps.whatsapp.net/contact-finance.jpg',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }

        return builder
      }

      if (table === 'conversations') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-existing-direct', squad_id: 'squad-fin' },
            error: null,
          }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation(() => updateBuilder),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => ({
            data:
              filters.conversation_id === 'conv-existing-direct' && filters.direction === 'outbound'
                ? [existingOutbound]
                : [],
            error: null,
          })),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-webhook-outbound-document') {
              return { data: null, error: null }
            }

            if (
              filters.conversation_id === 'conv-existing-direct' &&
              filters.direction === 'outbound' &&
              filters.body === 'pentest_axoly_18032026.docx.docx'
            ) {
              return { data: null, error: null }
            }

            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: existingOutbound, error: null }),
            }
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(outboundPayload)

    expect(insertedMessages).toHaveLength(0)
    expect(mockChannel).not.toHaveBeenCalled()
  })

  it('reuses an existing direct contact when the inbound reply arrives without the brazilian ninth digit', async () => {
    const inboundPayload = makePayload({
      messageId: 'msg-inbound-legacy-br',
      phone: '554797539380',
      isGroup: false,
      fromMe: false,
      senderName: 'Luiz Messias',
      chatName: 'Luiz Messias',
      text: { message: 'Oi, respondi aqui' },
    })

    const contactUpdates: unknown[] = []
    const insertedConversations: unknown[] = []
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=554797539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: null }),
        } as unknown as Response
      }

      if (url.includes('/chats/554797539380')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Luiz Messias',
            profileThumbnail: null,
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Luiz Messias', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-financeiro',
              phone: '5547997539380',
              default_squad_id: 'squad-fin',
              name: 'Luiz Messias',
              avatar_url: null,
            },
            error: null,
          }),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-legacy',
                phone: '554797539380',
                default_squad_id: null,
                name: 'Luiz Messias',
                avatar_url: null,
              },
              {
                id: 'contact-financeiro',
                phone: '5547997539380',
                default_squad_id: 'squad-fin',
                name: 'Luiz Messias',
                avatar_url: null,
              },
            ],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          update: vi.fn().mockImplementation((data: unknown) => {
            contactUpdates.push(data)
            return updateBuilder
          }),
          upsert: vi.fn(() => {
            throw new Error('Should not upsert a duplicate contact')
          }),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-financeiro',
              phone: '5547997539380',
              default_squad_id: 'squad-fin',
              name: 'Luiz Messias',
              avatar_url: null,
            },
            error: null,
          }),
        }
      }

      if (table === 'conversations') {
        const listBuilder = {
          maybeSingle: vi
            .fn()
            .mockResolvedValueOnce({
              data: { id: 'conv-financeiro', squad_id: 'squad-fin' },
              error: null,
            })
            .mockResolvedValueOnce({
              data: { id: 'conv-financeiro' },
              error: null,
            }),
        }

        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnValue(listBuilder),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedConversations.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: { id: 'conv-new', squad_id: 'squad-fin' },
                error: null,
              }),
            }
          }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: makeStoredMessage({
              id: 'db-msg-inbound-legacy',
              conversation_id: 'conv-financeiro',
              external_id: 'msg-inbound-legacy-br',
              direction: 'inbound',
              body: 'Oi, respondi aqui',
              sender_name: 'Luiz Messias',
            }),
            error: null,
          }),
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-inbound-legacy-br') {
              return { data: null, error: null }
            }

            if (filters.conversation_id === 'conv-financeiro') {
              return { data: null, error: null }
            }

            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return insertBuilder
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(inboundPayload)

    expect(contactUpdates).toHaveLength(0)
    expect(insertedConversations).toHaveLength(0)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-financeiro',
      external_id: 'msg-inbound-legacy-br',
      direction: 'inbound',
      body: 'Oi, respondi aqui',
    })
    expect(conversationUpdates).toContainEqual(
      expect.objectContaining({ last_inbound_at: expect.any(String) })
    )
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-fin')
  })

  it('closes duplicate open conversations for the same contact and squad', async () => {
    process.env.DEFAULT_SQUAD_ID = 'squad-dup'

    const directPayload = makePayload({
      messageId: 'msg-dup-conv',
      phone: '5511911112222',
      isGroup: false,
      fromMe: true,
      senderName: 'Contato Duplicado',
      chatName: 'Contato Duplicado',
      text: { message: 'Mensagem teste' },
    })

    const conversationUpdates: unknown[] = []

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511911112222')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: null }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511911112222')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            isGroup: false,
            name: 'Contato Duplicado',
            profileThumbnail: null,
          }),
        } as unknown as Response
      }

      return {
        ok: true,
        json: vi.fn().mockResolvedValue({ isGroup: false, name: 'Contato Duplicado', profileThumbnail: null }),
      } as unknown as Response
    })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-dup',
                phone: '5511911112222',
                default_squad_id: 'squad-dup',
                name: 'Contato Duplicado',
                avatar_url: null,
              },
            ],
            error: null,
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          update: vi.fn().mockReturnThis(),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-dup',
              phone: '5511911112222',
              default_squad_id: 'squad-dup',
              name: 'Contato Duplicado',
              avatar_url: null,
            },
            error: null,
          }),
        }

        return builder
      }

      if (table === 'conversations') {
        const openListBuilder = {
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-keep', squad_id: 'squad-dup' },
            error: null,
          }),
        }

        const closeBuilder = {
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnValue(openListBuilder),
          insert: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'conv-old' },
            error: null,
          }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return closeBuilder
          }),
        }
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: makeStoredMessage({
              id: 'db-msg-dup',
              conversation_id: 'conv-keep',
              external_id: 'msg-dup-conv',
              direction: 'outbound',
              body: 'Mensagem teste',
              sender_name: null,
            }),
            error: null,
          }),
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockImplementation(async () => {
            if (filters.external_id === 'msg-dup-conv') {
              return { data: null, error: null }
            }

            if (filters.conversation_id === 'conv-keep') {
              return { data: null, error: null }
            }

            return { data: null, error: null }
          }),
          insert: vi.fn().mockImplementation(() => {
            return insertBuilder
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processWebhookMessage } = await import('./message.js')
    await processWebhookMessage(directPayload)

    expect(conversationUpdates).toContainEqual({ status: 'closed' })
    expect(conversationUpdates).toContainEqual(
      expect.objectContaining({ last_outbound_at: expect.any(String) })
    )
  })

  it('uses TikTok webhook group photo as fallback when chat metadata is unavailable', async () => {
    const capturedContactUpsertArg: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        error: 'NOT_FOUND',
        message: 'Unable to find matching target resource method',
      }),
    } as unknown as Response)

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const contactsBuilder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          upsert: vi.fn().mockImplementation((data: unknown) => {
            capturedContactUpsertArg.push(data)
            return contactsBuilder
          }),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-tiktok-group',
              phone: '12036340949485731-group',
              default_squad_id: 'squad-tiktok',
              name: 'Grupo TikTok 5731',
              avatar_url: 'https://cdn.example.com/tiktok-group.png',
            },
            error: null,
          }),
          update: vi.fn().mockReturnThis(),
        }
        return contactsBuilder
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { id: 'conv-tiktok', squad_id: 'squad-tiktok', contact_id: 'contact-tiktok-group' },
              error: null,
            }),
          }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder()
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(
      makePayload({
        phone: '12036340949485731-group',
        chatName: '12036340949485731-group',
        groupName: '12036340949485731-group',
        groupPic: 'https://cdn.example.com/tiktok-group.png',
      }),
      {
        slug: 'tiktok',
        name: 'TikTok',
        instanceId: 'tiktok-instance',
        token: 'tiktok-token',
        clientToken: 'tiktok-client',
        defaultSquadId: 'squad-tiktok',
      }
    )

    expect(findContactUpsertByPhone(capturedContactUpsertArg[0], '12036340949485731-group')).toMatchObject({
      phone: '12036340949485731-group',
      name: 'Grupo TikTok 5731',
      avatar_url: 'https://cdn.example.com/tiktok-group.png',
    })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-tiktok')
  })

  it('keeps the default squad group conversation open when a stale group link points elsewhere', async () => {
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        profileThumbnail: null,
      }),
    } as unknown as Response)

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const existingContact = {
          id: 'contact-foreli',
          phone: '120363420065563306-group',
          default_squad_id: 'squad-black-panther',
          name: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
          avatar_url: null,
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ id: 'contact-foreli' }], error: null }),
          limit: vi.fn().mockResolvedValue({ data: [existingContact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return builder
      }

      if (table === 'group_squad_links') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ squad_id: 'squad-monkey' }], error: null }),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'conversations') {
        const openConversations = [
          {
            id: 'conv-black-panther',
            squad_id: 'squad-black-panther',
            contact_id: 'contact-foreli',
          },
        ]

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: openConversations, error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
          insert: vi.fn().mockImplementation(() => {
            throw new Error('Should not create another conversation for stale group link')
          }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
            }
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          insertedMessages.push(data)
        })
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(
      makePayload({
        messageId: 'msg-foreli-stale-link',
        phone: '120363420065563306-group',
        chatName: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        groupName: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        senderName: 'Luciana Rios',
        text: { message: 'Bom dia, pessoal' },
        momment: Date.parse('2026-04-16T13:38:48.000Z'),
      })
    )

    expect(insertedMessages).toHaveLength(1)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-black-panther',
      external_id: 'msg-foreli-stale-link',
      direction: 'inbound',
      body: 'Bom dia, pessoal',
    })
    expect(conversationUpdates).not.toContainEqual({ status: 'closed' })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-black-panther')
  })

  it('reopens the historical group conversation instead of creating an empty new thread', async () => {
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []
    const insertedConversations: unknown[] = []

    mockFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        isGroup: true,
        name: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        profileThumbnail: null,
      }),
    } as unknown as Response)

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const existingContact = {
          id: 'contact-foreli',
          phone: '120363420065563306-group',
          default_squad_id: 'squad-black-panther',
          name: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
          avatar_url: null,
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ id: 'contact-foreli' }], error: null }),
          limit: vi.fn().mockResolvedValue({ data: [existingContact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }

      if (table === 'group_squad_links') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ squad_id: 'squad-black-panther' }], error: null }),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'conversations') {
        const filters: Record<string, unknown> = {}
        const reopenedConversation = {
          id: 'conv-foreli-history',
          squad_id: 'squad-black-panther',
          contact_id: 'contact-foreli',
        }
        const updateBuilder = {
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: reopenedConversation, error: null }),
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          in: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockImplementation(async () => {
            if (filters.status === 'closed') {
              return { data: [reopenedConversation], error: null }
            }

            return { data: [], error: null }
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedConversations.push(data)
            throw new Error('Should reopen the historical conversation before creating a new one')
          }),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return updateBuilder
          }),
        }

        return builder
      }

      if (table === 'messages') {
        const filters: Record<string, unknown> = {}
        let countMode = false
        const insertBuilder = {
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: makeStoredMessage({
              id: 'db-msg-foreli-history',
              conversation_id: 'conv-foreli-history',
              external_id: 'msg-foreli-history',
              direction: 'inbound',
              body: 'Voltei aqui',
              sender_name: 'Luciana Rios',
            }),
            error: null,
          }),
        }
        const builder = {
          select: vi.fn().mockImplementation((_columns?: string, options?: { count?: string; head?: boolean }) => {
            countMode = Boolean(options?.head)
            return builder
          }),
          eq: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            if (countMode && column === 'conversation_id') {
              return Promise.resolve({ count: 159, error: null })
            }

            return builder
          }),
          is: vi.fn().mockImplementation((column: string, value: unknown) => {
            filters[column] = value
            return builder
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          insert: vi.fn().mockImplementation((data: unknown) => {
            insertedMessages.push(data)
            return insertBuilder
          }),
        }

        return builder
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(
      makePayload({
        messageId: 'msg-foreli-history',
        phone: '120363420065563306-group',
        chatName: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        groupName: 'ARN (Foreli) / Vialli - Elevate Mercado livre',
        senderName: 'Luciana Rios',
        text: { message: 'Voltei aqui' },
        momment: Date.parse('2026-04-16T15:22:00.000Z'),
      })
    )

    expect(insertedConversations).toHaveLength(0)
    expect(conversationUpdates).toContainEqual({
      contact_id: 'contact-foreli',
      squad_id: 'squad-black-panther',
      status: 'open',
    })
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-foreli-history',
      external_id: 'msg-foreli-history',
      direction: 'inbound',
      body: 'Voltei aqui',
    })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-black-panther')
  })

  it('does not copy inbound group messages into unlinked triage conversations', async () => {
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const existingContact = {
          id: 'contact-shared-group',
          phone: '120363408940316410-group',
          default_squad_id: 'squad-monkey',
          name: 'New Shoes - Elevate',
          avatar_url: null,
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ id: 'contact-shared-group' }], error: null }),
          limit: vi.fn().mockResolvedValue({ data: [existingContact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return builder
      }

      if (table === 'group_squad_links') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ squad_id: 'squad-monkey' }], error: null }),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'conversations') {
        const openConversations = [
          { id: 'conv-monkey', squad_id: 'squad-monkey', contact_id: 'contact-shared-group' },
          { id: 'conv-triage', squad_id: 'triage-squad', contact_id: 'contact-shared-group' },
        ]

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: openConversations, error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
            }
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          insertedMessages.push(data)
        })
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(
      makePayload({
        messageId: 'msg-inbound-linked-group',
        phone: '120363408940316410-group',
        chatName: 'New Shoes - Elevate',
        groupName: 'New Shoes - Elevate',
        senderName: 'Livia Rocha',
        text: { message: 'consegue me enviar o pdf de guia, por favor?' },
        momment: Date.parse('2026-04-15T17:39:04.001Z'),
      })
    )

    expect(insertedMessages).toHaveLength(1)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-monkey',
      external_id: 'msg-inbound-linked-group',
      direction: 'inbound',
      body: 'consegue me enviar o pdf de guia, por favor?',
    })
    expect(conversationUpdates).toContainEqual({ status: 'closed' })
    expect(conversationUpdates).toContainEqual(
      expect.objectContaining({ last_inbound_at: '2026-04-15T17:39:04.001Z' })
    )
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-monkey')
    expect(mockChannel).not.toHaveBeenCalledWith('squad:triage-squad')
  })

  it('ignores fallback squad links when copying inbound group messages', async () => {
    process.env.DEFAULT_SQUAD_ID = 'triage-squad'
    const insertedMessages: unknown[] = []
    const conversationUpdates: unknown[] = []

    mockFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        const existingContact = {
          id: 'contact-shared-group',
          phone: '120363393714918621-group',
          default_squad_id: null,
          name: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
          avatar_url: null,
        }

        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ id: 'contact-shared-group' }], error: null }),
          limit: vi.fn().mockResolvedValue({ data: [existingContact], error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          upsert: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: existingContact, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return builder
      }

      if (table === 'group_squad_links') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({
            data: [{ squad_id: 'squad-fox' }, { squad_id: 'triage-squad' }],
            error: null,
          }),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }

      if (table === 'conversations') {
        const openConversations = [
          { id: 'conv-fox', squad_id: 'squad-fox', contact_id: 'contact-shared-group' },
          { id: 'conv-triage', squad_id: 'triage-squad', contact_id: 'contact-shared-group' },
        ]

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: openConversations, error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
          insert: vi.fn().mockReturnThis(),
          update: vi.fn().mockImplementation((data: unknown) => {
            conversationUpdates.push(data)
            return {
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: openConversations[0], error: null }),
            }
          }),
        }
      }

      if (table === 'messages') {
        return makeMessagesBuilder((data) => {
          insertedMessages.push(data)
        })
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn().mockReturnThis(),
      }
    })

    const { processInboundMessage } = await import('./message.js')
    await processInboundMessage(
      makePayload({
        messageId: 'msg-shared-general',
        phone: '120363393714918621-group',
        chatName: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        groupName: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        senderName: 'Kaio Fernandes',
        text: { message: '@all alguem pegou um mouse por engano?' },
        momment: Date.parse('2026-05-07T14:14:02.000Z'),
      })
    )

    expect(insertedMessages).toHaveLength(1)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-fox',
      external_id: 'msg-shared-general',
      direction: 'inbound',
      body: '@all alguem pegou um mouse por engano?',
    })
    expect(conversationUpdates).toContainEqual({ status: 'closed' })
    expect(mockChannel).toHaveBeenCalledWith('squad:squad-fox')
    expect(mockChannel).not.toHaveBeenCalledWith('squad:triage-squad')
  })
})

describe('isMessageDeleteNotification', () => {
  it('detects a revoke notification and targets the referenced message', async () => {
    const { isMessageDeleteNotification } = await import('./message.js')
    expect(
      isMessageDeleteNotification(
        makePayload({ notification: 'REVOKE', referenceMessageId: 'X', messageId: 'Z' })
      )
    ).toMatchObject({ targetExternalId: 'X', scope: 'everyone' })
  })

  it('detects a delete-for-me notification scoped to me', async () => {
    const { isMessageDeleteNotification } = await import('./message.js')
    expect(
      isMessageDeleteNotification(makePayload({ notification: 'DELETED_FOR_ME', messageId: 'Y' }))
    ).toMatchObject({ targetExternalId: 'Y', scope: 'me' })
  })

  it('returns null for a normal message payload', async () => {
    const { isMessageDeleteNotification } = await import('./message.js')
    expect(isMessageDeleteNotification(makePayload({ type: 'ReceivedCallback', isEdit: false }))).toBeNull()
  })
})
