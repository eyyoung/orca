import { Eye, EyeOff, RotateCcw, Trash2, X } from 'lucide-react-native'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { SwipeRowAction } from '../components/list/SwipeRowActions'
import type { Translate } from '../i18n/mobile-i18n'
import type { MobilePalette } from '../theme/mobile-theme'
import { activityWorkerRowKey, extractAgentSessionId } from './activity-bot-worker-visibility'
import type { ActivityCommandRow } from './activity-row-builder'
import { canSwipeRemoveActivityRow } from './activity-tab-close-policy'

export {
  canCloseActivityRowTab,
  canSwipeRemoveActivityRow,
  isBotActivityRow,
  isSettledClosableBotState,
  type ActivitySwipeRemoveEligibilityRow,
  type ActivityTabCloseEligibilityRow
} from './activity-tab-close-policy'
export {
  inspectActivityRowTabMatch,
  isProtectedActivityTab,
  matchActivityRowTab,
  parseActivitySessionTabsList,
  type ActivityRowTabMatchInspection,
  type ActivitySessionTabInfo,
  type MatchedActivityRowTab
} from './activity-tab-matching'

export type ActivityDismissTarget = Readonly<{
  key: string
  at: number
}>

export function collectActivityRowDismissTargets(
  row: Pick<
    ActivityCommandRow,
    'key' | 'hostId' | 'timeAt' | 'dispatchId' | 'botChatSessionId' | 'entry'
  >
): ActivityDismissTarget[] {
  const keys = new Set<string>([row.key])
  const execHostId = row.entry.executionHost?.id
  const dispatchId = row.dispatchId ?? row.entry.dispatchId
  if (dispatchId) {
    keys.add(activityWorkerRowKey(row.hostId, execHostId, `bot-worker:dispatch:${dispatchId}`))
  }
  const sessionId = extractAgentSessionId(row.entry.agent)
  if (sessionId) {
    keys.add(activityWorkerRowKey(row.hostId, execHostId, chatPaneKey(sessionId)))
  }
  const botChatSessionId = row.botChatSessionId ?? row.entry.botChatSessionId
  if (botChatSessionId) {
    keys.add(activityWorkerRowKey(row.hostId, execHostId, chatPaneKey(botChatSessionId)))
  }
  return [...keys].map((key) => ({ key, at: row.timeAt }))
}

export function collectActivityRowsDismissTargets(
  rows: readonly Pick<
    ActivityCommandRow,
    'key' | 'hostId' | 'timeAt' | 'dispatchId' | 'botChatSessionId' | 'entry'
  >[]
): ActivityDismissTarget[] {
  const maxAtByKey = new Map<string, number>()
  for (const row of rows) {
    for (const target of collectActivityRowDismissTargets(row)) {
      const prev = maxAtByKey.get(target.key)
      if (prev === undefined || target.at > prev) {
        maxAtByKey.set(target.key, target.at)
      }
    }
  }
  return [...maxAtByKey].map(([key, at]) => ({ key, at }))
}

export function isActiveClosingState(dotState: ActivityCommandRow['dotState']): boolean {
  return (
    dotState === 'working' ||
    dotState === 'monitoring' ||
    dotState === 'blocked' ||
    dotState === 'waiting' ||
    dotState === 'permission'
  )
}

export function buildActivityCloseConfirmCopy(args: {
  title: string
  dotState: ActivityCommandRow['dotState']
  isPinned: boolean
  isSplitTerminalPane: boolean
  t: Translate
}): Readonly<{ title: string; message: string; confirmLabel: string }> {
  const { title, dotState, isPinned, isSplitTerminalPane, t } = args
  const active = isActiveClosingState(dotState)
  const heading = active
    ? t('activity.closeTab.activeTitle', 'Stop and close this session?')
    : t('activity.closeTab.settledTitle', 'Close this tab?')
  const confirmLabel = active
    ? t('activity.closeTab.stopAndCloseConfirm', 'Stop & Close')
    : t('activity.closeTab.closeConfirm', 'Close Tab')
  const baseMessage = active
    ? t(
        'activity.closeTab.activeMessage',
        'This will stop the running session for “{{title}}” and close its tab. This action cannot be undone.',
        { title }
      )
    : t(
        'activity.closeTab.settledMessage',
        'This will close the tab for “{{title}}”. This action cannot be undone.',
        { title }
      )
  const notes: string[] = [baseMessage]
  if (isSplitTerminalPane) {
    notes.push(
      t('activity.closeTab.splitPaneNote', 'Only this split terminal pane will be closed.')
    )
  }
  if (isPinned) {
    notes.push(
      t('activity.closeTab.pinnedNote', 'This tab is pinned and will be unpinned and closed.')
    )
  }
  return { title: heading, message: notes.join(' '), confirmLabel }
}

export function buildActivityCloseMissingConfirmCopy(args: {
  title: string
  t: Translate
}): Readonly<{ title: string; message: string; confirmLabel: string }> {
  const { title, t } = args
  return {
    title: t('activity.closeTab.removeMissingTitle', 'Remove missing session?'),
    message: t(
      'activity.closeTab.removeMissingMessage',
      'The tab or workspace for “{{title}}” no longer exists. Remove it from the activity list?',
      { title }
    ),
    confirmLabel: t('activity.closeTab.removeMissingConfirm', 'Remove')
  }
}

export type ActivitySwipeHandlers = Readonly<{
  onSetRead: (rows: readonly ActivityCommandRow[], read: boolean) => void
  onClear: (rows: readonly ActivityCommandRow[]) => void
  onRestore: (rows: readonly ActivityCommandRow[]) => void
  onCloseTab: (row: ActivityCommandRow) => void
  onRemove: (row: ActivityCommandRow) => void
}>

export function buildActivityRowSwipeActions(args: {
  row: ActivityCommandRow
  colors: Pick<MobilePalette, 'statusRed' | 'onStatusRed' | 'accentBlue' | 'onAccent' | 'textMuted'>
  t: Translate
  handlers: ActivitySwipeHandlers
}): Readonly<{
  leadingSwipe?: SwipeRowAction
  trailingSwipe?: SwipeRowAction | readonly SwipeRowAction[]
}> {
  const { row, colors, t, handlers } = args
  const leadingSwipe: SwipeRowAction | undefined = row.canCloseTab
    ? {
        label: t('activity.swipe.close', 'Close'),
        accessibilityLabel: t('activity.actions.closeTab', 'Close tab'),
        icon: X,
        background: colors.statusRed,
        foreground: colors.onStatusRed,
        onPress: () => handlers.onCloseTab(row)
      }
    : canSwipeRemoveActivityRow(row)
      ? {
          label: t('activity.swipe.remove', 'Remove'),
          accessibilityLabel: t('activity.actions.removeFromList', 'Remove from list'),
          icon: Trash2,
          background: colors.statusRed,
          foreground: colors.onStatusRed,
          onPress: () => handlers.onRemove(row)
        }
      : undefined

  let trailingSwipe: SwipeRowAction | readonly SwipeRowAction[] | undefined
  if (row.locallyCleared) {
    trailingSwipe = {
      label: t('activity.actions.restore', 'Restore'),
      accessibilityLabel: t('activity.actions.restore', 'Restore'),
      icon: RotateCcw,
      background: colors.accentBlue,
      foreground: colors.onAccent,
      onPress: () => handlers.onRestore([row])
    }
  } else if (!row.offline) {
    const readAction: SwipeRowAction = {
      label: row.unread ? t('agents.swipe.read', 'Read') : t('agents.swipe.unread', 'Unread'),
      accessibilityLabel: row.unread
        ? t('agents.actions.markRead', 'Mark as read')
        : t('agents.actions.markUnread', 'Mark as unread'),
      icon: row.unread ? Eye : EyeOff,
      background: colors.accentBlue,
      foreground: colors.onAccent,
      onPress: () => handlers.onSetRead([row], row.unread)
    }
    if (row.clearable) {
      const clearAction: SwipeRowAction = {
        label: t('agents.swipe.clear', 'Clear'),
        accessibilityLabel: t('agents.actions.clear', 'Clear from list'),
        icon: X,
        background: colors.textMuted,
        foreground: colors.onAccent,
        onPress: () => handlers.onClear([row])
      }
      trailingSwipe = [readAction, clearAction]
    } else {
      trailingSwipe = readAction
    }
  }

  return {
    ...(leadingSwipe ? { leadingSwipe } : {}),
    ...(trailingSwipe ? { trailingSwipe } : {})
  }
}
