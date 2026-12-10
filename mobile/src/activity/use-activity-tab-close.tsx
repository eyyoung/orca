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
  buildActivityCloseMissingConfirmCopy,
  canCloseActivityRowTab,
  collectActivityRowDismissTargets,
  inspectActivityRowTabMatch,
  isBotActivityRow,
  isProtectedActivityTab,
  parseActivitySessionTabsList,
  type ActivityDismissTarget,
  type ActivitySessionTabInfo
} from './activity-tab-close'
import { dismissActivityRows } from './mobile-activity-dismissed-store'

type ConfirmTarget =
  | Readonly<{
      kind: 'close-tab'
      rowKey: string
      hostId: string
      executionHostId?: ExecutionHostId
      worktreeId: string
      tabId: string
      title: string
      dotState: ActivityCommandRow['dotState']
      isPinned: boolean
      isSplitTerminalPane: boolean
      row: ActivityCommandRow
      matchedTab: ActivitySessionTabInfo
      dismissOnClose: boolean
      dismissTargets: readonly ActivityDismissTarget[]
    }>
  | Readonly<{
      kind: 'remove-missing'
      rowKey: string
      hostId: string
      executionHostId?: ExecutionHostId
      title: string
      timeAt: number
      dismissTargets: readonly ActivityDismissTarget[]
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
  onDismissMissingRow?: (entry: { key: string; at: number }) => void
  onDismissEntries?: (entries: readonly ActivityDismissTarget[]) => void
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
    onDismissMissingRow,
    onDismissEntries,
    showToast
  } = args
  const t = useMobileTranslation()
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null)
  const resolvingRef = useRef(false)
  const closingRef = useRef(false)
  const handledInConfirmRef = useRef(false)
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

  const persistDismissTargets = useCallback(
    (targets: readonly ActivityDismissTarget[]) => {
      if (targets.length === 0) {
        return
      }
      if (onDismissEntries) {
        onDismissEntries(targets)
      } else if (onDismissMissingRow) {
        for (const target of targets) {
          onDismissMissingRow(target)
        }
      } else {
        dismissActivityRows(targets)
      }
    },
    [onDismissEntries, onDismissMissingRow]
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
            if (reply.error.code === 'worktree_not_found') {
              if (!canCloseActivityRowTab(row, botIndexRef.current)) {
                return
              }
              handledInConfirmRef.current = false
              setConfirmTarget({
                kind: 'remove-missing',
                rowKey: row.key,
                hostId: row.hostId,
                ...(executionHostId ? { executionHostId } : {}),
                title: row.title,
                timeAt: row.timeAt,
                dismissTargets: collectActivityRowDismissTargets(row)
              })
              return
            }
            triggerError()
            showToast(closeFailureMessage(reply.error.code))
            return
          }
          const tabs = parseActivitySessionTabsList(sessionTabsListRead.interpret(reply))
          if (!tabs) {
            triggerError()
            showToast(closeFailureMessage(undefined))
            return
          }
          if (!canCloseActivityRowTab(row, botIndexRef.current)) {
            return
          }
          const inspection = inspectActivityRowTabMatch(row, tabs, botIndexRef.current)
          if (inspection.kind === 'protected') {
            return
          }
          if (inspection.kind === 'missing') {
            handledInConfirmRef.current = false
            setConfirmTarget({
              kind: 'remove-missing',
              rowKey: row.key,
              hostId: row.hostId,
              ...(executionHostId ? { executionHostId } : {}),
              title: row.title,
              timeAt: row.timeAt,
              dismissTargets: collectActivityRowDismissTargets(row)
            })
            return
          }
          if (isProtectedActivityTab(row, inspection.tab, botIndexRef.current)) {
            return
          }
          handledInConfirmRef.current = false
          setConfirmTarget({
            kind: 'close-tab',
            rowKey: row.key,
            hostId: row.hostId,
            ...(executionHostId ? { executionHostId } : {}),
            worktreeId: row.entry.worktreeId,
            tabId: inspection.match.tabId,
            title: row.title,
            dotState: row.dotState,
            isPinned: inspection.match.isPinned,
            isSplitTerminalPane: inspection.match.isSplitTerminalPane,
            row,
            matchedTab: inspection.tab,
            dismissOnClose: isBotActivityRow(row, botIndexRef.current),
            dismissTargets: collectActivityRowDismissTargets(row)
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
    [resolveHostClient, showToast]
  )

  const handleConfirmClose = useCallback(() => {
    const locked = confirmTarget
    if (!locked) {
      return
    }
    if (locked.kind === 'remove-missing') {
      handledInConfirmRef.current = true
      triggerMediumImpact()
      setConfirmTarget(null)
      persistDismissTargets(locked.dismissTargets)
      void refetchHostAgents(locked.hostId, locked.executionHostId)
      return
    }
    if (closingRef.current) {
      return
    }
    if (
      !canCloseActivityRowTab(locked.row, botIndexRef.current) ||
      isProtectedActivityTab(locked.row, locked.matchedTab, botIndexRef.current)
    ) {
      handledInConfirmRef.current = false
      setConfirmTarget(null)
      return
    }
    handledInConfirmRef.current = true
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
          if (locked.dismissOnClose || isBotActivityRow(locked.row, botIndexRef.current)) {
            persistDismissTargets(locked.dismissTargets)
          }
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
        if (errorCode === 'tab_not_found' || errorCode === 'worktree_not_found') {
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
    persistDismissTargets,
    refetchHostAgents,
    resolveHostClient,
    showToast
  ])

  const handleCancelModal = useCallback(() => {
    if (closingRef.current) {
      return
    }
    const wasConfirmed = handledInConfirmRef.current
    handledInConfirmRef.current = false
    if (!wasConfirmed && confirmTarget?.kind === 'remove-missing') {
      void refetchHostAgents(confirmTarget.hostId, confirmTarget.executionHostId)
    }
    setConfirmTarget(null)
  }, [confirmTarget, refetchHostAgents])

  const copy = confirmTarget
    ? confirmTarget.kind === 'remove-missing'
      ? buildActivityCloseMissingConfirmCopy({ title: confirmTarget.title, t })
      : buildActivityCloseConfirmCopy({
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
      onCancel={handleCancelModal}
    />
  )

  return { requestCloseTab, closeModal }
}
