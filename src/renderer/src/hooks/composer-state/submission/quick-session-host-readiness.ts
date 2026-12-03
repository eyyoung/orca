import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { ExecutionHostHealth } from '../../../../../shared/execution-host/execution-host-health'
import type { ExecutionHostRegistryEntry } from '../../../../../shared/execution-host/execution-host-registry-entry'
import type { DetectedWorktreeListResult } from '../../../../../shared/worktree/types'

export type QuickSessionHostOfflineInfo =
  | { kind: 'ssh'; connectionId: string }
  | { kind: 'wsl-stopped'; environmentId: string; distro: string }
  | { kind: 'runtime-offline'; environmentId: string; health: ExecutionHostHealth }

export type WslHostStatusSummary = {
  state?: string
  distro?: string
}

export function resolveQuickSessionHostOffline(input: {
  executionHostId: ExecutionHostId | null
  selectedRepoRequiresConnection: boolean
  selectedRepoConnectionId: string | null
  hostOptions?: readonly ExecutionHostRegistryEntry[]
  wslHostStatuses?: Readonly<Record<string, WslHostStatusSummary | undefined>>
  detectedWorktreeList?: DetectedWorktreeListResult
}): QuickSessionHostOfflineInfo | null {
  if (input.selectedRepoRequiresConnection) {
    return { kind: 'ssh', connectionId: input.selectedRepoConnectionId ?? '' }
  }
  const hostId = input.executionHostId
  if (!hostId) {
    return null
  }
  const parsed = parseExecutionHostId(hostId)
  if (parsed?.kind === 'runtime') {
    const wslStatus = input.wslHostStatuses?.[parsed.environmentId]
    if (wslStatus?.state === 'distro-stopped') {
      return {
        kind: 'wsl-stopped',
        environmentId: parsed.environmentId,
        distro: wslStatus.distro ?? ''
      }
    }
    if (
      input.detectedWorktreeList?.authoritative !== true &&
      input.detectedWorktreeList?.wslDistroStopped
    ) {
      return {
        kind: 'wsl-stopped',
        environmentId: parsed.environmentId,
        distro: input.detectedWorktreeList.wslDistroStopped.distro
      }
    }
    const host = input.hostOptions?.find((entry) => entry.id === hostId)
    if (host && host.health !== 'available' && host.health !== 'local') {
      return { kind: 'runtime-offline', environmentId: parsed.environmentId, health: host.health }
    }
    return null
  }
  if (parsed?.kind === 'ssh') {
    const host = input.hostOptions?.find((entry) => entry.id === hostId)
    if (host && host.health !== 'available' && host.health !== 'local') {
      return { kind: 'ssh', connectionId: input.selectedRepoConnectionId ?? parsed.targetId }
    }
  }
  return null
}
