import { useEffect, useRef } from 'react'
import * as z from 'zod'
import { salvagedOptional } from '../../../src/shared/validation/zod-salvage'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import { mergeHostAcknowledgedReads } from './mobile-activity-marks-store'

const acknowledgedReadsSchema = z
  .looseObject({
    ui: z.looseObject({
      acknowledgedAgentsByPaneKey: salvagedOptional(
        'acknowledgedAgentsByPaneKey',
        z.record(z.string(), z.number())
      )
    })
  })
  .transform((reply) => reply.ui.acknowledgedAgentsByPaneKey ?? null)

const hostAcknowledgedReadsRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'ui.acknowledged-agent-reads-or-skip',
    method: 'ui.get',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('ui-acknowledged-reads', acknowledgedReadsSchema)
  })
)

/** Reads `ui.get` once for a connected direct host and merges `acknowledgedAgentsByPaneKey` into the hybrid marks store. */
export async function syncHostAcknowledgedReads(hostId: string, client: RpcClient): Promise<void> {
  try {
    const reply = await hostAcknowledgedReadsRead.request(client)
    const parsed = hostAcknowledgedReadsRead.interpret(reply)
    if (parsed.accepted && parsed.value) {
      mergeHostAcknowledgedReads(hostId, parsed.value)
    }
  } catch {
    // Best-effort baseline read: local marks remain functional without it.
  }
}

/**
 * Syncs `ui.get` `acknowledgedAgentsByPaneKey` once per direct host connection (keyed by connection
 * epoch so reconnects refresh the baseline while renders and focus cycles do not repeat it).
 */
export function useHostAcknowledgedReads(
  clients: readonly { hostId: string; client: RpcClient }[],
  hostStates: Readonly<Record<string, ConnectionState>>,
  hostLastConnected: Readonly<Record<string, number | null>>,
  enabled: boolean
): void {
  const syncedByHostRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    for (const { hostId, client } of clients) {
      if (hostStates[hostId] !== 'connected') {
        continue
      }
      const connectedAt = hostLastConnected[hostId] ?? client.getLastConnectedAt() ?? 1
      if (syncedByHostRef.current.get(hostId) === connectedAt) {
        continue
      }
      syncedByHostRef.current.set(hostId, connectedAt)
      void syncHostAcknowledgedReads(hostId, client).catch(() => {
        if (!cancelled && syncedByHostRef.current.get(hostId) === connectedAt) {
          syncedByHostRef.current.delete(hostId)
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [clients, hostStates, hostLastConnected, enabled])
}
