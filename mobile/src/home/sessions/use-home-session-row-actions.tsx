// Shared Global Sessions row actions (open, long-press ActionSheet, Done/Reopen with 5s Undo Toast, Read/Unread).
import { ArrowUpRight, Check, Copy, Eye, EyeOff, Folder, RotateCcw } from 'lucide-react-native'
import { useCallback, useMemo, useState } from 'react'
import { Alert } from 'react-native'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useClipboardWriter } from '../../platform/clipboard/clipboard'
import { useOpenMobileSession } from '../../session/use-open-mobile-session'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import { sessionWriteUnreadReplySchema } from '../../transport/rpc/rpc-uninterpreted-reply-schemas'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { HomeGlobalSessionItem } from './home-global-session-types'
import { formatMobileSessionMeta } from './home-session-worktree-meta'
import {
  buildHomeSessionRouteParams,
  toHomeSessionCompletionTarget
} from './home-session-navigation'
import type { HomeGlobalSessionsHandle } from './use-home-global-sessions'

const sessionActivitySetRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agentActivity.setRead-home-session',
    method: 'agentActivity.setRead',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('agent-activity-read-written', sessionWriteUnreadReplySchema)
  })
)

export type HomeGlobalSessionRowHandlers = Readonly<{
  onOpen: (item: HomeGlobalSessionItem) => void
  onLongPress: (item: HomeGlobalSessionItem) => void
  onComplete: (items: readonly HomeGlobalSessionItem[]) => void
  onReopen: (items: readonly HomeGlobalSessionItem[]) => void
  onSetRead: (items: readonly HomeGlobalSessionItem[], read: boolean) => void
}>

export function useHomeSessionRowActions(args: {
  globalSessions: HomeGlobalSessionsHandle
  clientByHostId: ReadonlyMap<string, RpcClient | null>
  showToast: (text: string) => void
  showActionToast: (text: string, action: { label: string; onPress: () => void }) => void
}) {
  const { globalSessions, clientByHostId, showToast, showActionToast } = args
  const t = useMobileTranslation()
  const openMobileSession = useOpenMobileSession()
  const clipboard = useClipboardWriter()
  const [target, setTarget] = useState<HomeGlobalSessionItem | null>(null)

  const setRead = useCallback(
    (items: readonly HomeGlobalSessionItem[], read: boolean) => {
      const byTarget = new Map<string, HomeGlobalSessionItem[]>()
      for (const item of items) {
        if (item.offline || item.stale) {
          continue
        }
        const list = byTarget.get(item.targetKey) ?? []
        list.push(item)
        byTarget.set(item.targetKey, list)
      }
      for (const group of byTarget.values()) {
        const sample = group[0]
        if (!sample) {
          continue
        }
        const baseClient = clientByHostId.get(sample.hostId) ?? null
        if (!baseClient || baseClient.getState() !== 'connected') {
          continue
        }
        const client = sample.isRelayed
          ? scopeRpcClientToExecutionHost(baseClient, sample.executionHostId)
          : baseClient
        const paneKeys = group.map((item) => item.paneKey)
        void sessionActivitySetRead
          .request(client, { paneKeys, read }, { failWhenDisconnected: true })
          .catch(() => undefined)
      }
    },
    [clientByHostId]
  )

  const open = useCallback(
    (item: HomeGlobalSessionItem, withPane: boolean) => {
      if (item.offline) {
        Alert.alert(
          t('agents.list.offlineTitle', '{{desktop}} is offline', { desktop: item.hostLabel }),
          t('agents.list.offlineMessage', 'Reconnect it to open this agent.')
        )
        return
      }
      if (withPane && item.unread && !item.stale) {
        setRead([item], true)
      }
      openMobileSession(buildHomeSessionRouteParams(item, withPane))
    },
    [openMobileSession, setRead, t]
  )

  const complete = useCallback(
    (items: readonly HomeGlobalSessionItem[]) => {
      const targets = items.map(toHomeSessionCompletionTarget)
      if (!globalSessions.markCompleted(targets)) {
        return
      }
      const message =
        targets.length === 1
          ? t('home.sessions.markedDoneOne', 'Session marked done')
          : t('home.sessions.markedDoneMany', '{{count}} sessions marked done', {
              count: targets.length
            })
      showActionToast(message, {
        label: t('home.sessions.undo', 'Undo'),
        onPress: () => {
          globalSessions.undoBatch()
        }
      })
    },
    [globalSessions, showActionToast, t]
  )

  const reopen = useCallback(
    (items: readonly HomeGlobalSessionItem[]) => {
      const targets = items.map(toHomeSessionCompletionTarget)
      if (!globalSessions.reopenSession(targets)) {
        return
      }
      const message =
        targets.length === 1
          ? t('home.sessions.reopenedOne', 'Session reopened')
          : t('home.sessions.reopenedMany', '{{count}} sessions reopened', {
              count: targets.length
            })
      showActionToast(message, {
        label: t('home.sessions.undo', 'Undo'),
        onPress: () => {
          globalSessions.undoBatch()
        }
      })
    },
    [globalSessions, showActionToast, t]
  )

  const handlers = useMemo<HomeGlobalSessionRowHandlers>(
    () => ({
      onOpen: (item) => open(item, true),
      onLongPress: setTarget,
      onComplete: complete,
      onReopen: reopen,
      onSetRead: setRead
    }),
    [complete, open, reopen, setRead]
  )

  const offlineHint = target?.offline
    ? t('agents.actions.offlineHint', 'Its desktop is offline.')
    : undefined

  const actions = (item: HomeGlobalSessionItem): ActionSheetAction[] => [
    {
      id: 'open',
      label: t('agents.actions.open', 'Open'),
      icon: ArrowUpRight,
      disabled: item.offline,
      hint: offlineHint,
      closeBeforePress: true,
      onPress: () => open(item, true)
    },
    {
      id: 'workspace',
      label: t('agents.actions.goToWorkspace', 'Go to workspace'),
      icon: Folder,
      disabled: item.offline,
      hint: offlineHint,
      closeBeforePress: true,
      onPress: () => open(item, false)
    },
    item.isCompleted
      ? {
          id: 'reopen',
          label: t('home.sessions.reopenAction', 'Reopen session'),
          icon: RotateCcw,
          closeBeforePress: true,
          onPress: () => reopen([item])
        }
      : {
          id: 'complete',
          label: t('home.sessions.markDoneAction', 'Mark as done'),
          icon: Check,
          closeBeforePress: true,
          onPress: () => complete([item])
        },
    ...(!item.offline && !item.stale
      ? [
          {
            id: 'read',
            label: item.unread
              ? t('agents.actions.markRead', 'Mark as read')
              : t('agents.actions.markUnread', 'Mark as unread'),
            icon: item.unread ? Eye : EyeOff,
            closeBeforePress: true,
            onPress: () => setRead([item], item.unread)
          }
        ]
      : []),
    {
      id: 'copy-title',
      label: t('agents.actions.copyTitle', 'Copy title'),
      icon: Copy,
      closeBeforePress: true,
      onPress: () => {
        void clipboard.writeText(item.title).then(
          () => showToast(t('agents.actions.copied', 'Copied')),
          () => Alert.alert(t('agents.actions.copyFailed', 'Couldn’t copy the title'))
        )
      }
    }
  ]

  const sheet = (
    <ActionSheetModal
      visible={target !== null}
      title={target?.title}
      message={
        target
          ? formatMobileSessionMeta(target, { showProject: true, showHost: true }).fullText ||
            undefined
          : undefined
      }
      actions={target ? actions(target) : []}
      onClose={() => setTarget(null)}
    />
  )

  return { handlers, sheet }
}
