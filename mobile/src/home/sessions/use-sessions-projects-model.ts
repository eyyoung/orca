import { useMemo } from 'react'
import { useNow } from '../../hooks/use-now'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  buildAggregatedProjectsModel,
  computeDefaultCollapsedProjectKeys,
  filterAggregatedProjectGroups,
  makeSessionsHostTargetKey,
  resolveProjectCollapsed,
  type AggregatedProjectGroup,
  type ProjectWorktreeItem,
  type SessionsHostFilter
} from './aggregated-project-grouping'
import { useHomeRepoCatalogs } from './use-home-repo-catalogs'

export type SessionsProjectSection = Readonly<{
  key: string
  group: AggregatedProjectGroup
  collapsed: boolean
  data: readonly ProjectWorktreeItem[]
}>

export function useSessionsProjectsModel(
  args: Readonly<{
    data: MobileHomeData
    activated: boolean
    active: boolean
    pickedHostFilter: SessionsHostFilter
    query: string
    collapsedProjects: Readonly<Record<string, boolean>>
  }>
) {
  const { data, activated, active, pickedHostFilter, query, collapsedProjects } = args
  const now = useNow(30_000, active)

  const repoCatalogs = useHomeRepoCatalogs({
    hosts: data.sortedHosts,
    allClients: data.allClients,
    hostStates: data.hostStates,
    relayedPicks: data.relayedPicks,
    relayedHostsByDesktop: data.relayedHostsByDesktop,
    activated,
    active
  })

  const model = useMemo(
    () =>
      buildAggregatedProjectsModel({
        hosts: data.sortedHosts,
        hostStates: data.hostStates,
        unreachableHosts: data.unreachableHosts,
        relayedPicks: data.relayedPicks,
        relayedHostsByDesktop: data.relayedHostsByDesktop,
        worktreeInfo: data.worktreeInfo,
        repoCatalogsByTarget: repoCatalogs.repoCatalogsByTarget,
        botRows: data.bots.rows,
        now
      }),
    [
      data.bots.rows,
      data.hostStates,
      data.relayedHostsByDesktop,
      data.relayedPicks,
      data.sortedHosts,
      data.unreachableHosts,
      data.worktreeInfo,
      now,
      repoCatalogs.repoCatalogsByTarget
    ]
  )

  const hostFilter: SessionsHostFilter = useMemo(() => {
    if (!pickedHostFilter) {
      return null
    }
    const targetKey = makeSessionsHostTargetKey(
      pickedHostFilter.pairedHostId,
      pickedHostFilter.executionHostId
    )
    return model.hostTargets.some((target) => target.targetKey === targetKey)
      ? pickedHostFilter
      : null
  }, [model.hostTargets, pickedHostFilter])

  const filteredGroups = useMemo(
    () => filterAggregatedProjectGroups(model.groups, hostFilter, query),
    [hostFilter, model.groups, query]
  )

  const defaultCollapsedKeys = useMemo(
    () => computeDefaultCollapsedProjectKeys(model.groups),
    [model.groups]
  )

  const isSearching = query.trim() !== ''
  const sections = useMemo((): SessionsProjectSection[] => {
    return filteredGroups.map((group) => {
      const collapsed = isSearching
        ? false
        : resolveProjectCollapsed(group.mergeKey, collapsedProjects, defaultCollapsedKeys)
      return {
        key: group.mergeKey,
        group,
        collapsed,
        data: collapsed ? [] : group.worktrees
      }
    })
  }, [collapsedProjects, defaultCollapsedKeys, filteredGroups, isSearching])

  return {
    now,
    refreshCatalogs: repoCatalogs.refreshCatalogs,
    model,
    hostFilter,
    filteredGroups,
    defaultCollapsedKeys,
    isSearching,
    sections
  }
}
