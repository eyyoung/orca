import { isHome } from '../../../../src/shared/bots/bot-homes'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import { directPairingInstallationIds } from '../../host-descriptors/direct-pairing-installations'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type {
  BuildAggregatedProjectsInput,
  SessionsHostStatus,
  SessionsHostTarget
} from './sessions-grouping-types'

export function makeSessionsHostTargetKey(
  pairedHostId: string,
  executionHostId: ExecutionHostId
): string {
  return `${pairedHostId}\n${executionHostId}`
}

function directHostStatus(
  state: ConnectionState | undefined,
  unreachable: boolean
): SessionsHostStatus {
  if (state === 'connected') {
    return 'online'
  }
  if (state === 'auth-failed') {
    return 'error'
  }
  if (
    !unreachable &&
    (state === 'connecting' || state === 'handshaking' || state === 'reconnecting')
  ) {
    return 'connecting'
  }
  return 'offline'
}

function relayedHostStatus(
  desktopConnected: boolean,
  health: string,
  relay: string
): SessionsHostStatus {
  if (!desktopConnected) {
    return 'offline'
  }
  if (health === 'available' && relay === 'ready') {
    return 'online'
  }
  if (health === 'connecting' || relay === 'update-needed') {
    return 'connecting'
  }
  if (health === 'error' || health === 'blocked') {
    return 'error'
  }
  return 'offline'
}

/** Direct paired desktops plus installationId-deduplicated relayed sub-hosts (including offline ones). */
export function buildSessionsHostTargets(
  input: Pick<
    BuildAggregatedProjectsInput,
    | 'hosts'
    | 'hostStates'
    | 'unreachableHosts'
    | 'relayedPicks'
    | 'relayedHostsByDesktop'
    | 'relayedLabels'
    | 'directInstallationIds'
  >
): SessionsHostTarget[] {
  const targets: SessionsHostTarget[] = []
  const seenTargets = new Set<string>()
  const seenInstallations = new Set<string>()
  const hostNames = new Map(input.hosts.map((host) => [host.id, host.name]))
  const readDirectIds = input.directInstallationIds ?? directPairingInstallationIds

  for (const host of input.hosts) {
    for (const id of readDirectIds(host.id)) {
      if (id) {
        seenInstallations.add(id)
      }
    }
    const targetKey = makeSessionsHostTargetKey(host.id, LOCAL_EXECUTION_HOST_ID)
    seenTargets.add(targetKey)
    const status = directHostStatus(
      input.hostStates[host.id],
      input.unreachableHosts?.has(host.id) === true
    )
    targets.push({
      targetKey,
      pairedHostId: host.id,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      label: host.name,
      kind: 'direct',
      status,
      connected: status === 'online'
    })
  }

  const pushRelayed = (
    desktopHostId: string,
    subHost: {
      hostId: ExecutionHostId
      label: string
      health: string
      relay: string
      installationId?: string
    }
  ) => {
    const installId = subHost.installationId
    if (installId && seenInstallations.has(installId)) {
      return
    }
    const targetKey = makeSessionsHostTargetKey(desktopHostId, subHost.hostId)
    if (seenTargets.has(targetKey)) {
      return
    }
    if (installId) {
      seenInstallations.add(installId)
    }
    seenTargets.add(targetKey)
    const desktopConnected = input.hostStates[desktopHostId] === 'connected'
    const status = relayedHostStatus(desktopConnected, subHost.health, subHost.relay)
    targets.push({
      targetKey,
      pairedHostId: desktopHostId,
      executionHostId: subHost.hostId,
      label: input.relayedLabels?.get(targetKey) || subHost.label,
      desktopLabel: hostNames.get(desktopHostId),
      kind: 'relayed',
      status,
      connected: status === 'online',
      ...(installId ? { installationId: installId } : {})
    })
  }

  for (const pick of input.relayedPicks) {
    pushRelayed(pick.desktopHostId, pick.host)
  }

  if (input.relayedHostsByDesktop) {
    for (const host of input.hosts) {
      for (const subHost of input.relayedHostsByDesktop[host.id] ?? []) {
        pushRelayed(host.id, subHost)
      }
    }
  }

  return targets
}

export function buildBotExclusionLookup(botRows: BuildAggregatedProjectsInput['botRows']): {
  excludedWorktreeIdsByTarget: ReadonlyMap<string, ReadonlySet<string>>
  groupFolderIdsByTarget: ReadonlyMap<string, ReadonlySet<string>>
} {
  const excluded = new Map<string, Set<string>>()
  const groupFolders = new Map<string, Set<string>>()
  const addWorktree = (targetKey: string, worktreeId: string) => {
    const set = excluded.get(targetKey) ?? new Set<string>()
    set.add(worktreeId)
    excluded.set(targetKey, set)
  }
  for (const row of botRows) {
    if (row.kind === 'bot') {
      addWorktree(
        makeSessionsHostTargetKey(row.pairedHostId, row.executionHost),
        botHomeWorktreeId(row.bot)
      )
    } else if (row.kind === 'group') {
      const targetKey = makeSessionsHostTargetKey(row.pairedHostId, row.executionHost)
      addWorktree(targetKey, botHomeWorktreeId(row.group))
      const folders = groupFolders.get(targetKey) ?? new Set<string>()
      folders.add(row.group.folderWorkspaceId)
      groupFolders.set(targetKey, folders)
    }
  }
  return { excludedWorktreeIdsByTarget: excluded, groupFolderIdsByTarget: groupFolders }
}

export function isGroupHomeRow(
  row: Worktree,
  executionHostId: ExecutionHostId,
  groupFolderIds: ReadonlySet<string> | undefined
): boolean {
  if (!groupFolderIds || groupFolderIds.size === 0) {
    return false
  }
  const scope = parseWorkspaceKey(row.worktreeId)
  if (scope?.type !== 'folder') {
    return false
  }
  return isHome(
    { id: scope.folderWorkspaceId, executionHostId },
    [...groupFolderIds].map((folderWorkspaceId) => ({
      folderWorkspaceId,
      hostId: executionHostId
    }))
  )
}
