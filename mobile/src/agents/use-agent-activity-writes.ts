import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as z from 'zod'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import {
  clearManualUnreadMarks,
  markActivityRowsCleared,
  markActivityRowsRead,
  markActivityRowsUnread,
  restoreActivityRowsCleared
} from '../activity/mobile-activity-marks-store'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { SendRequestOptions } from '../transport/rpc/unvalidated-rpc-request-port'
import { scopeRpcClientToExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { AgentActivityChange, AgentListRow } from './agent-list-rows'

// The host's bound on one request's pane keys.
const PANE_KEYS_PER_REQUEST = 500
const applied = rpcResultVariant('applied', z.object({ applied: z.literal(true) }))

const WINDOWLESS_ACTIVITY_ERROR_CODES = [
  'agent_activity_needs_desktop_window',
  'agent_activity_not_ready',
  'renderer_unavailable',
  'agent_activity_timeout'
] as const

export function isWindowlessActivityError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  return WINDOWLESS_ACTIVITY_ERROR_CODES.some((code) => error.message.includes(code))
}

const agentActivitySetReadWrite = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agentActivity.mobile-set-read',
    method: 'agentActivity.setRead',
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: applied
  })
)
const agentActivityClearWrite = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agentActivity.mobile-clear',
    method: 'agentActivity.clear',
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: applied
  })
)

export type AgentActivityFailure = Readonly<{ hostId: string; needsDesktopWindow: boolean }>

export type AgentActivityRowTarget = Pick<AgentListRow, 'key' | 'hostId' | 'timeAt'> & {
  entry: Pick<AgentListRow['entry'], 'executionHost'> & {
    agent: Pick<AgentListRow['entry']['agent'], 'paneKey' | 'activity'>
  }
}

export async function sendAgentActivity(
  client: RpcClient,
  paneKeys: string[],
  change: AgentActivityChange,
  options?: SendRequestOptions & { upToTimestamp?: number }
): Promise<void> {
  const { upToTimestamp, ...requestOptions } = options ?? {}
  for (let start = 0; start < paneKeys.length; start += PANE_KEYS_PER_REQUEST) {
    const chunk = paneKeys.slice(start, start + PANE_KEYS_PER_REQUEST)
    if ('cleared' in change) {
      agentActivityClearWrite.interpret(
        await agentActivityClearWrite.request(client, { paneKeys: chunk }, requestOptions)
      )
    } else {
      agentActivitySetReadWrite.interpret(
        await agentActivitySetReadWrite.request(
          client,
          {
            paneKeys: chunk,
            read: !change.unread,
            ...(!change.unread && upToTimestamp !== undefined ? { upToTimestamp } : {})
          },
          requestOptions
        )
      )
    }
  }
}

type TargetBatch = {
  hostId: string
  executionHostId?: ExecutionHostId
  rows: AgentActivityRowTarget[]
}

function groupRowsByTarget(rows: readonly AgentActivityRowTarget[]): TargetBatch[] {
  const batches = new Map<string, TargetBatch>()
  for (const row of rows) {
    const executionHostId = row.entry.executionHost?.id
    const batchKey = executionHostId ? `${row.hostId}\0${executionHostId}` : row.hostId
    const existing = batches.get(batchKey)
    if (existing) {
      existing.rows.push(row)
    } else {
      batches.set(batchKey, { hostId: row.hostId, executionHostId, rows: [row] })
    }
  }
  return [...batches.values()]
}

export type ApplyAgentActivityOptions = Readonly<{
  /** Skip optimistic local write (used when committing a clear after its Undo window expires). */
  skipLocalMark?: boolean
}>

/**
 * Optimistically persists read/unread/clear in the local hybrid marks store and writes through to
 * each row's execution host (routing relayed sub-hosts via `scopeRpcClientToExecutionHost`).
 * Headless windowless errors on unread silently degrade to the local `manualUnreadAt` mark.
 */
export function useAgentActivityWrites(
  clients: readonly { hostId: string; client: RpcClient }[],
  refetchHost: (hostId: string, executionHostId?: ExecutionHostId) => Promise<void>
) {
  const [pending, setPending] = useState<
    Readonly<Record<string, { change: AgentActivityChange; token: number }>>
  >({})
  const tokenRef = useRef(0)
  const clientsRef = useRef(clients)
  useEffect(() => {
    clientsRef.current = clients
  }, [clients])

  const apply = useCallback(
    async (
      rows: readonly AgentActivityRowTarget[],
      change: AgentActivityChange,
      options?: ApplyAgentActivityOptions
    ): Promise<AgentActivityFailure[]> => {
      if (rows.length === 0) {
        return []
      }
      if (!options?.skipLocalMark) {
        if ('cleared' in change) {
          markActivityRowsCleared(rows.map((row) => ({ key: row.key, at: row.timeAt })))
        } else if (change.unread) {
          markActivityRowsUnread(rows.map((row) => ({ key: row.key, turnAt: row.timeAt })))
        } else {
          markActivityRowsRead(rows.map((row) => ({ key: row.key, at: row.timeAt })))
        }
      }
      tokenRef.current += 1
      const token = tokenRef.current
      const batches = groupRowsByTarget(rows)
      setPending((previous) => ({
        ...previous,
        ...Object.fromEntries(rows.map((row) => [row.key, { change, token }]))
      }))
      const settleBatch = (batchRows: readonly AgentActivityRowTarget[]) => {
        const keys = new Set(batchRows.map((row) => row.key))
        setPending((previous) =>
          Object.fromEntries(
            Object.entries(previous).filter(
              ([key, entry]) => entry.token !== token || !keys.has(key)
            )
          )
        )
      }
      const outcomes = await Promise.all(
        batches.map(async (batch): Promise<AgentActivityFailure | null> => {
          try {
            const desktopClient = clientsRef.current.find(
              (entry) => entry.hostId === batch.hostId
            )?.client
            if (!desktopClient) {
              return null
            }
            const targetClient = batch.executionHostId
              ? scopeRpcClientToExecutionHost(desktopClient, batch.executionHostId)
              : desktopClient
            const paneKeys = batch.rows.map((row) => row.entry.agent.paneKey)
            const upToTimestamp = Math.max(...batch.rows.map((row) => row.timeAt), 0)
            await sendAgentActivity(
              targetClient,
              paneKeys,
              change,
              upToTimestamp > 0 ? { upToTimestamp } : undefined
            )
            await refetchHost(batch.hostId, batch.executionHostId)
            // Once a desktop window accepts unread, drop local manual override so later desktop reads win.
            if (!('cleared' in change) && change.unread && !batch.executionHostId) {
              const desktopOwnedKeys = batch.rows
                .filter((row) => row.entry.agent.activity?.listed === true)
                .map((row) => row.key)
              clearManualUnreadMarks(desktopOwnedKeys)
            }
            return null
          } catch (error) {
            const windowless = isWindowlessActivityError(error)
            if (windowless) {
              // Headless desktop or relayed sub-host: local hybrid mark already holds the state.
              return null
            }
            await refetchHost(batch.hostId, batch.executionHostId)
            return {
              hostId: batch.hostId,
              needsDesktopWindow: false
            }
          } finally {
            settleBatch(batch.rows)
          }
        })
      )
      return outcomes.filter((outcome): outcome is AgentActivityFailure => outcome !== null)
    },
    [refetchHost]
  )

  const clearLocalWithUndo = useCallback(
    (rows: readonly AgentActivityRowTarget[]): Record<string, number | undefined> =>
      markActivityRowsCleared(rows.map((row) => ({ key: row.key, at: row.timeAt }))),
    []
  )

  const restoreClearedLocal = useCallback(
    (previousClearedAt: Readonly<Record<string, number | undefined>>) => {
      restoreActivityRowsCleared(previousClearedAt)
    },
    []
  )

  const pendingActivity = useMemo(
    () => Object.fromEntries(Object.entries(pending).map(([key, entry]) => [key, entry.change])),
    [pending]
  )
  return { pendingActivity, apply, clearLocalWithUndo, restoreClearedLocal }
}
