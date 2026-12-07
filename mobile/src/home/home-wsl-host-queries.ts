import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import {
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
} from '../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { defineHostQuery } from '../query/host-query'
import { hostQueryKey } from '../query/host-query-key'
import { decodeHostStatusReply, readHostStatusReply } from '../query/host-status-query'
import { relaysToServers } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { relayHostsFeed } from '../worktree/execution-hosts/relay-hosts-feed'
import { ServerRowSnapshots } from '../worktree/execution-hosts/server-workspaces'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { homeRelayedHosts, type HomeRelayedDesktopRead } from './home-wsl-host-agents'

// Same pace as the workspace list's poll; a busy agent's notices can arrive many times a second.
export const HOME_RELAYED_REFRESH_FLOOR_MS = 3000
// Gentle fallback polling for older relayed sub-hosts that do not announce relayHostRowsChanged.
export const HOME_RELAYED_FALLBACK_POLL_MS = 15_000

const EMPTY_RELAYED_READ: HomeRelayedDesktopRead = {
  allHosts: [],
  readyHosts: [],
  supportsDeltas: false,
  supportsRowChanges: false
}

// Home's own snapshots, separated by delta mode so single-host reads never prune the workspace list's.
const homeRelayedRowSnapshots = {
  deltas: new ServerRowSnapshots(true),
  full: new ServerRowSnapshots(false)
}

/** A desktop's relayed sub-hosts for Home, covering all available & ready servers (WSL, SSH, remote orcad). */
export const homeRelayedHostsQuery = defineHostQuery<
  typeof NO_HOST_LIST_INPUT,
  HomeRelayedDesktopRead
>({
  family: 'relayHosts.homeRelayedHosts',
  fetch: async (client, _target, _input, previous) => {
    const status = await readHostStatusReply(client)
      .then((reply) => decodeHostStatusReply(reply)?.status ?? null)
      .catch(() => null)
    const capabilities = status?.capabilities ?? []
    if (!relaysToServers(client, capabilities)) {
      return EMPTY_RELAYED_READ
    }
    const supportsDeltas = capabilities.includes(
      MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
    )
    const supportsRowChanges = capabilities.includes(
      MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY
    )
    const listed = await relayHostsFeed(client).read()
    if (listed === null) {
      return previous ?? EMPTY_RELAYED_READ
    }
    const readyHosts = homeRelayedHosts(listed)
    const snapshots = supportsDeltas ? homeRelayedRowSnapshots.deltas : homeRelayedRowSnapshots.full
    snapshots.retain(client, readyHosts)
    return { allHosts: listed, readyHosts, supportsDeltas, supportsRowChanges }
  },
  staleTime: HOME_RELAYED_REFRESH_FLOOR_MS,
  gcTime: Infinity,
  refetchOnWindowFocus: true,
  signal: { events: ['relayHostsChanged'], floorMs: HOME_RELAYED_REFRESH_FLOOR_MS }
})

export type HomeRelayedHostRowsInput = Readonly<{ deltas: boolean }>

/** One relayed sub-host's rows: delta + event-driven when supported, full/polled fallback otherwise. */
export const homeRelayedHostRowsQuery = defineHostQuery<
  HomeRelayedHostRowsInput,
  readonly Worktree[]
>({
  family: 'relayHosts.homeRelayedHostRows',
  fetch: async (client, target, input) => {
    const snapshots = input.deltas ? homeRelayedRowSnapshots.deltas : homeRelayedRowSnapshots.full
    const rows = await snapshots.readOne(client, target.exec)
    // A failed read errors, so the query stays stale and retries while the last rows stay shown.
    if (rows === null) {
      throw new Error('The relayed host’s rows could not be read.')
    }
    return rows
  },
  // Event-driven hosts stay fresh until relayHostRowsChanged; callers override staleTime/poll for older hosts.
  staleTime: Infinity,
  gcTime: 30 * 60_000,
  refetchOnWindowFocus: true,
  signal: {
    events: ['relayHostRowsChanged'],
    floorMs: HOME_RELAYED_REFRESH_FLOOR_MS,
    matches: (event, target) =>
      event.type === 'relayHostRowsChanged' && event.hostId === target.exec
  }
})

export function homeRelayedHostRowsKey(
  hostId: string,
  executionHostId: ExecutionHostId,
  deltas: boolean
) {
  return hostQueryKey(
    hostId,
    homeRelayedHostRowsQuery.family,
    { exec: executionHostId },
    { deltas }
  )
}
