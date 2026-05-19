import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ZApiStatusPayload } from '../types/zapi.js'

const mockFrom = vi.fn()
const mockChannel = vi.fn()
const mockRemoveChannel = vi.fn()

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    from: mockFrom,
    channel: mockChannel,
    removeChannel: mockRemoveChannel,
  },
}))

function makeMsgRow(overrides: Partial<{
  id: string
  conversation_id: string
  conversations: { squad_id: string }
}> = {}) {
  return {
    id: overrides.id ?? 'msg-1',
    conversation_id: overrides.conversation_id ?? 'conv-1',
    conversations: overrides.conversations ?? { squad_id: 'squad-1' },
  }
}

function selectChain(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  }
}

function makePayload(status: ZApiStatusPayload['status'], ids = ['ext-id-1']): ZApiStatusPayload {
  return {
    type: 'MessageStatusCallback',
    instanceId: 'inst-1',
    status,
    ids,
    momment: Date.now(),
    phone: '5511999999999',
    isGroup: false,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('processStatusUpdate', () => {
  it('maps RECEIVED status to delivered in database', async () => {
    const msgRow = makeMsgRow()

    mockFrom.mockImplementation((table: string) => {
      if (table === 'messages') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: msgRow, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      return selectChain(null)
    })

    const updateEqMock = vi.fn().mockResolvedValue({ error: null })
    const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock })

    let fromCallCount = 0
    mockFrom.mockImplementation(() => {
      fromCallCount += 1
      if (fromCallCount === 1) {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: msgRow, error: null }),
        }
      }
      return { update: updateMock }
    })

    const sendMock = vi.fn().mockResolvedValue({})
    mockChannel.mockReturnValue({ send: sendMock })
    mockRemoveChannel.mockResolvedValue({})

    const { processStatusUpdate } = await import('./messageStatus.js')
    await processStatusUpdate(makePayload('RECEIVED'))

    expect(updateMock).toHaveBeenCalledWith({ status: 'delivered' })
    expect(updateEqMock).toHaveBeenCalledWith('id', 'msg-1')
  })

  it('maps READ status to read in database', async () => {
    const msgRow = makeMsgRow()

    let fromCallCount = 0
    const updateEqMock = vi.fn().mockResolvedValue({ error: null })
    const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock })

    mockFrom.mockImplementation(() => {
      fromCallCount += 1
      if (fromCallCount === 1) {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: msgRow, error: null }),
        }
      }
      return { update: updateMock }
    })

    const sendMock = vi.fn().mockResolvedValue({})
    mockChannel.mockReturnValue({ send: sendMock })
    mockRemoveChannel.mockResolvedValue({})

    const { processStatusUpdate } = await import('./messageStatus.js')
    await processStatusUpdate(makePayload('READ'))

    expect(updateMock).toHaveBeenCalledWith({ status: 'read' })
  })

  it('maps failed delivery callbacks to failed in database', async () => {
    const msgRow = makeMsgRow()

    let fromCallCount = 0
    const updateEqMock = vi.fn().mockResolvedValue({ error: null })
    const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock })

    mockFrom.mockImplementation(() => {
      fromCallCount += 1
      if (fromCallCount === 1) {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: msgRow, error: null }),
        }
      }
      return { update: updateMock }
    })

    const sendMock = vi.fn().mockResolvedValue({})
    mockChannel.mockReturnValue({ send: sendMock })
    mockRemoveChannel.mockResolvedValue({})

    const { processStatusUpdate } = await import('./messageStatus.js')
    await processStatusUpdate(makePayload('FAILED'))

    expect(updateMock).toHaveBeenCalledWith({ status: 'failed' })
    expect(sendMock).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'message_status',
      payload: { message_id: 'msg-1', status: 'failed' },
    })
  })

  it('broadcasts message_status event on squad:{squad_id} channel', async () => {
    const msgRow = makeMsgRow({ id: 'msg-broadcast', conversations: { squad_id: 'squad-abc' } })

    let fromCallCount = 0
    mockFrom.mockImplementation(() => {
      fromCallCount += 1
      if (fromCallCount === 1) {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: msgRow, error: null }),
        }
      }
      return { update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }) }
    })

    const sendMock = vi.fn().mockResolvedValue({})
    const channelObj = { send: sendMock }
    mockChannel.mockReturnValue(channelObj)
    mockRemoveChannel.mockResolvedValue({})

    const { processStatusUpdate } = await import('./messageStatus.js')
    await processStatusUpdate(makePayload('READ'))

    expect(mockChannel).toHaveBeenCalledWith('squad:squad-abc')
    expect(sendMock).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'message_status',
      payload: { message_id: 'msg-broadcast', status: 'read' },
    })
    expect(mockRemoveChannel).toHaveBeenCalledWith(channelObj)
  })

  it('skips unknown status values without error', async () => {
    const { processStatusUpdate } = await import('./messageStatus.js')

    const unknownPayload = {
      type: 'MessageStatusCallback' as const,
      instanceId: 'inst-1',
      status: 'UNKNOWN' as ZApiStatusPayload['status'],
      ids: ['ext-1'],
      momment: Date.now(),
      phone: '5511999',
    }

    await processStatusUpdate(unknownPayload)

    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockChannel).not.toHaveBeenCalled()
  })
})
