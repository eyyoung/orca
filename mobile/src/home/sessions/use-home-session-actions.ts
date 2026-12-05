// Completion, reopen, 5s Undo batch, local send tracking, and held-order React hooks for mobile Global Sessions.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { HomeActivityMarksCoordinator } from './home-activity-marks-sync'
import {
  HOME_SESSION_UNDO_TTL_MS,
  type HomeGlobalSessionItem,
  type HomeSessionCompletionTarget,
  type HomeSessionCompletionUndoBatch
} from './home-global-session-types'
import {
  applyHeldSessionOrder,
  buildHomeSessionUndoRestore,
  mergeHomeSessionUndoBatch,
  planHomeSessionsCompleted
} from './home-session-completion-plan'

function isTargetList(
  input: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]
): input is readonly HomeSessionCompletionTarget[] {
  return Array.isArray(input)
}

function normalizeTargets(
  input: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]
): readonly HomeSessionCompletionTarget[] {
  return isTargetList(input) ? input : [input]
}

/** Keeps Global Session rows in stable positions while the user is interacting (scrolling, swiping, sheet open). */
export function useHeldSessionOrder(
  sessions: readonly HomeGlobalSessionItem[],
  held: boolean
): readonly HomeGlobalSessionItem[] {
  const [heldKeys, setHeldKeys] = useState<string[]>(() => sessions.map((session) => session.key))
  const result = useMemo(
    () => applyHeldSessionOrder(heldKeys, sessions, held),
    [heldKeys, sessions, held]
  )
  useEffect(() => {
    setHeldKeys((previous) => {
      const next = applyHeldSessionOrder(previous, sessions, held).orderedKeys
      return next === previous ? previous : next
    })
  }, [sessions, held])
  return result.orderedSessions
}

export function useHomeSessionActions(marksCoordinator: HomeActivityMarksCoordinator) {
  const [pendingUndoBatch, setPendingUndoBatch] = useState<HomeSessionCompletionUndoBatch | null>(
    null
  )
  const [localLastSentAtByKey, setLocalLastSentAtByKey] = useState<ReadonlyMap<string, number>>(
    () => new Map()
  )
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const undoBatchRef = useRef<HomeSessionCompletionUndoBatch | null>(null)

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
  }, [])

  useEffect(() => clearUndoTimer, [clearUndoTimer])

  const dismissUndoBatch = useCallback(() => {
    clearUndoTimer()
    undoBatchRef.current = null
    setPendingUndoBatch(null)
  }, [clearUndoTimer])

  const markCompleted = useCallback(
    (input: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]): boolean => {
      const list = normalizeTargets(input)
      const nowMs = Date.now()
      const plan = planHomeSessionsCompleted(
        list,
        (targetKey, paneKey) => marksCoordinator.getCompletedAt(targetKey, paneKey),
        nowMs
      )
      if (plan.targets.length === 0) {
        return false
      }
      marksCoordinator.applyCompletionWrites(
        plan.targets.map((target) => ({
          targetKey: target.targetKey,
          hostId: target.hostId,
          executionHostId: target.executionHostId,
          paneKey: target.paneKey,
          completedAt: plan.stampedAtByKey[target.key],
          acknowledgeRead: true
        }))
      )
      const nextBatch = mergeHomeSessionUndoBatch(
        undoBatchRef.current,
        plan,
        nowMs,
        HOME_SESSION_UNDO_TTL_MS
      )
      undoBatchRef.current = nextBatch
      setPendingUndoBatch(nextBatch)
      clearUndoTimer()
      const generation = nextBatch.generation
      undoTimerRef.current = setTimeout(() => {
        undoTimerRef.current = null
        if (undoBatchRef.current?.generation === generation) {
          undoBatchRef.current = null
          setPendingUndoBatch(null)
        }
      }, HOME_SESSION_UNDO_TTL_MS)
      return true
    },
    [marksCoordinator, clearUndoTimer]
  )

  const reopenSession = useCallback(
    (input: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]): boolean => {
      const list = normalizeTargets(input)
      const writes = list
        .filter(
          (target) =>
            target.paneKey.length > 0 &&
            marksCoordinator.getCompletedAt(target.targetKey, target.paneKey) !== undefined
        )
        .map((target) => ({
          targetKey: target.targetKey,
          hostId: target.hostId,
          executionHostId: target.executionHostId,
          paneKey: target.paneKey,
          completedAt: null
        }))
      if (writes.length === 0) {
        return false
      }
      marksCoordinator.applyCompletionWrites(writes)
      return true
    },
    [marksCoordinator]
  )

  const undoBatch = useCallback((): boolean => {
    const batch = undoBatchRef.current
    clearUndoTimer()
    undoBatchRef.current = null
    setPendingUndoBatch(null)
    if (!batch) {
      return false
    }
    const restorations = buildHomeSessionUndoRestore(batch, (targetKey, paneKey) =>
      marksCoordinator.getCompletedAt(targetKey, paneKey)
    )
    if (restorations.length === 0) {
      return false
    }
    marksCoordinator.applyCompletionWrites(
      restorations.map(({ target, restoreAt }) => ({
        targetKey: target.targetKey,
        hostId: target.hostId,
        executionHostId: target.executionHostId,
        paneKey: target.paneKey,
        completedAt: restoreAt
      }))
    )
    return true
  }, [marksCoordinator, clearUndoTimer])

  const noteLocalSessionSent = useCallback((sessionKey: string, at: number = Date.now()): void => {
    setLocalLastSentAtByKey((previous) => {
      if ((previous.get(sessionKey) ?? 0) >= at) {
        return previous
      }
      const next = new Map(previous)
      next.set(sessionKey, at)
      return next
    })
  }, [])

  return {
    pendingUndoBatch,
    localLastSentAtByKey,
    markCompleted,
    reopenSession,
    undoBatch,
    dismissUndoBatch,
    noteLocalSessionSent
  }
}
