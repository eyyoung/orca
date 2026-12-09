import { useCallback, useEffect, useRef, useState } from 'react'
import { agentListRowKey } from '../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'

const PENDING_CLOSED_SAFETY_TIMEOUT_MS = 8_000

/**
 * Holds recently closed row keys out of the Activity list until the next host snapshot
 * removes them or the 8-second safety timer expires.
 */
export function usePendingClosedActivityKeys(
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
) {
  const [pendingClosedKeys, setPendingClosedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const removePendingClosedKey = useCallback((rowKey: string) => {
    const timer = timersRef.current.get(rowKey)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(rowKey)
    }
    setPendingClosedKeys((prev) => {
      if (!prev.has(rowKey)) {
        return prev
      }
      const next = new Set(prev)
      next.delete(rowKey)
      return next
    })
  }, [])

  const addPendingClosedKey = useCallback(
    (rowKey: string) => {
      const existing = timersRef.current.get(rowKey)
      if (existing) {
        clearTimeout(existing)
      }
      timersRef.current.set(
        rowKey,
        setTimeout(() => removePendingClosedKey(rowKey), PENDING_CLOSED_SAFETY_TIMEOUT_MS)
      )
      setPendingClosedKeys((prev) => {
        if (prev.has(rowKey)) {
          return prev
        }
        const next = new Set(prev)
        next.add(rowKey)
        return next
      })
    },
    [removePendingClosedKey]
  )

  useEffect(
    () => () => {
      for (const timer of timersRef.current.values()) {
        clearTimeout(timer)
      }
      timersRef.current.clear()
    },
    []
  )

  useEffect(() => {
    if (pendingClosedKeys.size === 0) {
      return
    }
    const liveRowKeys = new Set<string>()
    for (const [hostId, info] of Object.entries(worktreeInfo)) {
      for (const entry of info.agents ?? []) {
        liveRowKeys.add(
          agentListRowKey(
            hostId,
            entry.executionHost
              ? `${entry.executionHost.id}:${entry.agent.paneKey}`
              : entry.agent.paneKey
          )
        )
      }
    }
    const dropped = [...pendingClosedKeys].filter((key) => !liveRowKeys.has(key))
    if (dropped.length === 0) {
      return
    }
    for (const key of dropped) {
      const timer = timersRef.current.get(key)
      if (timer) {
        clearTimeout(timer)
        timersRef.current.delete(key)
      }
    }
    setPendingClosedKeys((prev) => {
      const next = new Set(prev)
      let changed = false
      for (const key of dropped) {
        if (next.delete(key)) {
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [worktreeInfo, pendingClosedKeys])

  return { pendingClosedKeys, addPendingClosedKey, removePendingClosedKey }
}
