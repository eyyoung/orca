import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { translate } from '../i18n/mobile-i18n'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import { sessionTabsListRead } from '../session/tabs/mobile-session-tab-read-operations'
import { sessionTabClose } from '../session/tabs/mobile-session-tab-write-operations'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { ActivityBotIndex } from './activity-bot-index'
import type { ActivityCommandRow } from './activity-row-builder'
import {
  buildActivityCloseConfirmCopy,
  canCloseActivityRowTab,
  matchActivityRowTab,
  parseActivitySessionTabsList
} from './activity-tab-close'

type LockedCloseTarget = Readonly<{
  rowKey: string
  hostId: string
  executionHostId?: ExecutionHostId
  worktreeId: string
  tabId: string
  title: string
  dotState: ActivityCommandRow['dotState']
  isPinned: boolean
  isSplitTerminalPane: boolean
}>

export type UseActivityTabCloseArgs = Readonly<{
  clients: readonly { hostId: string; client: RpcClient }[]
  botIndex?: ActivityBotIndex
  refetchHostAgents: (
    hostId: string,
    executionHostId?: ExecutionHostId,
    cancelRefetch?: boolean
  ) => Promise<void>
  onAddPendingClosedKey: (rowKey: string) => void
  onRemovePendingClosedKey: (rowKey: string) => void
  showToast: (message: string, durationMs?: number) => void
}>

function closeFailureMessage(errorCode: string | undefined): string {
  if (errorCode === 'runtime_unavailable') {
    return translate(
      'session.useCloseActions.closeFailedDesktopNotReady',
      "Couldn't close the tab. Orca on your computer is still loading. Try again in a moment."
    )
  }
  if (errorCode === 'terminal_tab_pinned') {
    return translate('activity.closeTab.pinnedRefused', 'Couldn’t close a pinned tab.')
  }
  if (errorCode === 'tab_not_found') {
    return translate('activity.closeTab.alreadyClosed', 'This session tab is already closed.')
  }
  return translate('session.useCloseActions.closeFailed', "Couldn't close the tab. Try again.")
}

export function useActivityTabClose(args: UseActivityTabCloseArgs) {
  const {
    clients,
    botIndex,
    refetchHostAgents,
    onAddPendingClosedKey,
    onRemovePendingClosedKey,
    showToast
  } = args
  const t = useMobileTranslation()
  const [confirmTarget, setConfirmTarget] = useState<LockedCloseTarget | null>(null)
  const resolvingRef = useRef(false)
  const closingRef = useRef(false)
  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)

  const clientsRef = useRef(clients)
  const botIndexRef = useRef(botIndex)
  useEffect(() => {
    clientsRef.current = clients
    botIndexRef.current = botIndex
  }, [clients, botIndex])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const resolveHostClient = useCallback(
    (hostId: string, executionHostId?: ExecutionHostId): RpcClient | null => {
      const base = clientsRef.current.find((item) => item.hostId === hostId)?.client
      if (!base || base.getState() !== 'connected') {
        return null
      }
      return executionHostId ? scopeRpcClientToExecutionHost(base, executionHostId) : base
    },
    []
  )

  const requestCloseTab = useCallback(
    (row: ActivityCommandRow) => {
      if (!canCloseActivityRowTab(row, botIndexRef.current)) {
        return
      }
      if (resolvingRef.current || closingRef.current) {
        return
      }
      const executionHostId = row.entry.executionHost?.id
      const targetClient = resolveHostClient(row.hostId, executionHostId)
      if (!targetClient) {
        triggerError()
        showToast(closeFailureMessage(undefined))
        return
      }

      const seq = requestSeqRef.current + 1
      requestSeqRef.current = seq
      resolvingRef.current = true

      void sessionTabsListRead
        .request(targetClient, { worktree: `id:${row.entry.worktreeId}` })
        .then((reply) => {
          if (!mountedRef.current || requestSeqRef.current !== seq) {
            return
          }
          if (!reply.ok) {
            triggerError()
            if (reply.error.code === 'worktree_not_found') {
              void refetchHostAgents(row.hostId, executionHostId)
            }
            showToast(closeFailureMessage(reply.error.code))
            return
          }
          const tabs = parseActivitySessionTabsList(sessionTabsListRead.interpret(reply))
          if (!tabs) {
            triggerError()
            showToast(closeFailureMessage(undefined))
            return
          }
          const matched = matchActivityRowTab(row, tabs)
          if (!matched) {
            void refetchHostAgents(row.hostId, executionHostId)
            showToast(closeFailureMessage('tab_not_found'))
            return
          }
          setConfirmTarget({
            rowKey: row.key,
            hostId: row.hostId,
            ...(executionHostId ? { executionHostId } : {}),
            worktreeId: row.entry.worktreeId,
            tabId: matched.tabId,
            title: row.title,
            dotState: row.dotState,
            isPinned: matched.isPinned,
            isSplitTerminalPane: matched.isSplitTerminalPane
          })
        })
        .catch(() => {
          if (!mountedRef.current || requestSeqRef.current !== seq) {
            return
          }
          triggerError()
          showToast(closeFailureMessage(undefined))
        })
        .finally(() => {
          if (requestSeqRef.current === seq) {
            resolvingRef.current = false
          }
        })
    },
    [refetchHostAgents, resolveHostClient, showToast]
  )

  const handleConfirmClose = useCallback(() => {
    const locked = confirmTarget
    if (!locked || closingRef.current) {
      return
    }
    triggerMediumImpact()
    closingRef.current = true
    setConfirmTarget(null)

    const targetClient = resolveHostClient(locked.hostId, locked.executionHostId)
    if (!targetClient) {
      closingRef.current = false
      triggerError()
      showToast(closeFailureMessage(undefined))
      return
    }

    void sessionTabClose
      .request(targetClient, {
        worktree: `id:${locked.worktreeId}`,
        tabId: locked.tabId,
        reason: 'user',
        ...(locked.isPinned ? { force: true } : {})
      })
      .then((reply) => {
        if (!mountedRef.current) {
          return
        }
        const interpreted = sessionTabClose.interpret(reply)
        const succeeded =
          reply.ok && interpreted.accepted && interpreted.value.closed && !interpreted.value.refused
        if (succeeded) {
          onAddPendingClosedKey(locked.rowKey)
          void refetchHostAgents(locked.hostId, locked.executionHostId)
          return
        }
        const errorCode = !reply.ok
          ? reply.error.code
          : interpreted.accepted
            ? interpreted.value.refusalReason
            : undefined
        onRemovePendingClosedKey(locked.rowKey)
        triggerError()
        if (errorCode === 'tab_not_found') {
          void refetchHostAgents(locked.hostId, locked.executionHostId)
        }
        showToast(closeFailureMessage(errorCode))
      })
      .catch(() => {
        if (!mountedRef.current) {
          return
        }
        onRemovePendingClosedKey(locked.rowKey)
        triggerError()
        showToast(closeFailureMessage(undefined))
      })
      .finally(() => {
        closingRef.current = false
      })
  }, [
    confirmTarget,
    onAddPendingClosedKey,
    onRemovePendingClosedKey,
    refetchHostAgents,
    resolveHostClient,
    showToast
  ])

  const copy = confirmTarget
    ? buildActivityCloseConfirmCopy({
        title: confirmTarget.title,
        dotState: confirmTarget.dotState,
        isPinned: confirmTarget.isPinned,
        isSplitTerminalPane: confirmTarget.isSplitTerminalPane,
        t
      })
    : null

  const closeModal = (
    <ConfirmModal
      visible={confirmTarget !== null}
      title={copy?.title ?? ''}
      message={copy?.message}
      confirmLabel={copy?.confirmLabel}
      destructive
      onConfirm={handleConfirmClose}
      onCancel={() => {
        if (!closingRef.current) {
          setConfirmTarget(null)
        }
      }}
    />
  )

  return { requestCloseTab, closeModal }
}
