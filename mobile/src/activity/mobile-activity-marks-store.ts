import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useSyncExternalStore } from 'react'
import { agentListRowKey } from '../agents/agent-list-rows'
import {
  isFiniteNonNegative,
  mergeActivityMarkEntry,
  pruneActivityMarks,
  sanitizeActivityMarkEntry,
  type MobileActivityMarkEntry,
  type MobileActivityMarksSnapshot
} from './activity-marks-rules'

export {
  isRowClearedLocally,
  isSettledClearableState,
  MAX_ACTIVITY_MARKS,
  pruneActivityMarks,
  resolveHybridUnread,
  type MobileActivityMarkEntry,
  type MobileActivityMarksSnapshot
} from './activity-marks-rules'

const STORAGE_KEY = 'orca:mobileActivityMarks:v1'

let snapshot: MobileActivityMarksSnapshot = {}
const listeners = new Set<() => void>()
let loadPromise: Promise<MobileActivityMarksSnapshot> | null = null
let writeChain: Promise<void> = Promise.resolve()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function persistSnapshot(next: MobileActivityMarksSnapshot): void {
  writeChain = writeChain
    .then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)))
    .catch(() => {})
}

function commit(next: MobileActivityMarksSnapshot, persist = true): void {
  snapshot = pruneActivityMarks(next)
  emit()
  if (persist) {
    persistSnapshot(snapshot)
  }
}

export function getActivityMarksSnapshot(): MobileActivityMarksSnapshot {
  return snapshot
}

export function subscribeActivityMarks(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function loadActivityMarks(): Promise<MobileActivityMarksSnapshot> {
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
      const merged: Record<string, MobileActivityMarkEntry> = { ...snapshot }
      let changed = false
      for (const [key, value] of Object.entries(parsed)) {
        const clean = sanitizeActivityMarkEntry(value)
        if (!clean) {
          continue
        }
        merged[key] = mergeActivityMarkEntry(clean, merged[key])
        changed = true
      }
      if (changed) {
        commit(merged, false)
      }
      return snapshot
    })
    .catch(() => snapshot)
  return loadPromise
}

export function markActivityRowsRead(
  entries: readonly { key: string; at: number }[],
  now = Date.now()
): void {
  if (entries.length === 0) {
    return
  }
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const { key, at } of entries) {
    const prev = next[key]
    const readAt = Math.max(
      prev?.readAt ?? 0,
      prev?.manualUnreadAt !== undefined ? prev.manualUnreadAt + 1 : 0,
      at,
      now
    )
    next[key] = {
      ...(prev?.clearedAt !== undefined ? { clearedAt: prev.clearedAt } : {}),
      readAt,
      touchedAt: Math.max(prev?.touchedAt ?? 0, now, readAt)
    }
  }
  commit(next)
}

export function markActivityRowsUnread(
  entries: readonly { key: string; turnAt: number }[],
  now = Date.now()
): void {
  if (entries.length === 0) {
    return
  }
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const { key, turnAt } of entries) {
    const prev = next[key]
    const manualUnreadAt = Math.max(
      prev?.manualUnreadAt ?? 0,
      prev?.readAt !== undefined ? prev.readAt + 1 : 0,
      turnAt,
      now,
      1
    )
    next[key] = {
      ...(prev?.readAt !== undefined ? { readAt: prev.readAt } : {}),
      ...(prev?.clearedAt !== undefined ? { clearedAt: prev.clearedAt } : {}),
      manualUnreadAt,
      touchedAt: Math.max(prev?.touchedAt ?? 0, now, manualUnreadAt)
    }
  }
  commit(next)
}

/** Records local clear watermarks and returns previous `clearedAt` values for Undo rollback. */
export function markActivityRowsCleared(
  entries: readonly { key: string; at: number }[],
  now = Date.now()
): Record<string, number | undefined> {
  const previousClearedAt: Record<string, number | undefined> = {}
  if (entries.length === 0) {
    return previousClearedAt
  }
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const { key, at } of entries) {
    const prev = next[key]
    previousClearedAt[key] = prev?.clearedAt
    const clearedAt = Math.max(prev?.clearedAt ?? 0, at, now)
    next[key] = {
      ...(prev?.readAt !== undefined ? { readAt: prev.readAt } : {}),
      clearedAt,
      touchedAt: Math.max(prev?.touchedAt ?? 0, now, clearedAt)
    }
  }
  commit(next)
  return previousClearedAt
}

export function restoreActivityRowsCleared(
  previousClearedAt: Readonly<Record<string, number | undefined>>,
  now = Date.now()
): void {
  const keys = Object.keys(previousClearedAt)
  if (keys.length === 0) {
    return
  }
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const key of keys) {
    const prev = next[key]
    if (!prev) {
      continue
    }
    const restored = previousClearedAt[key]
    if (restored === undefined && prev.readAt === undefined && prev.manualUnreadAt === undefined) {
      delete next[key]
    } else {
      next[key] = {
        ...(prev.readAt !== undefined ? { readAt: prev.readAt } : {}),
        ...(prev.manualUnreadAt !== undefined ? { manualUnreadAt: prev.manualUnreadAt } : {}),
        ...(restored !== undefined ? { clearedAt: restored } : {}),
        touchedAt: Math.max(prev.touchedAt, now)
      }
    }
  }
  commit(next)
}

/** Merges direct-host `ui.get` `acknowledgedAgentsByPaneKey` baseline into local read watermarks. */
export function mergeHostAcknowledgedReads(
  hostId: string,
  acknowledgedByPaneKey: Readonly<Record<string, number>>,
  now = Date.now()
): void {
  let changed = false
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const [paneKey, ackAt] of Object.entries(acknowledgedByPaneKey)) {
    if (!isFiniteNonNegative(ackAt)) {
      continue
    }
    const key = agentListRowKey(hostId, paneKey)
    const prev = next[key]
    if (prev?.readAt !== undefined && prev.readAt >= ackAt) {
      continue
    }
    changed = true
    const keepManualUnread =
      prev?.manualUnreadAt !== undefined && prev.manualUnreadAt > ackAt
        ? { manualUnreadAt: prev.manualUnreadAt }
        : {}
    next[key] = {
      ...(prev?.clearedAt !== undefined ? { clearedAt: prev.clearedAt } : {}),
      ...keepManualUnread,
      readAt: ackAt,
      touchedAt: Math.max(prev?.touchedAt ?? 0, now, ackAt)
    }
  }
  if (changed) {
    commit(next)
  }
}

/** Clears local manual-unread override once a desktop window has persisted the unread mark itself. */
export function clearManualUnreadMarks(keys: readonly string[]): void {
  if (keys.length === 0) {
    return
  }
  let changed = false
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const key of keys) {
    const prev = next[key]
    if (!prev || prev.manualUnreadAt === undefined) {
      continue
    }
    changed = true
    if (prev.readAt === undefined && prev.clearedAt === undefined) {
      delete next[key]
    } else {
      next[key] = {
        ...(prev.readAt !== undefined ? { readAt: prev.readAt } : {}),
        ...(prev.clearedAt !== undefined ? { clearedAt: prev.clearedAt } : {}),
        touchedAt: prev.touchedAt
      }
    }
  }
  if (changed) {
    commit(next)
  }
}

/** Clears local `clearedAt` marks (e.g. on explicit dismiss or confirmed worktree deletion GC), keeping read/unread state intact. */
export function clearActivityRowsClearedMarks(keys: readonly string[]): void {
  if (keys.length === 0) {
    return
  }
  let changed = false
  const next: Record<string, MobileActivityMarkEntry> = { ...snapshot }
  for (const key of keys) {
    const prev = next[key]
    if (!prev || prev.clearedAt === undefined) {
      continue
    }
    changed = true
    if (prev.readAt === undefined && prev.manualUnreadAt === undefined) {
      delete next[key]
    } else {
      next[key] = {
        ...(prev.readAt !== undefined ? { readAt: prev.readAt } : {}),
        ...(prev.manualUnreadAt !== undefined ? { manualUnreadAt: prev.manualUnreadAt } : {}),
        touchedAt: prev.touchedAt
      }
    }
  }
  if (changed) {
    commit(next)
  }
}

export function useActivityMarks(): MobileActivityMarksSnapshot {
  useEffect(() => {
    void loadActivityMarks()
  }, [])
  return useSyncExternalStore(
    subscribeActivityMarks,
    getActivityMarksSnapshot,
    getActivityMarksSnapshot
  )
}

export function resetActivityMarksStoreForTests(): void {
  snapshot = {}
  loadPromise = null
  writeChain = Promise.resolve()
  emit()
}
