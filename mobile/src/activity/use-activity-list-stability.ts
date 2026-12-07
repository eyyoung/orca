import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActivityCommandSection } from './activity-command-model'
import {
  NO_ACTIVITY_RANKS,
  sameActivityRanks,
  type ActivityCommittedRanks
} from './activity-rank-lock'

const GESTURE_UNFREEZE_MS = 600

/**
 * Manages Activity Command Center anti-jitter state:
 * 1) visit-scoped rank lock (committed ranks prevent rows jumping on read/unread),
 * 2) scroll/swipe gesture freeze lock (holds key order until 600ms after gesture finishes).
 */
export function useActivityListStability() {
  const [committedRanks, setCommittedRanks] = useState<ActivityCommittedRanks>(NO_ACTIVITY_RANKS)
  const [frozenOrderBySection, setFrozenOrderBySection] = useState<ReadonlyMap<
    string,
    readonly string[]
  > | null>(null)
  const latestOrderRef = useRef<ReadonlyMap<string, readonly string[]>>(new Map())
  const unfreezeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeGesturesRef = useRef(0)

  useEffect(
    () => () => {
      if (unfreezeTimerRef.current) {
        clearTimeout(unfreezeTimerRef.current)
      }
    },
    []
  )

  const syncModelState = useCallback(
    (sections: readonly ActivityCommandSection[], nextRanks: ActivityCommittedRanks) => {
      const map = new Map<string, readonly string[]>()
      for (const section of sections) {
        map.set(
          section.key,
          section.data.map((row) => row.key)
        )
      }
      latestOrderRef.current = map
      setCommittedRanks((current) => (sameActivityRanks(current, nextRanks) ? current : nextRanks))
    },
    []
  )

  const resetStability = useCallback(() => {
    if (unfreezeTimerRef.current) {
      clearTimeout(unfreezeTimerRef.current)
      unfreezeTimerRef.current = null
    }
    activeGesturesRef.current = 0
    setCommittedRanks(NO_ACTIVITY_RANKS)
    setFrozenOrderBySection(null)
  }, [])

  const beginGestureFreeze = useCallback(() => {
    if (unfreezeTimerRef.current) {
      clearTimeout(unfreezeTimerRef.current)
      unfreezeTimerRef.current = null
    }
    activeGesturesRef.current += 1
    setFrozenOrderBySection((current) => current ?? latestOrderRef.current)
  }, [])

  const endGestureFreeze = useCallback(() => {
    activeGesturesRef.current = Math.max(0, activeGesturesRef.current - 1)
    if (activeGesturesRef.current > 0) {
      return
    }
    if (unfreezeTimerRef.current) {
      clearTimeout(unfreezeTimerRef.current)
    }
    unfreezeTimerRef.current = setTimeout(() => {
      unfreezeTimerRef.current = null
      setFrozenOrderBySection(null)
    }, GESTURE_UNFREEZE_MS)
  }, [])

  const onSwipeStateChange = useCallback(
    (swiping: boolean) => {
      if (swiping) {
        beginGestureFreeze()
      } else {
        endGestureFreeze()
      }
    },
    [beginGestureFreeze, endGestureFreeze]
  )

  return {
    committedRanks,
    frozenOrderBySection,
    syncModelState,
    resetStability,
    beginGestureFreeze,
    endGestureFreeze,
    onSwipeStateChange
  }
}
