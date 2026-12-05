// Pure completion planning, 5s Undo batch merging, idempotent Undo restoration, and held-order sorting.
import { mergeHeldOrder } from '../../../../src/shared/sessions/held-order'
import {
  HOME_SESSION_UNDO_TTL_MS,
  type HomeGlobalSessionItem,
  type HomeSessionCompletionTarget,
  type HomeSessionCompletionUndoBatch
} from './home-global-session-types'

export type HomeSessionCompletionPlan = Readonly<{
  targets: readonly HomeSessionCompletionTarget[]
  stampedAtByKey: Readonly<Record<string, number>>
  previousAtByKey: Readonly<Record<string, number | null>>
}>

export function planHomeSessionsCompleted(
  sessions: readonly HomeSessionCompletionTarget[],
  getCurrentCompletedAt: (targetKey: string, paneKey: string) => number | undefined,
  now: number = Date.now()
): HomeSessionCompletionPlan {
  const targets: HomeSessionCompletionTarget[] = []
  const stampedAtByKey: Record<string, number> = {}
  const previousAtByKey: Record<string, number | null> = {}
  const seen = new Set<string>()

  for (const session of sessions) {
    if (!session.key || !session.paneKey || seen.has(session.key)) {
      continue
    }
    seen.add(session.key)
    const previous = getCurrentCompletedAt(session.targetKey, session.paneKey) ?? null
    const stampedAt = Math.max(previous ?? 0, session.reopenActivityAt, now)
    targets.push(session)
    stampedAtByKey[session.key] = stampedAt
    previousAtByKey[session.key] = previous
  }

  return { targets, stampedAtByKey, previousAtByKey }
}

/** Merges rapid completions into one 5s Undo batch, preserving each session's original pre-batch value. */
export function mergeHomeSessionUndoBatch(
  current: HomeSessionCompletionUndoBatch | null,
  plan: HomeSessionCompletionPlan,
  now: number = Date.now(),
  ttlMs: number = HOME_SESSION_UNDO_TTL_MS
): HomeSessionCompletionUndoBatch {
  const targetsByKey: Record<string, HomeSessionCompletionTarget> = {
    ...current?.targetsByKey
  }
  const stampedAtByKey: Record<string, number> = {
    ...current?.stampedAtByKey
  }
  const previousAtByKey: Record<string, number | null> = {
    ...current?.previousAtByKey
  }

  for (const target of plan.targets) {
    if (!Object.hasOwn(previousAtByKey, target.key)) {
      previousAtByKey[target.key] = plan.previousAtByKey[target.key] ?? null
    }
    targetsByKey[target.key] = target
    stampedAtByKey[target.key] = plan.stampedAtByKey[target.key]
  }

  return {
    generation: (current?.generation ?? 0) + 1,
    createdAt: now,
    expiresAt: now + ttlMs,
    targetsByKey,
    stampedAtByKey,
    previousAtByKey
  }
}

/** Builds an idempotent Undo restore list: only restores sessions still holding this batch's watermark. */
export function buildHomeSessionUndoRestore(
  batch: HomeSessionCompletionUndoBatch,
  getCurrentCompletedAt: (targetKey: string, paneKey: string) => number | undefined
): readonly { target: HomeSessionCompletionTarget; restoreAt: number | null }[] {
  const restorations: { target: HomeSessionCompletionTarget; restoreAt: number | null }[] = []
  for (const [key, stampedAt] of Object.entries(batch.stampedAtByKey)) {
    const target = batch.targetsByKey[key]
    if (!target) {
      continue
    }
    const current = getCurrentCompletedAt(target.targetKey, target.paneKey)
    if (current === stampedAt) {
      restorations.push({
        target,
        restoreAt: batch.previousAtByKey[key] ?? null
      })
    }
  }
  return restorations
}

/** Applies shared mergeHeldOrder to keep session rows stable while the user is interacting with the list. */
export function applyHeldSessionOrder(
  heldKeys: string[],
  sessions: readonly HomeGlobalSessionItem[],
  held: boolean
): { orderedKeys: string[]; orderedSessions: readonly HomeGlobalSessionItem[] } {
  const nextKeys = sessions.map((session) => session.key)
  if (!held) {
    const same =
      heldKeys.length === nextKeys.length && heldKeys.every((key, index) => key === nextKeys[index])
    return {
      orderedKeys: same ? heldKeys : nextKeys,
      orderedSessions: sessions
    }
  }
  const mergedKeys = mergeHeldOrder(heldKeys, nextKeys)
  if (
    mergedKeys.length === nextKeys.length &&
    mergedKeys.every((key, index) => key === nextKeys[index])
  ) {
    return { orderedKeys: mergedKeys, orderedSessions: sessions }
  }
  const byKey = new Map(sessions.map((session) => [session.key, session]))
  const orderedSessions: HomeGlobalSessionItem[] = []
  for (const key of mergedKeys) {
    const session = byKey.get(key)
    if (session) {
      orderedSessions.push(session)
    }
  }
  return { orderedKeys: mergedKeys, orderedSessions }
}
