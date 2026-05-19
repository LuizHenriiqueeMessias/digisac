import 'server-only'

type BroadcastChannel = {
  httpSend?: (event: string, payload: unknown) => Promise<unknown>
  subscribe?: (callback: (status: string) => void) => unknown
  send?: (args: {
    type: 'broadcast'
    event: string
    payload: unknown
  }) => Promise<unknown>
}

const CHANNEL_SUBSCRIBE_TIMEOUT_MS = 5000

function assertBroadcastAccepted(result: unknown): void {
  if (typeof result !== 'string') {
    return
  }

  if (result === 'ok') {
    return
  }

  throw new Error(`Realtime broadcast was not accepted: ${result}`)
}

async function waitForChannelSubscription(channel: BroadcastChannel): Promise<void> {
  const subscribe = channel.subscribe
  if (typeof subscribe !== 'function') {
    return
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const timeout = globalThis.setTimeout(() => {
      if (settled) {
        return
      }

      settled = true
      reject(new Error('Realtime channel subscription timed out before broadcast'))
    }, CHANNEL_SUBSCRIBE_TIMEOUT_MS)

    subscribe((status) => {
      if (settled) {
        return
      }

      if (status === 'SUBSCRIBED') {
        settled = true
        globalThis.clearTimeout(timeout)
        resolve()
        return
      }

      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        settled = true
        globalThis.clearTimeout(timeout)
        reject(new Error(`Realtime channel subscription failed: ${status}`))
      }
    })
  })
}

export async function sendRealtimeBroadcast(
  channel: BroadcastChannel,
  event: string,
  payload: unknown
): Promise<void> {
  if (typeof channel.httpSend === 'function') {
    const result = await channel.httpSend(event, payload)
    assertBroadcastAccepted(result)
    return
  }

  if (typeof channel.send === 'function') {
    await waitForChannelSubscription(channel)
    const result = await channel.send({
      type: 'broadcast',
      event,
      payload,
    })
    assertBroadcastAccepted(result)
    return
  }

  throw new Error('Realtime channel does not support broadcast delivery')
}
