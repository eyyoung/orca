import { Eye, EyeOff, RotateCcw, Trash2, X } from 'lucide-react-native'
import * as z from 'zod'
import type { SwipeRowAction } from '../components/list/SwipeRowActions'
import type { Translate } from '../i18n/mobile-i18n'
import type { MobilePalette } from '../theme/mobile-theme'
import { extractSessionIdFromPaneKey } from './activity-bot-workers'
import type { ActivityCommandRow } from './activity-row-builder'

export {
  canCloseActivityRowTab,
  type ActivityTabCloseEligibilityRow
} from './activity-tab-close-policy'

export type ActivitySessionTabInfo = Readonly<{
  type: string
  id: string
  title?: string
  isPinned?: boolean
  parentTabId?: string
  leafId?: string
  terminal?: string | null
  ptyId?: string | null
  sessionId?: string
  replacesSessionId?: string
  agentStatusPaneKey?: string
}>

export type MatchedActivityRowTab = Readonly<{
  tabId: string
  isPinned: boolean
  isSplitTerminalPane: boolean
}>

const rawTabSchema = z.looseObject({
  type: z.string(),
  id: z.string().min(1),
  title: z.string().optional(),
  isPinned: z.boolean().optional(),
  parentTabId: z.string().optional(),
  leafId: z.string().optional(),
  terminal: z.string().nullable().optional(),
  ptyId: z.string().nullable().optional(),
  sessionId: z.string().optional(),
  replacesSessionId: z.string().optional(),
  agentStatus: z.looseObject({ paneKey: z.string().optional() }).nullable().optional()
})

const tabsListResultSchema = z.looseObject({
  tabs: z.array(rawTabSchema)
})

export function parseActivitySessionTabsList(raw: unknown): ActivitySessionTabInfo[] | null {
  const parsed = tabsListResultSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  return parsed.data.tabs.map((tab) => ({
    type: tab.type,
    id: tab.id,
    ...(tab.title !== undefined ? { title: tab.title } : {}),
    ...(tab.isPinned !== undefined ? { isPinned: tab.isPinned } : {}),
    ...(tab.parentTabId !== undefined ? { parentTabId: tab.parentTabId } : {}),
    ...(tab.leafId !== undefined ? { leafId: tab.leafId } : {}),
    ...(tab.terminal !== undefined ? { terminal: tab.terminal } : {}),
    ...(tab.ptyId !== undefined ? { ptyId: tab.ptyId } : {}),
    ...(tab.sessionId !== undefined ? { sessionId: tab.sessionId } : {}),
    ...(tab.replacesSessionId !== undefined ? { replacesSessionId: tab.replacesSessionId } : {}),
    ...(tab.agentStatus?.paneKey ? { agentStatusPaneKey: tab.agentStatus.paneKey } : {})
  }))
}

function terminalTabPaneKey(tab: ActivitySessionTabInfo): string {
  return tab.leafId ? `${tab.parentTabId ?? tab.id}:${tab.leafId}` : tab.id
}

function splitTerminalGroupKey(tab: ActivitySessionTabInfo): string {
  return tab.parentTabId ?? tab.id
}

function resolveMatchedTab(
  row: ActivityCommandRow,
  tabs: readonly ActivitySessionTabInfo[]
): ActivitySessionTabInfo | undefined {
  const { paneKey, address, orcaSessionId } = row.entry.agent
  const sessionId = orcaSessionId ?? extractSessionIdFromPaneKey(paneKey)

  const exactPaneMatch = tabs.find(
    (tab) =>
      tab.id === paneKey ||
      (tab.type === 'terminal' && terminalTabPaneKey(tab) === paneKey) ||
      tab.agentStatusPaneKey === paneKey
  )
  if (exactPaneMatch) {
    return exactPaneMatch
  }

  if (address) {
    const handleMatch = tabs.find(
      (tab) => tab.type === 'terminal' && (tab.terminal === address || tab.ptyId === address)
    )
    if (handleMatch) {
      return handleMatch
    }
  }

  if (sessionId) {
    const sessionMatch = tabs.find(
      (tab) =>
        tab.type === 'agent-session' &&
        (tab.sessionId === sessionId || tab.replacesSessionId === sessionId)
    )
    if (sessionMatch) {
      return sessionMatch
    }
  }

  return tabs.find((tab) => paneKey.startsWith(`${tab.id}:`))
}

export function matchActivityRowTab(
  row: ActivityCommandRow,
  tabs: readonly ActivitySessionTabInfo[]
): MatchedActivityRowTab | null {
  const matched = resolveMatchedTab(row, tabs)
  if (!matched) {
    return null
  }
  let isSplitTerminalPane = false
  if (matched.type === 'terminal') {
    const groupKey = splitTerminalGroupKey(matched)
    const siblingCount = tabs.filter(
      (tab) => tab.type === 'terminal' && splitTerminalGroupKey(tab) === groupKey
    ).length
    isSplitTerminalPane =
      siblingCount > 1 ||
      (matched.parentTabId !== undefined &&
        matched.id !== matched.parentTabId &&
        matched.id.includes('::'))
  }
  return {
    tabId: matched.id,
    isPinned: matched.isPinned === true,
    isSplitTerminalPane
  }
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
    : row.locallyCleared && !row.offline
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
