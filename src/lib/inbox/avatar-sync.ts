const avatarSyncAttemptAt = new Map<string, number>()
const avatarSyncInFlight = new Set<string>()

export function shouldQueueAvatarSync(key: string, ttlMs: number): boolean {
  const lastAttemptAt = avatarSyncAttemptAt.get(key) ?? 0
  return !avatarSyncInFlight.has(key) && Date.now() - lastAttemptAt > ttlMs
}

export function markAvatarSyncQueued(keys: string[]): void {
  const now = Date.now()

  for (const key of keys) {
    avatarSyncAttemptAt.set(key, now)
    avatarSyncInFlight.add(key)
  }
}

export function completeAvatarSync(keys: string[]): void {
  for (const key of keys) {
    avatarSyncInFlight.delete(key)
  }
}
