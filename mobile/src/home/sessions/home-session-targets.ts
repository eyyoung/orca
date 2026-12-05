// Host target discovery, relay deduplication, capability probes, lineage reads, and relayed worktree reads.
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type {
  WorkspaceLineage,
  WorktreeLineage
} from '../../../../src/shared/worktree/lineage-types'
import { workspaceLineageRead } from '../../bots/host-bots-operations'
import { readHostMethodReply } from '../../host-screen/sidebar-feed/host-sidebar-feed-operations'
import { decodeHostStatusReply, readHostStatusReply } from '../../query/host-status-query'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { readWorktreeCatalogSnapshot } from '../../worktree/catalog/worktree-catalog-snapshot-client'
import {
  relaysToServers,
  scopeRpcClientToExecutionHost
} from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { ServerRowSnapshots } from '../../worktree/execution-hosts/server-workspaces'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeSessionTargetKey, type HomeSessionTarget } from './home-global-session-types'

export type HomeTargetLineageSnapshot = Readonly<{
  lineage: Readonly<Record<string, WorktreeLineage>>
  workspaceLineage: Readonly<Record<string, WorkspaceLineage>>
}>

export type PairedHomeHostInput = Readonly<{
  id: string
  name: string
  client: RpcClient | null
  connected: boolean
  installationId?: string
  capabilities?: readonly string[]
}>

/**
 * Resolves deduplicated session targets across all paired hosts and their ready relayed children.
 * Directly paired hosts win over relayed copies with the same installationId; first ready relay wins across desktops.
 */
export function selectHomeSessionTargets(args: {
  pairedHosts: readonly PairedHomeHostInput[]
  relayedHostsByPairedHostId: ReadonlyMap<string, readonly MobileRelayHost[]>
  extraDirectInstallationIds?: ReadonlySet<string>
}): HomeSessionTarget[] {
  const directInstallations = new Set<string>(args.extraDirectInstallationIds)
  for (const host of args.pairedHosts) {
    if (host.installationId) {
      directInstallations.add(host.installationId)
    }
  }
  const seenRelayedInstallations = new Set<string>()
  const targets: HomeSessionTarget[] = []

  for (const host of args.pairedHosts) {
    targets.push({
      targetKey: homeSessionTargetKey(host.id, LOCAL_EXECUTION_HOST_ID),
      hostId: host.id,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      hostLabel: host.name,
      ...(host.installationId ? { installationId: host.installationId } : {}),
      isRelayed: false,
      connected: host.connected,
      client: host.client
    })

    if (!host.connected || !host.client) {
      continue
    }
    if (host.capabilities && !relaysToServers(host.client, host.capabilities)) {
      continue
    }
    const relayedHosts = args.relayedHostsByPairedHostId.get(host.id) ?? []
    for (const child of relayedHosts) {
      if (child.relay !== 'ready') {
        continue
      }
      if (child.installationId) {
        if (
          directInstallations.has(child.installationId) ||
          seenRelayedInstallations.has(child.installationId)
        ) {
          continue
        }
        seenRelayedInstallations.add(child.installationId)
      }
      targets.push({
        targetKey: homeSessionTargetKey(host.id, child.hostId),
        hostId: host.id,
        executionHostId: child.hostId,
        hostLabel: child.label,
        parentHostLabel: host.name,
        ...(child.installationId ? { installationId: child.installationId } : {}),
        isRelayed: true,
        connected: true,
        client: scopeRpcClientToExecutionHost(host.client, child.hostId),
        parentClient: host.client
      })
    }
  }

  return targets
}

/** Reads host capabilities and installationId from status.get (sharing the per-connection status cache). */
export async function readHomeTargetCapabilities(
  client: RpcClient
): Promise<{ capabilities: readonly string[]; installationId?: string } | null> {
  try {
    const reply = await readHostStatusReply(client, { failWhenDisconnected: true })
    const decoded = decodeHostStatusReply(reply)?.status
    if (!decoded) {
      return null
    }
    return {
      capabilities: decoded.capabilities ?? [],
      ...(decoded.hostDescriptor?.installationId
        ? { installationId: decoded.hostDescriptor.installationId }
        : {})
    }
  } catch {
    return null
  }
}

/** Reads worktree.lineageList for a target host (direct or executionHost-scoped), returning null if unsupported. */
export async function readHomeTargetLineage(
  client: RpcClient
): Promise<HomeTargetLineageSnapshot | null> {
  try {
    const reply = await workspaceLineageRead.request(client, undefined, {
      failWhenDisconnected: true
    })
    const read = readHostMethodReply(reply, workspaceLineageRead.interpret)
    return read.kind === 'answered'
      ? {
          lineage: read.value.lineage,
          workspaceLineage: read.value.workspaceLineage
        }
      : null
  } catch {
    return null
  }
}

/** Reads relayed child worktrees via mobileRelay.hosts.worktrees on its parent desktop, falling back to scoped worktree.ps. */
export async function readRelayedChildWorktrees(args: {
  parentClient: RpcClient
  childHost: MobileRelayHost
  childClient: RpcClient
  snapshots: ServerRowSnapshots
}): Promise<readonly Worktree[] | null> {
  const [relayedRows] = await args.snapshots
    .read(args.parentClient, [args.childHost])
    .catch(() => [null])
  if (relayedRows !== null) {
    return relayedRows
  }
  try {
    const direct = await readWorktreeCatalogSnapshot(args.childClient, undefined)
    return direct.worktrees
  } catch {
    return null
  }
}
