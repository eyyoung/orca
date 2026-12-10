import { useEffect, useMemo, useRef } from 'react'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import {
  activityRowKeyForEntry,
  resolveHostMergedEntries,
  type ActivityCommandInput
} from './activity-row-builder'
import {
  buildHostWorktreeCatalogView,
  isWorktreeDeletedFromLiveCatalog
} from './activity-worktree-catalog'
import { clearActivityRowsClearedMarks } from './mobile-activity-marks-store'

export const STALE_CLEARED_GC_CONFIRM_MS = 5_000

/**
 * Finds local `clearedAt` mark keys whose underlying worktree is strictly proven deleted from an
 * online, non-unavailable live catalog (`rows` or `relayedRows[execId]`). Never fires while offline
 * or before a live catalog snapshot lands.
 */
export function collectStaleClearedMarkKeys(input: ActivityCommandInput): string[] {
  if (Object.keys(input.marks).length === 0) {
    return []
  }
  const staleKeys: string[] = []
  for (const host of input.hosts) {
    const info = input.worktreeInfo[host.id]
    const connected = input.hostStates[host.id] === 'connected'
    if (!connected || !info || info.catalogUnavailable) {
      continue
    }
    const catalogView = buildHostWorktreeCatalogView(connected, info)
    if (catalogView.bucketsByExecHost.size === 0) {
      continue
    }
    const { mergedEntries, live } = resolveHostMergedEntries(input, host.id)
    if (!live) {
      continue
    }
    for (const entry of mergedEntries) {
      if (!entry.worktreeId) {
        continue
      }
      const execId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
      const key = activityRowKeyForEntry(host.id, entry.executionHost?.id, entry.agent.paneKey)
      const mark = input.marks[key]
      const pending = input.pendingActivity?.[key]
      if (mark?.clearedAt === undefined || (pending !== undefined && 'cleared' in pending)) {
        continue
      }
      if (isWorktreeDeletedFromLiveCatalog(catalogView, execId, entry.worktreeId)) {
        staleKeys.push(key)
      }
    }
  }
  return staleKeys
}

/**
 * Safely garbage-collects stale `clearedAt` marks only after continuously observing the target
 * worktree missing from an online live catalog across `confirmDelayMs`, avoiding single-frame races.
 */
export function useStaleClearedMarksGc(
  inputOrKeys: ActivityCommandInput | readonly string[],
  confirmDelayMs = STALE_CLEARED_GC_CONFIRM_MS
): void {
  const candidateKeys = useMemo(
    () => ('hosts' in inputOrKeys ? collectStaleClearedMarkKeys(inputOrKeys) : inputOrKeys),
    [inputOrKeys]
  )
  const firstSeenAtRef = useRef<Map<string, number>>(new Map())
  const candidateSetRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const currentSet = new Set(candidateKeys)
    candidateSetRef.current = currentSet
    const firstSeenAt = firstSeenAtRef.current
    const now = Date.now()

    for (const key of firstSeenAt.keys()) {
      if (!currentSet.has(key)) {
        firstSeenAt.delete(key)
      }
    }
    for (const key of currentSet) {
      if (!firstSeenAt.has(key)) {
        firstSeenAt.set(key, now)
      }
    }

    if (firstSeenAt.size === 0) {
      return
    }

    const flushReady = () => {
      const checkNow = Date.now()
      const ready: string[] = []
      for (const [key, seenAt] of firstSeenAtRef.current) {
        if (candidateSetRef.current.has(key) && checkNow - seenAt >= confirmDelayMs) {
          ready.push(key)
        }
      }
      if (ready.length > 0) {
        for (const key of ready) {
          firstSeenAtRef.current.delete(key)
        }
        clearActivityRowsClearedMarks(ready)
      }
    }

    let earliest = Infinity
    for (const seenAt of firstSeenAt.values()) {
      if (seenAt < earliest) {
        earliest = seenAt
      }
    }
    const waitMs = Math.max(0, earliest + confirmDelayMs - now)
    const timer = setTimeout(flushReady, waitMs)
    return () => {
      clearTimeout(timer)
    }
  }, [candidateKeys, confirmDelayMs])
}
