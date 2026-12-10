import { useCallback, useEffect } from 'react'
import { useSerializedStoredState } from '../../storage/use-serialized-stored-state'
import { resolveProjectCollapsed } from './aggregated-project-grouping'
import {
  loadBotsCollapsed,
  loadCollapsedProjects,
  loadLastHostByProject,
  loadShowPausedBots,
  saveBotsCollapsed,
  saveCollapsedProjects,
  saveLastHostByProject,
  saveShowPausedBots
} from './sessions-view-preferences'
import type { MobileHomeData } from '../use-mobile-home-data'

export function resolveMachinesAttentionDot(
  args: Readonly<{
    data: MobileHomeData
    hasAppUpdate: boolean
    statusRed: string
    statusAmber: string
  }>
): string | undefined {
  const { data, hasAppUpdate, statusRed, statusAmber } = args
  const hasError = data.sortedHosts.some(
    (host) => data.hostStates[host.id] === 'auth-failed' || data.unreachableHosts.has(host.id)
  )
  if (hasError) {
    return statusRed
  }
  const hasDisconnectedDesktop = data.sortedHosts.some(
    (host) => data.hostStates[host.id] !== 'connected'
  )
  const hasRelayedIssue = Object.values(data.relayedHostsByDesktop).some((subHosts) =>
    subHosts.some((subHost) => subHost.health !== 'available' || subHost.relay !== 'ready')
  )
  if (hasDisconnectedDesktop || hasRelayedIssue || hasAppUpdate) {
    return statusAmber
  }
  return undefined
}

export function useSessionsTabPreferences() {
  const botsCollapsedState = useSerializedStoredState(false, loadBotsCollapsed, saveBotsCollapsed)
  const showPausedState = useSerializedStoredState(false, loadShowPausedBots, saveShowPausedBots)
  const collapsedProjectsState = useSerializedStoredState<Record<string, boolean>>(
    {},
    loadCollapsedProjects,
    saveCollapsedProjects
  )
  const lastHostState = useSerializedStoredState<Record<string, string>>(
    {},
    loadLastHostByProject,
    saveLastHostByProject
  )

  const { refresh: refreshBotsCollapsed } = botsCollapsedState
  const { refresh: refreshShowPaused } = showPausedState
  const { refresh: refreshCollapsedProjects } = collapsedProjectsState
  const { refresh: refreshLastHost } = lastHostState
  useEffect(() => {
    refreshBotsCollapsed()
    refreshShowPaused()
    refreshCollapsedProjects()
    refreshLastHost()
  }, [refreshBotsCollapsed, refreshCollapsedProjects, refreshLastHost, refreshShowPaused])

  const toggleBotsCollapsed = useCallback(() => {
    const next = !botsCollapsedState.value
    botsCollapsedState.setValue(next)
    botsCollapsedState.persist(next)
  }, [botsCollapsedState])

  const toggleShowPaused = useCallback(() => {
    const next = !showPausedState.value
    showPausedState.setValue(next)
    showPausedState.persist(next)
  }, [showPausedState])

  const toggleProjectCollapse = useCallback(
    (mergeKey: string, defaultCollapsedKeys: ReadonlySet<string>) => {
      const currentlyCollapsed = resolveProjectCollapsed(
        mergeKey,
        collapsedProjectsState.value,
        defaultCollapsedKeys
      )
      const next = { ...collapsedProjectsState.value, [mergeKey]: !currentlyCollapsed }
      collapsedProjectsState.setValue(next)
      collapsedProjectsState.persist(next)
    },
    [collapsedProjectsState]
  )

  const setAllProjectsCollapsed = useCallback(
    (mergeKeys: readonly string[], collapsed: boolean) => {
      const next = { ...collapsedProjectsState.value }
      for (const mergeKey of mergeKeys) {
        next[mergeKey] = collapsed
      }
      collapsedProjectsState.setValue(next)
      collapsedProjectsState.persist(next)
    },
    [collapsedProjectsState]
  )

  const rememberHost = useCallback(
    (mergeKey: string, targetKey: string) => {
      const next = { ...lastHostState.value, [mergeKey]: targetKey }
      lastHostState.setValue(next)
      lastHostState.persist(next)
    },
    [lastHostState]
  )

  return {
    botsCollapsed: botsCollapsedState.value,
    showPaused: showPausedState.value,
    collapsedProjects: collapsedProjectsState.value,
    lastHostByProject: lastHostState.value,
    toggleBotsCollapsed,
    toggleShowPaused,
    toggleProjectCollapse,
    setAllProjectsCollapsed,
    rememberHost
  }
}
