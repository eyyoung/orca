import { useEffect, useMemo } from 'react'
import type { useRouter } from 'expo-router'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { NewWorktreeModalController } from '../../new-workspace/creation/modal/NewWorktreeModalController'
import { openExternalLink } from '../../platform/external-links/external-link'
import type { MobileSessionRouteParams } from '../../session/mobile-session-route'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import { useHostStatusGates } from '../../transport/connection/host-status-gates'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeRelayedHostPick } from '../home-wsl-host-agents'

export type SessionsNewWorktreeRequest = Readonly<{
  pairedHostId: string
  pairedHostName: string
  initialRepo?: { id: string; executionHostId: ExecutionHostId }
}>

export function SessionsNewWorktreeModal(
  props: Readonly<{
    request: SessionsNewWorktreeRequest | null
    allClients: readonly { hostId: string; client: RpcClient }[]
    worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
    relayedPicks: readonly HomeRelayedHostPick[]
    router: ReturnType<typeof useRouter>
    openMobileSession: (params: MobileSessionRouteParams) => void
    onClose: () => void
  }>
) {
  const { request, router, onClose } = props
  const { isWideLayout } = useResponsiveLayout()
  const { client, state } = useHostClient(request?.pairedHostId)
  const gates = useHostStatusGates({
    hostId: request?.pairedHostId,
    client,
    connState: state
  })
  const blocked = gates.compatVerdict.kind === 'blocked'

  useEffect(() => {
    if (!request || !blocked) {
      return
    }
    const hostId = request.pairedHostId
    onClose()
    router.push(`/h/${encodeURIComponent(hostId)}`)
  }, [blocked, onClose, request, router])

  if (!request || blocked || (isWideLayout && gates.statusPending)) {
    return null
  }
  return (
    <SessionsNewWorktreeModalInner
      request={request}
      hostCapabilities={gates.hostCapabilities}
      allClients={props.allClients}
      worktreeInfo={props.worktreeInfo}
      relayedPicks={props.relayedPicks}
      openMobileSession={props.openMobileSession}
      onClose={onClose}
    />
  )
}

function SessionsNewWorktreeModalInner(
  props: Readonly<{
    request: SessionsNewWorktreeRequest
    hostCapabilities: readonly string[]
    allClients: readonly { hostId: string; client: RpcClient }[]
    worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
    relayedPicks: readonly HomeRelayedHostPick[]
    openMobileSession: (params: MobileSessionRouteParams) => void
    onClose: () => void
  }>
) {
  const {
    request,
    hostCapabilities,
    allClients,
    worktreeInfo,
    relayedPicks,
    openMobileSession,
    onClose
  } = props
  const client = useMemo(
    () => allClients.find((entry) => entry.hostId === request.pairedHostId)?.client ?? null,
    [allClients, request.pairedHostId]
  )

  const hostLabelById = useMemo(() => {
    const map = new Map<ExecutionHostId, string>([
      [LOCAL_EXECUTION_HOST_ID, request.pairedHostName]
    ])
    for (const pick of relayedPicks) {
      if (pick.desktopHostId === request.pairedHostId) {
        map.set(pick.host.hostId, pick.host.label)
      }
    }
    return map
  }, [relayedPicks, request.pairedHostId, request.pairedHostName])

  const { existingWorktreePaths, existingWorktrees } = useMemo(() => {
    const info = worktreeInfo[request.pairedHostId]
    const allRows = [...(info?.rows ?? []), ...Object.values(info?.relayedRows ?? {}).flat()]
    return {
      existingWorktreePaths: allRows.map((row) => row.path),
      existingWorktrees: allRows.map((row) => ({ repoId: row.repoId, branch: row.branch }))
    }
  }, [request.pairedHostId, worktreeInfo])

  return (
    <NewWorktreeModalController
      visible
      client={client}
      hostCapabilities={hostCapabilities}
      hostId={request.pairedHostId}
      hostLabelById={hostLabelById}
      existingWorktreePaths={existingWorktreePaths}
      existingWorktrees={existingWorktrees}
      initialRepo={request.initialRepo}
      openExternalUrl={openExternalLink}
      onClose={onClose}
      onCreated={(worktreeId, name, warning, executionHost) => {
        onClose()
        openMobileSession({
          hostId: request.pairedHostId,
          worktreeId,
          name,
          ...(warning ? { createdWarning: warning } : {}),
          ...(executionHost ? { executionHost } : {}),
          standalone: true
        })
      }}
    />
  )
}
