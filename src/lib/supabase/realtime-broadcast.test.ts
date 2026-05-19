import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { sendRealtimeBroadcast } from './realtime-broadcast'

describe('sendRealtimeBroadcast', () => {
  it('prefers httpSend when available', async () => {
    const httpSend = vi.fn().mockResolvedValue('ok')
    const subscribe = vi.fn()
    const send = vi.fn()

    await sendRealtimeBroadcast({ httpSend, subscribe, send }, 'new_message', { id: 'msg-1' })

    expect(httpSend).toHaveBeenCalledWith('new_message', { id: 'msg-1' })
    expect(subscribe).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('waits for the channel subscription before sending broadcast payloads', async () => {
    const order: string[] = []
    const subscribe = vi.fn((callback: (status: string) => void) => {
      order.push('subscribe')
      callback('SUBSCRIBED')
    })
    const send = vi.fn().mockImplementation(async () => {
      order.push('send')
      return 'ok'
    })

    await sendRealtimeBroadcast({ subscribe, send }, 'new_message', { id: 'msg-2' })

    expect(order).toEqual(['subscribe', 'send'])
    expect(send).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'new_message',
      payload: { id: 'msg-2' },
    })
  })

  it('fails when the channel cannot subscribe', async () => {
    const subscribe = vi.fn((callback: (status: string) => void) => {
      callback('CHANNEL_ERROR')
    })
    const send = vi.fn()

    await expect(
      sendRealtimeBroadcast({ subscribe, send }, 'new_message', { id: 'msg-3' })
    ).rejects.toThrow('Realtime channel subscription failed')

    expect(send).not.toHaveBeenCalled()
  })

  it('fails when Supabase rejects the broadcast send', async () => {
    const send = vi.fn().mockResolvedValue('timed out')

    await expect(
      sendRealtimeBroadcast({ send }, 'new_message', { id: 'msg-4' })
    ).rejects.toThrow('Realtime broadcast was not accepted')
  })
})
