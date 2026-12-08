// Relayed sub-hosts' agents on Home (SSH, remote Linux orcad, WSL), listed under their relaying
// desktop, deduplicated by installationId against direct pairings and other relaying desktops.
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import {
  homeAgentEntries,
  type HomeAgentEntry,
  type HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'

/** Every relayed sub-host that is up and ready to serve relayed RPC calls (WSL, SSH, remote orcad). */
export function homeRelayedHosts(hosts: readonly MobileRelayHost[]): MobileRelayHost[] {
  return hosts.filter((host) => host.health === 'available' && host.relay === 'ready')
}

export type HomeRelayedDesktopRead = Readonly<{
  allHosts: readonly MobileRelayHost[]
  readyHosts: readonly MobileRelayHost[]
  supportsDeltas: boolean
  supportsRowChanges: boolean
}>

/** One relayed sub-host Home reads, and the relaying desktop it reads it through. */
export type HomeRelayedHostPick = Readonly<{
  desktopHostId: string
  host: MobileRelayHost
  supportsDeltas: boolean
  supportsRowChanges: boolean
}>

export type DirectInstallationsLookup = (desktopHostId: string) => ReadonlySet<string>

function isDirectlyPaired(
  host: MobileRelayHost,
  desktopHostId: string,
  directInstallations?: DirectInstallationsLookup
): boolean {
  if (!host.installationId || !directInstallations) {
    return false
  }
  return directInstallations(desktopHostId).has(host.installationId)
}

/**
 * Each ready relayed sub-host once, through the first live desktop in Home's order that lists it,
 * skipping any server this phone already pairs with directly (by installationId).
 */
export function pickHomeRelayedHosts(
  hostIds: readonly string[],
  reads: Readonly<Record<string, HomeRelayedDesktopRead | undefined>>,
  directInstallations?: DirectInstallationsLookup
): HomeRelayedHostPick[] {
  const picked = new Set<string>()
  const picks: HomeRelayedHostPick[] = []
  for (const desktopHostId of hostIds) {
    const read = reads[desktopHostId]
    if (!read) {
      continue
    }
    for (const host of read.readyHosts) {
      if (isDirectlyPaired(host, desktopHostId, directInstallations)) {
        continue
      }
      const identity = host.installationId ?? `${desktopHostId}\n${host.hostId}`
      if (!picked.has(identity)) {
        picked.add(identity)
        picks.push({
          desktopHostId,
          host,
          supportsDeltas: read.supportsDeltas,
          supportsRowChanges: read.supportsRowChanges
        })
      }
    }
  }
  return picks
}

/** Non-directly-paired relayed sub-hosts per desktop (including offline ones, for Servers tab display). */
export function listRelayedHostsByDesktop(
  hostIds: readonly string[],
  reads: Readonly<Record<string, HomeRelayedDesktopRead | undefined>>,
  directInstallations?: DirectInstallationsLookup
): Readonly<Record<string, readonly MobileRelayHost[]>> {
  const result: Record<string, readonly MobileRelayHost[]> = {}
  for (const desktopHostId of hostIds) {
    const read = reads[desktopHostId]
    if (!read || read.allHosts.length === 0) {
      continue
    }
    const visible = read.allHosts.filter(
      (host) => !isDirectlyPaired(host, desktopHostId, directInstallations)
    )
    if (visible.length > 0) {
      result[desktopHostId] = visible
    }
  }
  return result
}

type Projected = {
  hostId: string
  label: string
  installationId?: string
  entries: readonly HomeAgentEntry[]
}
const projected = new WeakMap<readonly Worktree[], Projected>()

// Cached per rows array: a delta that changed nothing keeps the array, and so the entries.
function relayedHostAgentEntries(
  rows: readonly Worktree[],
  host: Pick<MobileRelayHost, 'hostId' | 'label' | 'installationId'>
): readonly HomeAgentEntry[] {
  const cached = projected.get(rows)
  if (
    cached &&
    cached.hostId === host.hostId &&
    cached.label === host.label &&
    cached.installationId === host.installationId
  ) {
    return cached.entries
  }
  const active = rows.filter((row) => row.isArchived !== true)
  const executionHost = {
    id: host.hostId,
    label: host.label,
    ...(host.installationId ? { installationId: host.installationId } : {})
  }
  const entries =
    active.length > 0 ? homeAgentEntries(active).map((entry) => ({ ...entry, executionHost })) : []
  projected.set(rows, {
    hostId: host.hostId,
    label: host.label,
    installationId: host.installationId,
    entries
  })
  return entries
}

/** Each desktop's live agents with its relayed sub-hosts' agents added; unchanged when there are none. */
export function withRelayedHostAgents(
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>,
  picks: readonly HomeRelayedHostPick[],
  rows: readonly (readonly Worktree[] | undefined)[]
): Readonly<Record<string, HostWorktreeInfo>> {
  const added = new Map<string, HomeAgentEntry[]>()
  const addedRelayedRows = new Map<string, Record<string, readonly Worktree[]>>()
  for (const [at, { desktopHostId, host }] of picks.entries()) {
    const info = worktreeInfo[desktopHostId]
    const hostRows = rows[at]
    // Only beside the desktop's own live list: an offline desktop shows what its agents last were.
    const entries = info?.agents && hostRows?.length ? relayedHostAgentEntries(hostRows, host) : []
    if (info?.agents && entries.length > 0) {
      const agents = added.get(desktopHostId) ?? [...info.agents]
      agents.push(...entries)
      added.set(desktopHostId, agents)
    }
    if (info?.agents && hostRows?.length) {
      const byExec = addedRelayedRows.get(desktopHostId) ?? {}
      byExec[host.hostId] = hostRows
      addedRelayedRows.set(desktopHostId, byExec)
    }
  }
  if (added.size === 0 && addedRelayedRows.size === 0) {
    return worktreeInfo
  }
  const merged: Record<string, HostWorktreeInfo> = { ...worktreeInfo }
  for (const desktopHostId of new Set([...added.keys(), ...addedRelayedRows.keys()])) {
    const info = worktreeInfo[desktopHostId]
    if (info) {
      const agents = added.get(desktopHostId)
      const relayedRows = addedRelayedRows.get(desktopHostId)
      merged[desktopHostId] = {
        ...info,
        ...(agents ? { agents } : {}),
        ...(relayedRows ? { relayedRows } : {})
      }
    }
  }
  return merged
}
