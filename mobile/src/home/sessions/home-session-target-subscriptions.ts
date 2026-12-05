// Live subscription helpers for paired relay lists, target session feeds, and relayed child worktrees.
import {
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOSTS_CHANGED_EVENT_RUNTIME_CAPABILITY
} from '../../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { mobileStructuredSessionStatusFeed } from '../../session/native-chat/agent-session/mobile-structured-session-status-feed'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { relaysToServers } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { relayHostsFeed } from '../../worktree/execution-hosts/relay-hosts-feed'
import { ServerRowSnapshots } from '../../worktree/execution-hosts/server-workspaces'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeSessionTarget } from './home-global-session-types'
import { homeSessionTabsFeed, readRelayedChildWorktrees } from './home-session-tabs-feed'

export type HostCapsInfo = Readonly<{
  capabilities: readonly string[]
  installationId?: string
}>

export function subscribePairedRelayLists(
  hosts: readonly { id: string; name: string }[],
  clientByHostId: ReadonlyMap<string, RpcClient | null>,
  hostStates: Readonly<Record<string, ConnectionState>>,
  pairedCapsByHostId: ReadonlyMap<string, HostCapsInfo>,
  onHostList: (hostId: string, listed: readonly MobileRelayHost[]) => void
): () => void {
  const cleanups: (() => void)[] = []
  for (const host of hosts) {
    const client = clientByHostId.get(host.id) ?? null
    if (hostStates[host.id] !== 'connected' || !client) {
      continue
    }
    const caps = pairedCapsByHostId.get(host.id)?.capabilities
    if (!caps || !relaysToServers(client, caps)) {
      continue
    }
    const feed = relayHostsFeed(client)
    const pushed = caps.includes(MOBILE_RELAY_HOSTS_CHANGED_EVENT_RUNTIME_CAPABILITY)
    const sync = (): void => {
      const listed = feed.getSnapshot()
      if (listed !== null) {
        onHostList(host.id, listed)
      }
    }
    sync()
    cleanups.push(feed.subscribe(sync, pushed))
    void feed.read().then(sync)
  }
  return () => {
    for (const cleanup of cleanups) {
      cleanup()
    }
  }
}

export function subscribeTargetSessionFeeds(
  targets: readonly HomeSessionTarget[],
  onChange: () => void
): () => void {
  const cleanups: (() => void)[] = []
  for (const target of targets) {
    if (!target.connected || !target.client) {
      continue
    }
    cleanups.push(homeSessionTabsFeed(target.client).subscribe(onChange))
    cleanups.push(mobileStructuredSessionStatusFeed(target.client).subscribe(onChange))
  }
  return () => {
    for (const cleanup of cleanups) {
      cleanup()
    }
  }
}

export function subscribeRelayedChildWorktrees(args: {
  targets: readonly HomeSessionTarget[]
  relayedHostsByPairedHostId: ReadonlyMap<string, readonly MobileRelayHost[]>
  pairedCapsByHostId: ReadonlyMap<string, HostCapsInfo>
  serverRowSnapshots: Map<string, ServerRowSnapshots>
  onRows: (targetKey: string, rows: readonly Worktree[]) => void
}): () => void {
  let cancelled = false
  const cleanups: (() => void)[] = []
  const relayedByParent = new Map<
    string,
    {
      parentClient: RpcClient
      deltas: boolean
      children: { targetKey: string; childHost: MobileRelayHost; childClient: RpcClient }[]
    }
  >()

  for (const target of args.targets) {
    if (!target.isRelayed || !target.connected || !target.client || !target.parentClient) {
      continue
    }
    const childHost = args.relayedHostsByPairedHostId
      .get(target.hostId)
      ?.find((entry) => entry.hostId === target.executionHostId)
    if (!childHost) {
      continue
    }
    let group = relayedByParent.get(target.hostId)
    if (!group) {
      const parentCaps = args.pairedCapsByHostId.get(target.hostId)?.capabilities ?? []
      group = {
        parentClient: target.parentClient,
        deltas: parentCaps.includes(MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY),
        children: []
      }
      relayedByParent.set(target.hostId, group)
    }
    group.children.push({ targetKey: target.targetKey, childHost, childClient: target.client })
  }

  for (const [hostId, group] of relayedByParent) {
    let snapshots = args.serverRowSnapshots.get(hostId)
    if (!snapshots || snapshots.deltas !== group.deltas) {
      snapshots = new ServerRowSnapshots(group.deltas)
      args.serverRowSnapshots.set(hostId, snapshots)
    }
    const activeSnapshots = snapshots
    const fetchChildren = (onlyHostId?: string): void => {
      for (const child of group.children) {
        if (onlyHostId && child.childHost.hostId !== onlyHostId) {
          continue
        }
        void readRelayedChildWorktrees({
          parentClient: group.parentClient,
          childHost: child.childHost,
          childClient: child.childClient,
          snapshots: activeSnapshots
        }).then((rows) => {
          if (cancelled || rows === null) {
            return
          }
          args.onRows(child.targetKey, rows)
        })
      }
    }
    fetchChildren()
    cleanups.push(
      subscribeSharedClientEvents(group.parentClient, (event) => {
        if (event.type === 'relayHostRowsChanged') {
          fetchChildren(event.hostId)
        } else if (event.type === 'relayHostsChanged') {
          fetchChildren()
        }
      })
    )
  }

  return () => {
    cancelled = true
    for (const cleanup of cleanups) {
      cleanup()
    }
  }
}
