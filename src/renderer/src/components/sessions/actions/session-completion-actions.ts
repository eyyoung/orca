import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { readWebChatMark } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'
import type {
  GlobalSessionCompletionTarget,
  GlobalSessionItem
} from '../projection/global-session-types'

export const SESSION_COMPLETE_UNDO_TOAST_ID = 'session-complete-undo'

export type SessionCompletionPlan = {
  /** Completion watermarks stamped for each target paneKey. */
  patch: Record<string, number>
  /** Prior watermark per paneKey, or null when absent before this action. */
  restorePatch: Record<string, number | null>
  paneKeys: string[]
  titles: string[]
  count: number
}

export type SessionCompletionUndoBatch = {
  generation: number
  /** Latest watermark owned by this pending undo batch per paneKey. */
  stampedAtByPaneKey: Record<string, number>
  /** Earliest pre-batch watermark per paneKey so aggregated Undo restores the state before the whole burst. */
  previousAtByPaneKey: Record<string, number | null>
  titlesByPaneKey: Record<string, string>
}

export function planMarkSessionsCompleted(
  sessions: readonly GlobalSessionCompletionTarget[],
  state: { sessionCompletedAtByPaneKey: Record<string, number> },
  now: number = Date.now()
): SessionCompletionPlan {
  const patch: Record<string, number> = {}
  const restorePatch: Record<string, number | null> = {}
  const paneKeys: string[] = []
  const titles: string[] = []
  const seen = new Set<string>()

  for (const session of sessions) {
    if (!session.paneKey || seen.has(session.paneKey)) {
      continue
    }
    seen.add(session.paneKey)
    const previousCompletedAt =
      readWebChatMark(state, 'sessionCompletedAtByPaneKey', session.paneKey) ?? null
    const stampedAt = Math.max(previousCompletedAt ?? 0, session.reopenActivityAt, now)
    patch[session.paneKey] = stampedAt
    restorePatch[session.paneKey] = previousCompletedAt
    paneKeys.push(session.paneKey)
    titles.push(session.title)
  }

  return { patch, restorePatch, paneKeys, titles, count: paneKeys.length }
}

/** Merge rapid consecutive completions into a single undo batch while keeping each pane's original pre-batch value. */
export function mergeSessionCompletionUndoBatch(
  current: SessionCompletionUndoBatch | null,
  plan: SessionCompletionPlan
): SessionCompletionUndoBatch {
  const stampedAtByPaneKey: Record<string, number> = {
    ...current?.stampedAtByPaneKey
  }
  const previousAtByPaneKey: Record<string, number | null> = {
    ...current?.previousAtByPaneKey
  }
  const titlesByPaneKey: Record<string, string> = {
    ...current?.titlesByPaneKey
  }

  plan.paneKeys.forEach((paneKey, index) => {
    if (!Object.hasOwn(previousAtByPaneKey, paneKey)) {
      previousAtByPaneKey[paneKey] = plan.restorePatch[paneKey] ?? null
    }
    stampedAtByPaneKey[paneKey] = plan.patch[paneKey]
    titlesByPaneKey[paneKey] = plan.titles[index] ?? ''
  })

  return {
    generation: (current?.generation ?? 0) + 1,
    stampedAtByPaneKey,
    previousAtByPaneKey,
    titlesByPaneKey
  }
}

/** Build an idempotent Undo patch: only restores panes whose current watermark still matches this batch's stamp. */
export function buildSessionCompletionUndoPatch(
  batch: Pick<SessionCompletionUndoBatch, 'stampedAtByPaneKey' | 'previousAtByPaneKey'>,
  currentCompletedAtByPaneKey: Record<string, number>
): Record<string, number | null> {
  const undoPatch: Record<string, number | null> = {}
  for (const [paneKey, stampedAt] of Object.entries(batch.stampedAtByPaneKey)) {
    const current = readWebChatMark(
      { sessionCompletedAtByPaneKey: currentCompletedAtByPaneKey },
      'sessionCompletedAtByPaneKey',
      paneKey
    )
    if (current === stampedAt) {
      undoPatch[paneKey] = batch.previousAtByPaneKey[paneKey] ?? null
    }
  }
  return undoPatch
}

let pendingUndoBatch: SessionCompletionUndoBatch | null = null

export function resetSessionCompletionUndoBatchForTest(): void {
  pendingUndoBatch = null
}

function formatCompletedToastMessage(batch: SessionCompletionUndoBatch): string {
  const paneKeys = Object.keys(batch.stampedAtByPaneKey)
  if (paneKeys.length === 1) {
    const title = batch.titlesByPaneKey[paneKeys[0]]?.trim()
    if (title) {
      return translate(
        'components.sessions.completion.markedSingleWithTitle',
        'Marked "{{title}}" as done',
        { title }
      )
    }
  }
  return translate(
    'components.sessions.completion.markedCount',
    'Marked {{count}} sessions as done',
    {
      count: paneKeys.length,
      defaultValue_one: 'Marked {{count}} session as done'
    }
  )
}

/** Mark one or more sessions completed, acknowledge unread state, and show/aggregate an idempotent Undo toast. */
export function markSessionsCompleted(
  sessions: readonly GlobalSessionCompletionTarget[],
  now: number = Date.now()
): boolean {
  const state = useAppStore.getState()
  const plan = planMarkSessionsCompleted(sessions, state, now)
  if (plan.count === 0) {
    return false
  }
  state.applySessionCompletedAt(plan.patch)
  state.acknowledgeAgents(plan.paneKeys, undefined, 'explicit')

  const nextBatch = mergeSessionCompletionUndoBatch(pendingUndoBatch, plan)
  pendingUndoBatch = nextBatch
  const batchGeneration = nextBatch.generation

  const clearBatchIfCurrent = (): void => {
    if (pendingUndoBatch?.generation === batchGeneration) {
      pendingUndoBatch = null
    }
  }

  toast(formatCompletedToastMessage(nextBatch), {
    id: SESSION_COMPLETE_UNDO_TOAST_ID,
    onDismiss: clearBatchIfCurrent,
    onAutoClose: clearBatchIfCurrent,
    action: {
      label: translate('components.sessions.completion.undo', 'Undo'),
      onClick: () => {
        const batchToUndo = pendingUndoBatch
        pendingUndoBatch = null
        if (!batchToUndo) {
          return
        }
        const current = useAppStore.getState()
        const undoPatch = buildSessionCompletionUndoPatch(
          batchToUndo,
          current.sessionCompletedAtByPaneKey
        )
        if (Object.keys(undoPatch).length > 0) {
          current.applySessionCompletedAt(undoPatch)
        }
      }
    }
  })
  return true
}

/** Move one or more completed sessions back to active immediately. */
export function reopenSessions(paneKeys: readonly string[]): boolean {
  if (paneKeys.length === 0) {
    return false
  }
  const state = useAppStore.getState()
  const patch: Record<string, null> = {}
  for (const paneKey of paneKeys) {
    if (!paneKey) {
      continue
    }
    if (readWebChatMark(state, 'sessionCompletedAtByPaneKey', paneKey) !== undefined) {
      patch[paneKey] = null
    }
  }
  if (Object.keys(patch).length === 0) {
    return false
  }
  state.applySessionCompletedAt(patch)
  return true
}

/** Toggle a single session between active and completed. */
export function toggleSessionCompleted(
  session: Pick<GlobalSessionItem, 'paneKey' | 'title' | 'reopenActivityAt' | 'isCompleted'>,
  now: number = Date.now()
): boolean {
  return session.isCompleted
    ? reopenSessions([session.paneKey])
    : markSessionsCompleted([session], now)
}
