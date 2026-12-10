import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../src/shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { hostQueryKey } from '../../query/host-query-key'
import { decodeHostStatusReply, readHostStatusReply } from '../../query/host-status-query'
import {
  detectedAgentsQuery,
  type MobileDetectedAgents
} from '../../session/agent-launch/mobile-agent-launch-queries'
import {
  hostRefusesOtherRuntimeWorkspace,
  loadMobileDetectedAgents,
  MobileWorkspaceOnOtherRuntimeError
} from '../../session/agent-launch/mobile-new-tab-agent-loader'
import type { MobileNewTabAgentOption } from '../../session/agent-launch/mobile-new-tab-agent-options'
import {
  newTabSettingsRead,
  requestServerAgentPolicy,
  withServerAgentPolicy
} from '../../session/agent-launch/mobile-new-tab-settings-operations'
import { readMobileRegisteredAgents } from '../../session/native-chat/agent-session/use-mobile-registered-agent'
import { loadNewAgentSurface } from '../../storage/session-view-preferences'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { AggregatedProjectInstance, MainWorktreeResolution } from './sessions-grouping-types'
import {
  buildQuickLaunchAgentOptions,
  launchDirectMainWorktreeSession,
  type QuickLaunchChoice,
  type QuickLaunchOutcome
} from './sessions-quick-launch'

export type QuickLaunchAgentLoadState = 'idle' | 'loading' | 'loaded' | 'error'

const EMPTY_OPTIONS: MobileNewTabAgentOption[] = []

type LoadedTargetState = Readonly<{
  key: string
  loadState: 'loaded' | 'error'
  agentOptions: MobileNewTabAgentOption[]
  targetCapabilities: readonly string[]
}>

export function useSessionsQuickLaunch(
  args: Readonly<{
    visible: boolean
    selectedInstance: AggregatedProjectInstance | null
    mainWorktree: MainWorktreeResolution | null
    allClients: readonly { hostId: string; client: RpcClient }[]
  }>
) {
  const { visible, selectedInstance, mainWorktree, allClients } = args
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  const [loadedState, setLoadedState] = useState<LoadedTargetState | null>(null)
  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [launchError, setLaunchError] = useState<{ key: string; message: string } | null>(null)

  const targetWorktreeId = mainWorktree?.kind === 'available' ? mainWorktree.worktreeId : null
  const pairedHostId = selectedInstance?.pairedHostId ?? null
  const executionHostId = selectedInstance?.executionHostId ?? null
  const hostConnected = selectedInstance?.hostConnected === true
  const requestKey =
    visible && pairedHostId && executionHostId && targetWorktreeId && hostConnected
      ? `${pairedHostId}\n${executionHostId}\n${targetWorktreeId}`
      : null
  const requestKeyRef = useRef(requestKey)
  requestKeyRef.current = requestKey

  const getScopedClient = useCallback((): RpcClient | null => {
    if (!pairedHostId || !executionHostId || !hostConnected) {
      return null
    }
    const desktopClient = allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null
    if (!desktopClient) {
      return null
    }
    return executionHostId === LOCAL_EXECUTION_HOST_ID
      ? desktopClient
      : scopeRpcClientToExecutionHost(desktopClient, executionHostId)
  }, [allClients, executionHostId, hostConnected, pairedHostId])

  useEffect(() => {
    if (!requestKey || !pairedHostId || !executionHostId || !targetWorktreeId) {
      return
    }
    const scopedClient = getScopedClient()
    if (!scopedClient) {
      return
    }
    let cancelled = false
    const activeKey = requestKey

    void (async () => {
      try {
        const statusReply = await readHostStatusReply(scopedClient).catch(() => null)
        const capabilities = statusReply
          ? (decodeHostStatusReply(statusReply)?.status?.capabilities ?? [])
          : []
        const refusesOtherRuntime = hostRefusesOtherRuntimeWorkspace(capabilities)
        const structuredHost = capabilities.includes(STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY)

        const [detected, settingsResponse, serverPolicy, registered, pickedSurface] =
          await Promise.all([
            queryClient.fetchQuery<MobileDetectedAgents>({
              queryKey: hostQueryKey(
                pairedHostId,
                detectedAgentsQuery.family,
                { exec: executionHostId, worktree: targetWorktreeId },
                { refusesOtherRuntime }
              ),
              staleTime: 10 * 60_000,
              gcTime: 30 * 60_000,
              queryFn: async () => {
                try {
                  const loaded = await loadMobileDetectedAgents({
                    client: scopedClient,
                    worktreeId: targetWorktreeId,
                    hostRefusesOtherRuntime: refusesOtherRuntime
                  })
                  return { kind: 'detected', ...loaded }
                } catch (err) {
                  if (err instanceof MobileWorkspaceOnOtherRuntimeError) {
                    return { kind: 'other-runtime' }
                  }
                  throw err
                }
              }
            }),
            newTabSettingsRead.request(scopedClient),
            requestServerAgentPolicy(scopedClient),
            structuredHost ? readMobileRegisteredAgents(scopedClient) : Promise.resolve(null),
            loadNewAgentSurface()
          ])

        if (cancelled) {
          return
        }
        if (detected.kind !== 'detected') {
          setLoadedState({
            key: activeKey,
            loadState: 'error',
            agentOptions: EMPTY_OPTIONS,
            targetCapabilities: capabilities
          })
          return
        }
        const readSettings = newTabSettingsRead.interpret(settingsResponse)
        const settings = withServerAgentPolicy(readSettings(), serverPolicy())
        const options = buildQuickLaunchAgentOptions({
          settings,
          detectedAgents: detected.detectedAgents,
          hostCapabilities: capabilities,
          registeredChatAgents: registered ? new Set(registered.map((r) => r.agent)) : undefined,
          pickedSurface
        })
        setLoadedState({
          key: activeKey,
          loadState: 'loaded',
          agentOptions: options,
          targetCapabilities: capabilities
        })
      } catch {
        if (!cancelled) {
          setLoadedState({
            key: activeKey,
            loadState: 'error',
            agentOptions: EMPTY_OPTIONS,
            targetCapabilities: []
          })
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [executionHostId, getScopedClient, pairedHostId, queryClient, requestKey, targetWorktreeId])

  const activeLoaded = requestKey && loadedState?.key === requestKey ? loadedState : null
  const loadState: QuickLaunchAgentLoadState = !requestKey
    ? 'idle'
    : activeLoaded
      ? activeLoaded.loadState
      : 'loading'
  const agentOptions = activeLoaded?.agentOptions ?? EMPTY_OPTIONS
  const targetCapabilities = activeLoaded?.targetCapabilities ?? []

  const launch = useCallback(
    async (choiceId: string, choice: QuickLaunchChoice): Promise<QuickLaunchOutcome | null> => {
      if (launchingId !== null || !targetWorktreeId || !requestKey) {
        return null
      }
      const launchKey = requestKey
      const scopedClient = getScopedClient()
      if (!scopedClient) {
        setLaunchError({
          key: launchKey,
          message: t('home.sessions.quickLaunch.hostOfflineShort', 'Host is offline')
        })
        return null
      }
      setLaunchingId(choiceId)
      setLaunchError(null)
      try {
        const outcome = await launchDirectMainWorktreeSession({
          client: scopedClient,
          hostCapabilities: targetCapabilities,
          worktreeId: targetWorktreeId,
          choice
        })
        if (requestKeyRef.current !== launchKey) {
          return null
        }
        if (outcome.kind === 'error') {
          setLaunchError({ key: launchKey, message: outcome.message })
        }
        return outcome
      } finally {
        setLaunchingId(null)
      }
    },
    [getScopedClient, launchingId, requestKey, t, targetCapabilities, targetWorktreeId]
  )

  return {
    loadState,
    agentOptions,
    launchingId,
    launchError: requestKey && launchError?.key === requestKey ? launchError.message : null,
    launch
  }
}
