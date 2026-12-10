import { useCallback, useMemo, useState } from 'react'
import {
  RefreshControl,
  SectionList,
  View,
  type SectionListData,
  type SectionListRenderItemInfo
} from 'react-native'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { undismissedAppUpdate } from '../../app-update/app-update-checker'
import { useAppUpdateState } from '../../app-update/app-update-runtime'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { useTransientToast } from '../../components/feedback/TransientToast'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useOpenMobileSession } from '../../session/use-open-mobile-session'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from '../bots/home-bot-rows'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import type {
  AggregatedProjectGroup,
  AggregatedProjectInstance,
  ProjectWorktreeItem,
  SessionsHostFilter
} from '../sessions/aggregated-project-grouping'
import { ProjectGroupCardHeader } from '../sessions/ProjectGroupCardHeader'
import { ProjectWorktreeRow } from '../sessions/ProjectWorktreeRow'
import { SessionsFilterBar } from '../sessions/SessionsFilterBar'
import { SessionsListEmptyState } from '../sessions/SessionsListEmptyState'
import type { SessionsNewWorktreeRequest } from '../sessions/SessionsNewWorktreeModal'
import { SessionsProjectsListHeader } from '../sessions/SessionsProjectsListHeader'
import { SessionsTabHeader } from '../sessions/SessionsTabHeader'
import { SessionsTabOverlays } from '../sessions/SessionsTabOverlays'
import { useSessionsBotActions } from '../sessions/use-sessions-bot-actions'
import {
  useSessionsProjectsModel,
  type SessionsProjectSection
} from '../sessions/use-sessions-projects-model'
import {
  resolveMachinesAttentionDot,
  useSessionsTabPreferences
} from '../sessions/use-sessions-tab-preferences'
import type { MobileHomeData } from '../use-mobile-home-data'

export function MobileHomeSessionsTab(
  props: Readonly<{
    data: MobileHomeData
    active: boolean
    activated: boolean
    bottomCovered: number
    onOpenBot: (row: HomeBotRow) => void
    onNewBot: (preferredComputerKey?: string) => void
    onOpenMachines: () => void
    onOpenSettings: () => void
    onPairDesktop: () => void
    onPastePairingCode: (code: string) => void
  }>
) {
  const {
    data,
    active,
    activated,
    bottomCovered,
    onOpenBot,
    onNewBot,
    onOpenMachines,
    onOpenSettings,
    onPairDesktop,
    onPastePairingCode
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const openMobileSession = useOpenMobileSession()
  const hasAppUpdate = undismissedAppUpdate(useAppUpdateState()) !== null
  const toast = useTransientToast()

  const [pickedHostFilter, setPickedHostFilter] = useState<SessionsHostFilter>(null)
  const [query, setQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [quickActionProjectKey, setQuickActionProjectKey] = useState<string | null>(null)
  const [newWorktreeRequest, setNewWorktreeRequest] = useState<SessionsNewWorktreeRequest | null>(
    null
  )

  const prefs = useSessionsTabPreferences()
  const {
    now,
    refreshCatalogs,
    model,
    hostFilter,
    filteredGroups,
    defaultCollapsedKeys,
    isSearching,
    sections
  } = useSessionsProjectsModel({
    data,
    activated,
    active,
    pickedHostFilter,
    query,
    collapsedProjects: prefs.collapsedProjects
  })

  const quickActionProject = useMemo(
    () =>
      quickActionProjectKey
        ? (model.groups.find((group) => group.mergeKey === quickActionProjectKey) ?? null)
        : null,
    [model.groups, quickActionProjectKey]
  )

  const { sharedRequests, preferredComputerKey, canCreateBot, newGroup } = useSessionsBotActions({
    data,
    hostFilter,
    active
  })

  const machinesAttentionDot = useMemo(
    () =>
      resolveMachinesAttentionDot({
        data,
        hasAppUpdate,
        statusRed: colors.statusRed,
        statusAmber: colors.statusAmber
      }),
    [colors.statusAmber, colors.statusRed, data, hasAppUpdate]
  )

  const handleRefresh = useCallback(() => {
    setRefreshing(true)
    void Promise.all([data.refreshAgents(), refreshCatalogs()]).finally(() => setRefreshing(false))
  }, [data, refreshCatalogs])

  const handleOpenWorktree = useCallback(
    (item: ProjectWorktreeItem) => {
      openMobileSession({
        hostId: item.pairedHostId,
        worktreeId: item.worktreeId,
        name: item.displayName,
        ...(item.executionHostId !== LOCAL_EXECUTION_HOST_ID
          ? { executionHost: item.executionHostId }
          : {}),
        standalone: true
      })
    },
    [openMobileSession]
  )

  const handleNavigateLaunchedSession = useCallback(
    (
      instance: AggregatedProjectInstance,
      worktreeId: string,
      displayName: string,
      paneKey?: string,
      fallbackToast?: boolean
    ) => {
      openMobileSession({
        hostId: instance.pairedHostId,
        worktreeId,
        name: displayName,
        ...(instance.executionHostId !== LOCAL_EXECUTION_HOST_ID
          ? { executionHost: instance.executionHostId }
          : {}),
        standalone: true,
        ...(paneKey ? { paneKey } : {})
      })
      if (fallbackToast) {
        toast.showToast(
          t(
            'home.sessions.quickLaunch.fallbackOpened',
            'Opened main workspace. Tap + to start a new tab.'
          )
        )
      }
    },
    [openMobileSession, t, toast]
  )

  const handleOpenNewWorktree = useCallback(
    (instance: AggregatedProjectInstance) => {
      const hostName =
        data.sortedHosts.find((host) => host.id === instance.pairedHostId)?.name ??
        instance.hostLabel
      setNewWorktreeRequest({
        pairedHostId: instance.pairedHostId,
        pairedHostName: hostName,
        ...(instance.repoId.startsWith('folder-workspace:')
          ? {}
          : {
              initialRepo: {
                id: instance.repoId,
                executionHostId: instance.executionHostId
              }
            })
      })
    },
    [data.sortedHosts]
  )

  const headerNode = (
    <SessionsTabHeader
      machinesDotColor={machinesAttentionDot}
      onOpenMachines={onOpenMachines}
      onOpenSettings={onOpenSettings}
    />
  )

  if (!data.homeListsReady) {
    return (
      <View style={styles.container}>
        {headerNode}
        <MobileStateView loading title={t('home.sessions.loading', 'Loading sessions…')} />
      </View>
    )
  }

  if (data.hostCatalog.length === 0) {
    return (
      <View style={styles.container}>
        {headerNode}
        <MobileHomeEmptyState
          contentMaxWidth={contentMaxWidth}
          isWideLayout={isWideLayout}
          onScanCode={onPairDesktop}
          onPasteCode={onPastePairingCode}
        />
      </View>
    )
  }

  const allCollapsed = sections.length > 0 && sections.every((section) => section.collapsed)
  const showWorktreeHostBadge = (group: AggregatedProjectGroup) =>
    hostFilter === null && (model.hostTargets.length > 1 || group.instances.length > 1)

  const renderSectionHeader = ({
    section
  }: {
    section: SectionListData<ProjectWorktreeItem, SessionsProjectSection>
  }) => (
    <View style={styles.projectHeaderWrap}>
      <ProjectGroupCardHeader
        group={section.group}
        collapsed={section.collapsed}
        hasRows={section.group.worktrees.length > 0}
        onToggleCollapse={(mergeKey) => {
          if (!isSearching) {
            prefs.toggleProjectCollapse(mergeKey, defaultCollapsedKeys)
          }
        }}
        onQuickAdd={(group) => setQuickActionProjectKey(group.mergeKey)}
      />
    </View>
  )

  const renderItem = ({
    item,
    index,
    section
  }: SectionListRenderItemInfo<ProjectWorktreeItem, SessionsProjectSection>) => (
    <ProjectWorktreeRow
      item={item}
      showHostBadge={showWorktreeHostBadge(section.group)}
      isLast={index === section.data.length - 1}
      now={now}
      onPress={handleOpenWorktree}
    />
  )

  const hasVisibleBots =
    data.bots.rows.length > 0 || sharedRequests.length > 0 || canCreateBot || newGroup.available

  return (
    <View style={styles.container}>
      {headerNode}
      <SessionsFilterBar
        hostTargets={model.hostTargets}
        hostFilter={hostFilter}
        onHostFilterChange={setPickedHostFilter}
        query={query}
        onQueryChange={setQuery}
      />
      <SectionList<ProjectWorktreeItem, SessionsProjectSection>
        sections={sections}
        keyExtractor={(item) => item.itemKey}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <SessionsProjectsListHeader
            bots={data.bots}
            sharedRequests={sharedRequests}
            hostFilter={hostFilter}
            query={query}
            botsCollapsed={prefs.botsCollapsed}
            onToggleBotsCollapsed={prefs.toggleBotsCollapsed}
            showPaused={prefs.showPaused}
            onToggleShowPaused={prefs.toggleShowPaused}
            onOpenBot={onOpenBot}
            onNewBot={canCreateBot ? () => onNewBot(preferredComputerKey) : undefined}
            onNewGroup={newGroup.available ? newGroup.start : undefined}
            projectCount={filteredGroups.length}
            showToggleAll={!isSearching && sections.length > 5}
            allCollapsed={allCollapsed}
            onToggleAllProjects={() =>
              prefs.setAllProjectsCollapsed(
                sections.map((section) => section.key),
                !allCollapsed
              )
            }
          />
        }
        ListEmptyComponent={
          <SessionsListEmptyState
            isSearching={isSearching}
            hasHostFilter={hostFilter !== null}
            hasVisibleBots={hasVisibleBots}
            onClearFilters={() => {
              setQuery('')
              setPickedHostFilter(null)
            }}
          />
        }
        contentContainerStyle={[
          styles.listContent,
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.textSecondary}
            colors={[colors.textSecondary]}
          />
        }
      />
      <SessionsTabOverlays
        data={data}
        newGroupSheets={newGroup.sheets}
        quickActionProject={quickActionProject}
        hostFilter={hostFilter}
        lastHostByProject={prefs.lastHostByProject}
        newWorktreeRequest={newWorktreeRequest}
        openMobileSession={openMobileSession}
        bottomCovered={bottomCovered}
        toastMessage={toast.message}
        toastAction={toast.action}
        onCloseQuickAction={() => setQuickActionProjectKey(null)}
        onRememberHost={prefs.rememberHost}
        onNavigateSession={handleNavigateLaunchedSession}
        onOpenNewWorktree={handleOpenNewWorktree}
        onCloseNewWorktree={() => setNewWorktreeRequest(null)}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.groupedPage },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    flexGrow: 1
  },
  projectHeaderWrap: {
    marginTop: spacing.sm
  }
}))
