import { useMemo } from 'react'
import type { useRouter } from 'expo-router'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { HostProtocolGate } from '../../components/host-connection/HostProtocolGate'
import { useHostProtocolGates } from '../../components/host-connection/host-protocol-gates-context'
import { hostNewWorktreeSessionRoute } from '../../host-new-worktree-session-route'
import { workspaceRouteHref } from '../../navigation/workspace-execution-host'
import { NewWorktreeModalController } from '../../new-workspace/creation/modal/NewWorktreeModalController'
import { openExternalLink } from '../../platform/external-links/external-link'
import type { MobileSessionRouteParams } from '../../session/mobile-session-route'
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
  const { request } = props
  if (!request) {
    return null
  }
  return (
    <HostProtocolGate hostId={request.pairedHostId} transparentWhilePending>
      <SessionsNewWorktreeModalInner
        request={request}
        allClients={props.allClients}
        worktreeInfo={props.worktreeInfo}
        relayedPicks={props.relayedPicks}
        router={props.router}
        openMobileSession={props.openMobileSession}
        onClose={props.onClose}
      />
    </HostProtocolGate>
  )
}

function SessionsNewWorktreeModalInner(
  props: Readonly<{
    request: SessionsNewWorktreeRequest
    allClients: readonly { hostId: string; client: RpcClient }[]
    worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
    relayedPicks: readonly HomeRelayedHostPick[]
    router: ReturnType<typeof useRouter>
    openMobileSession: (params: MobileSessionRouteParams) => void
    onClose: () => void
  }>
) {
  const { request, allClients, worktreeInfo, relayedPicks, router, openMobileSession, onClose } =
    props
  const { hostCapabilities } = useHostProtocolGates()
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
        if (warning) {
          const href = `${hostNewWorktreeSessionRoute(
            request.pairedHostId,
            worktreeId,
            name,
            warning
          )}&standalone=1`
          router.push(workspaceRouteHref(href, executionHost))
          return
        }
        openMobileSession({
          hostId: request.pairedHostId,
          worktreeId,
          name,
          ...(executionHost ? { executionHost } : {}),
          standalone: true
        })
      }}
    />
  )
}
