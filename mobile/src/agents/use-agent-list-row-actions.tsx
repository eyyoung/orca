import { ArrowUpRight, Copy, Eye, EyeOff, Folder, RotateCcw, X } from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import type { ActivityCommandRow } from '../activity/activity-command-model'
import { ActionSheetModal, type ActionSheetAction } from '../components/sheets/ActionSheetModal'
import { TransientToast, useTransientToast } from '../components/feedback/TransientToast'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useClipboardWriter } from '../platform/clipboard/clipboard'
import { useOpenMobileSession } from '../session/use-open-mobile-session'
import type { HostProfile } from '../host-catalog/host-profile'
import type { AgentActivityChange } from './agent-list-rows'
import type {
  AgentActivityFailure,
  AgentActivityRowTarget,
  ApplyAgentActivityOptions
} from './use-agent-activity-writes'

const UNDO_CLEAR_WINDOW_MS = 4_000

export type ActivityRowHandlers = Readonly<{
  onOpen: (row: ActivityCommandRow) => void
  onLongPress: (row: ActivityCommandRow) => void
  onSetRead: (rows: readonly ActivityCommandRow[], read: boolean) => void
  onClear: (rows: readonly ActivityCommandRow[]) => void
  onRestore: (rows: readonly ActivityCommandRow[]) => void
}>

type PendingClearCommit = {
  rows: readonly ActivityCommandRow[]
  previousClearedAt: Record<string, number | undefined>
  timer: ReturnType<typeof setTimeout>
}

/**
 * Tap opens the agent's tab and marks it read; right-swipe toggles read/unread (with headless/relayed
 * fallback); left-swipe clears with a 4-second Undo toast; long-press opens the row action sheet.
 */
export function useAgentListRowActions(
  toastBottomInset: number,
  hosts: readonly HostProfile[],
  applyActivity: (
    rows: readonly AgentActivityRowTarget[],
    change: AgentActivityChange,
    options?: ApplyAgentActivityOptions
  ) => Promise<AgentActivityFailure[]>,
  clearLocalWithUndo: (
    rows: readonly AgentActivityRowTarget[]
  ) => Record<string, number | undefined>,
  restoreClearedLocal: (previousClearedAt: Readonly<Record<string, number | undefined>>) => void
) {
  const t = useMobileTranslation()
  const openMobileSession = useOpenMobileSession()
  const clipboard = useClipboardWriter()
  const { message, action, showToast, showActionToast } = useTransientToast()
  const [target, setTarget] = useState<ActivityCommandRow | null>(null)
  const pendingClearRef = useRef<PendingClearCommit | null>(null)

  const open = useCallback(
    (row: ActivityCommandRow, withPane: boolean) =>
      openMobileSession({
        hostId: row.hostId,
        worktreeId: row.entry.worktreeId,
        name: row.entry.workspaceName,
        ...(row.entry.executionHost ? { executionHost: row.entry.executionHost.id } : {}),
        // Home's lists span desktops, so Back returns to them rather than to this desktop's list.
        standalone: true,
        ...(withPane ? { paneKey: row.entry.agent.paneKey } : {})
      }),
    [openMobileSession]
  )

  const reportFailures = useCallback(
    (failures: readonly AgentActivityFailure[]) => {
      const failure = failures[0]
      if (!failure) {
        return
      }
      const desktop = hosts.find((host) => host.id === failure.hostId)?.name
      showToast(
        failure.needsDesktopWindow && desktop
          ? t('agents.activity.needsWindow', 'Couldn’t update. Open Orca on {{desktop}}.', {
              desktop
            })
          : t('agents.activity.failed', 'Couldn’t update the agent list.')
      )
    },
    [hosts, showToast, t]
  )

  const commitClearNow = useCallback(
    (pending: PendingClearCommit) => {
      clearTimeout(pending.timer)
      if (pendingClearRef.current === pending) {
        pendingClearRef.current = null
      }
      void applyActivity(pending.rows, { cleared: true }, { skipLocalMark: true }).then(
        reportFailures
      )
    },
    [applyActivity, reportFailures]
  )

  // Flush any uncommitted clear on unmount so edits are never silently lost.
  useEffect(
    () => () => {
      const pending = pendingClearRef.current
      if (pending) {
        clearTimeout(pending.timer)
        pendingClearRef.current = null
        void applyActivity(pending.rows, { cleared: true }, { skipLocalMark: true })
      }
    },
    [applyActivity]
  )

  const handleSetRead = useCallback(
    (rows: readonly ActivityCommandRow[], read: boolean) => {
      const eligible = rows.filter((row) => !row.offline && !row.locallyCleared)
      if (eligible.length === 0) {
        return
      }
      void applyActivity(eligible, { unread: !read }).then(reportFailures)
    },
    [applyActivity, reportFailures]
  )

  const handleClear = useCallback(
    (rows: readonly ActivityCommandRow[]) => {
      const clearable = rows.filter((row) => row.clearable && !row.offline)
      if (clearable.length === 0) {
        return
      }
      if (pendingClearRef.current) {
        commitClearNow(pendingClearRef.current)
      }
      const previousClearedAt = clearLocalWithUndo(clearable)
      const pending: PendingClearCommit = {
        rows: clearable,
        previousClearedAt,
        timer: setTimeout(() => commitClearNow(pending), UNDO_CLEAR_WINDOW_MS)
      }
      pendingClearRef.current = pending
      const toastText =
        clearable.length === 1
          ? t('activity.toast.clearedOne', 'Cleared from activity')
          : t('activity.toast.clearedMany', 'Cleared {{count}} items', { count: clearable.length })
      showActionToast(
        toastText,
        {
          label: t('common.undo', 'Undo'),
          onPress: () => {
            if (pendingClearRef.current === pending) {
              clearTimeout(pending.timer)
              pendingClearRef.current = null
            }
            restoreClearedLocal(pending.previousClearedAt)
          }
        },
        UNDO_CLEAR_WINDOW_MS
      )
    },
    [clearLocalWithUndo, commitClearNow, restoreClearedLocal, showActionToast, t]
  )

  const handleRestore = useCallback(
    (rows: readonly ActivityCommandRow[]) => {
      if (rows.length === 0) {
        return
      }
      const restoredKeys = new Set(rows.map((row) => row.key))
      const pending = pendingClearRef.current
      if (pending) {
        const remaining = pending.rows.filter((row) => !restoredKeys.has(row.key))
        if (remaining.length === 0) {
          clearTimeout(pending.timer)
          pendingClearRef.current = null
        } else if (remaining.length !== pending.rows.length) {
          pending.rows = remaining
        }
      }
      restoreClearedLocal(Object.fromEntries(rows.map((row) => [row.key, undefined])))
      showToast(t('activity.toast.restored', 'Restored to activity'))
    },
    [restoreClearedLocal, showToast, t]
  )

  const handlers = useMemo<ActivityRowHandlers>(
    () => ({
      onOpen: (row) => {
        if (row.unread && !row.offline) {
          void applyActivity([row], { unread: false })
        }
        open(row, true)
      },
      onLongPress: setTarget,
      onSetRead: handleSetRead,
      onClear: handleClear,
      onRestore: handleRestore
    }),
    [applyActivity, handleClear, handleRestore, handleSetRead, open]
  )

  const title = target?.title
  const offlineHint = target?.offline
    ? t('agents.actions.offlineHint', 'Its desktop is offline.')
    : undefined
  const actions = (row: ActivityCommandRow): ActionSheetAction[] => [
    {
      id: 'open',
      label: t('agents.actions.open', 'Open'),
      icon: ArrowUpRight,
      disabled: row.offline,
      hint: offlineHint,
      closeBeforePress: true,
      onPress: () => handlers.onOpen(row)
    },
    {
      id: 'workspace',
      label: t('agents.actions.goToWorkspace', 'Go to workspace'),
      icon: Folder,
      disabled: row.offline,
      hint: offlineHint,
      closeBeforePress: true,
      onPress: () => open(row, false)
    },
    ...(!row.offline && !row.locallyCleared
      ? [
          {
            id: 'read',
            label: row.unread
              ? t('agents.actions.markRead', 'Mark as read')
              : t('agents.actions.markUnread', 'Mark as unread'),
            icon: row.unread ? Eye : EyeOff,
            onPress: () => handlers.onSetRead([row], row.unread)
          }
        ]
      : []),
    {
      id: 'copy-title',
      label: t('agents.actions.copyTitle', 'Copy title'),
      icon: Copy,
      closeBeforePress: true,
      onPress: () => {
        void clipboard.writeText(title ?? '').then(
          () => showToast(t('agents.actions.copied', 'Copied')),
          () => Alert.alert(t('agents.actions.copyFailed', 'Couldn’t copy the title'))
        )
      }
    },
    ...(row.locallyCleared
      ? [
          {
            id: 'restore',
            label: t('activity.actions.restore', 'Restore'),
            icon: RotateCcw,
            onPress: () => handlers.onRestore([row])
          }
        ]
      : row.clearable && !row.offline
        ? [
            {
              id: 'clear',
              label: t('agents.actions.clear', 'Clear from list'),
              icon: X,
              onPress: () => handlers.onClear([row])
            }
          ]
        : [])
  ]
  const sheet = (
    <>
      <ActionSheetModal
        visible={target !== null}
        title={title}
        message={target?.entry.workspaceName}
        actions={target ? actions(target) : []}
        onClose={() => setTarget(null)}
      />
      <TransientToast message={message} action={action} bottomInset={toastBottomInset} />
    </>
  )
  return { handlers, sheet }
}
