export function shouldReuseConversationPlaceholderData(
  previousQueryKey: readonly unknown[] | undefined,
  nextQueryKey: readonly unknown[]
): boolean {
  if (!previousQueryKey || previousQueryKey.length !== nextQueryKey.length) {
    return false
  }

  const previousViewKey = previousQueryKey.slice(0, -1)
  const nextViewKey = nextQueryKey.slice(0, -1)

  return previousViewKey.every((value, index) => Object.is(value, nextViewKey[index]))
}
