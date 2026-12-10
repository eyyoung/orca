import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useSyncExternalStore } from 'react'
import {
  isRowDismissedLocally,
  mergeActivityDismissedEntry,
  pruneActivityDismissed,
  sanitizeActivityDismissedEntry,
  type MobileActivityDismissedEntry,
  type MobileActivityDismissedSnapshot
} from './activity-marks-rules'
import { clearActivityRowsClearedMarks } from './mobile-activity-marks-store'

export {
  ACTIVITY_DISMISSED_TTL_MS,
  isRowDismissedLocally,
  MAX_ACTIVITY_DISMISSED,
  pruneActivityDismissed,
  type MobileActivityDismissedEntry,
  type MobileActivityDismissedSnapshot
} from './activity-marks-rules'

const STORAGE_KEY = 'orca:mobileActivityDismissed:v1'

let snapshot: MobileActivityDismissedSnapshot = {}
const listeners = new Set<() => void>()
let loadPromise: Promise<MobileActivityDismissedSnapshot> | null = null
let writeChain: Promise<void> = Promise.resolve()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function persistSnapshot(next: MobileActivityDismissedSnapshot): void {
  writeChain = writeChain
    .then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)))
    .catch(() => {})
}

function commit(next: MobileActivityDismissedSnapshot, persist = true, now = Date.now()): void {
  snapshot = pruneActivityDismissed(next, now)
  emit()
  if (persist) {
    persistSnapshot(snapshot)
  }
}

export function getActivityDismissedSnapshot(): MobileActivityDismissedSnapshot {
  return snapshot
}

export function subscribeActivityDismissed(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function loadActivityDismissed(now = Date.now()): Promise<MobileActivityDismissedSnapshot> {
  if (loadPromise) {
    return loadPromise
  }
  loadPromise = AsyncStorage.getItem(STORAGE_KEY)
    .then((raw) => {
      if (!raw) {
        return snapshot
      }
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') {
        return snapshot
      }
      const merged: Record<string, MobileActivityDismissedEntry> = { ...snapshot }
      let loadedCount = 0
      let rawCount = 0
      for (const [key, value] of Object.entries(parsed)) {
        rawCount += 1
        const clean = sanitizeActivityDismissedEntry(value)
        if (!clean) {
          continue
        }
        merged[key] = mergeActivityDismissedEntry(clean, merged[key])
        loadedCount += 1
      }
      const pruned = pruneActivityDismissed(merged, now)
      const prunedCount = Object.keys(pruned).length
      const droppedFromDisk = loadedCount < rawCount || prunedCount < Object.keys(merged).length
      if (loadedCount > 0 || droppedFromDisk) {
        commit(pruned, droppedFromDisk, now)
      }
      return snapshot
    })
    .catch(() => snapshot)
  return loadPromise
}

/**
 * Permanently hides rows on this phone at or below `Math.max(at, now)` in the isolated dismissed store
 * and strips any stale `clearedAt` watermarks for those rows.
 */
export function dismissActivityRows(
  entries: readonly { key: string; at: number }[],
  now = Date.now()
): void {
  if (entries.length === 0) {
    return
  }
  const next: Record<string, MobileActivityDismissedEntry> = { ...snapshot }
  const keys: string[] = []
  for (const { key, at } of entries) {
    const prev = next[key]
    const dismissedAt = Math.max(prev?.dismissedAt ?? 0, at, now)
    next[key] = {
      dismissedAt,
      touchedAt: Math.max(prev?.touchedAt ?? 0, now, dismissedAt)
    }
    keys.push(key)
  }
  commit(next, true, now)
  clearActivityRowsClearedMarks(keys)
}

export function useActivityDismissedMarks(): MobileActivityDismissedSnapshot {
  useEffect(() => {
    void loadActivityDismissed()
  }, [])
  return useSyncExternalStore(
    subscribeActivityDismissed,
    getActivityDismissedSnapshot,
    getActivityDismissedSnapshot
  )
}

export function resetActivityDismissedStoreForTests(): void {
  snapshot = {}
  loadPromise = null
  writeChain = Promise.resolve()
  emit()
}

export { isRowDismissedLocally as isDismissedAtOrBefore }
