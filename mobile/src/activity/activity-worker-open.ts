import { chatPaneKeySessionId } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { locateBotItemWorker } from '../bots/items/bot-item-worker-open'
import { translate } from '../i18n/mobile-i18n'
import type { MobileSessionRouteParams } from '../session/mobile-session-route'
import { mobileStructuredSessionOpenMessage } from '../session/native-chat/agent-session/mobile-structured-session-open-message'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { ActivityCommandRow } from './activity-row-builder'

export function shouldResolveWorkerByDispatch(row: ActivityCommandRow): boolean {
  if (!row.dispatchId) {
    return false
  }
  if (row.neverStarted || row.synthetic || !row.entry.worktreeId) {
    return true
  }
  const { paneKey, hasLivePty } = row.entry.agent
  if (hasLivePty === true) {
    return false
  }
  return chatPaneKeySessionId(paneKey) === null
}

export async function openActivityRowSession(args: {
  row: ActivityCommandRow
  withPane: boolean
  clients: readonly { hostId: string; client: RpcClient }[]
  openMobileSession: (params: MobileSessionRouteParams) => void
  showToast: (message: string, durationMs?: number) => void
  refetchHostAgents?: (
    hostId: string,
    executionHostId?: ExecutionHostId,
    cancelRefetch?: boolean
  ) => Promise<void>
  current: () => boolean
}): Promise<void> {
  const { row, withPane, clients, openMobileSession, showToast, refetchHostAgents, current } = args
  if (row.neverStarted) {
    showToast(
      translate('activity.workerOpen.neverStarted', 'This worker failed before a session started.')
    )
    return
  }
  if (withPane && shouldResolveWorkerByDispatch(row) && row.dispatchId) {
    const baseClient = clients.find((item) => item.hostId === row.hostId)?.client
    if (!baseClient || baseClient.getState() !== 'connected') {
      showToast(
        translate('activity.workerOpen.offline', 'Reconnect its desktop to open this worker.')
      )
      return
    }
    const scopedClient = row.entry.executionHost
      ? scopeRpcClientToExecutionHost(baseClient, row.entry.executionHost.id)
      : baseClient
    const found = await locateBotItemWorker(scopedClient, row.dispatchId, current)
    if (!current()) {
      return
    }
    if ('failure' in found) {
      const { reason, surface, workspaceKind } = found.failure
      if (reason === 'workspace-missing') {
        void refetchHostAgents?.(row.hostId, row.entry.executionHost?.id)
      }
      showToast(mobileStructuredSessionOpenMessage(reason, row.title, surface, workspaceKind))
      return
    }
    openMobileSession({
      hostId: row.hostId,
      worktreeId: found.worktreeId,
      name: row.entry.workspaceName || row.title,
      ...(row.entry.executionHost ? { executionHost: row.entry.executionHost.id } : {}),
      standalone: true,
      paneKey: found.paneKey
    })
    return
  }

  if (!row.entry.worktreeId) {
    showToast(mobileStructuredSessionOpenMessage('gone', row.title))
    return
  }

  openMobileSession({
    hostId: row.hostId,
    worktreeId: row.entry.worktreeId,
    name: row.entry.workspaceName,
    ...(row.entry.executionHost ? { executionHost: row.entry.executionHost.id } : {}),
    // Home's lists span desktops, so Back returns to them rather than to this desktop's list.
    standalone: true,
    ...(withPane ? { paneKey: row.entry.agent.paneKey } : {})
  })
}
