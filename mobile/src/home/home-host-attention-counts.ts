import { useSyncExternalStore } from 'react'

export type HomeHostAttentionCounts = Readonly<{
  needsYouByHost: Readonly<Record<string, number>>
  needsYouByRelayedHost: Readonly<Record<string, number>>
}>

const EMPTY_COUNTS: HomeHostAttentionCounts = {
  needsYouByHost: {},
  needsYouByRelayedHost: {}
}

let currentCounts: HomeHostAttentionCounts = EMPTY_COUNTS
const listeners = new Set<() => void>()

export function publishHomeHostAttentionCounts(next: HomeHostAttentionCounts): void {
  if (
    currentCounts.needsYouByHost === next.needsYouByHost &&
    currentCounts.needsYouByRelayedHost === next.needsYouByRelayedHost
  ) {
    return
  }
  currentCounts = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useHomeHostAttentionCounts(): HomeHostAttentionCounts {
  return useSyncExternalStore(
    subscribe,
    () => currentCounts,
    () => EMPTY_COUNTS
  )
}
