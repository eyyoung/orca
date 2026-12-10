import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  RefreshControl,
  SectionList,
  View,
  type SectionListData,
  type SectionListRenderItemInfo
} from 'react-native'
import { ActivityCardRow } from '../../activity/ActivityCardRow'
import { ActivityEmptyState } from '../../activity/ActivityEmptyState'
import { ActivityFilterBar } from '../../activity/ActivityFilterBar'
import { ActivityHeaderControls } from '../../activity/ActivityHeaderControls'
import { ActivitySectionHeader } from '../../activity/ActivitySectionHeader'
import {
  buildActivityCommandModel,
  type ActivityCommandRow,
  type ActivityHostFilter,
  type ActivitySectionKind,
  type ActivityStatusFilter
} from '../../activity/activity-command-model'
import { useActivityListStability } from '../../activity/use-activity-list-stability'
import { DEFAULT_AGENT_LIST_VIEW } from '../../agents/agent-list-model'
import { loadAgentListView, saveAgentListView } from '../../agents/agent-list-preferences'
import type { ActivityRowHandlers } from '../../agents/use-agent-list-row-actions'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useSerializedStoredState } from '../../storage/use-serialized-stored-state'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  isDisclosureOpen,
  toggleDisclosure
} from '../../worktree/agent-lineage/agent-child-disclosure'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import type { MobileHomeData } from '../use-mobile-home-data'

const workersDisclosureKey = (rowKey: string) => `activity:workers:${rowKey}`

type ActivityListItem = Readonly<{
  itemKey: string
  row: ActivityCommandRow
  workersOpen?: boolean
}>

type ActivityListSection = Readonly<{
  key: string
  kind: ActivitySectionKind | 'collapsed'
  title?: string
  data: readonly ActivityListItem[]
  clearRows?: readonly ActivityCommandRow[]
}>

function expandWorkers(rows: readonly ActivityCommandRow[], prefix: string): ActivityListItem[] {
  return rows.flatMap((row): ActivityListItem[] => {
    const itemKey = `${prefix}${row.key}`
    const workersOpen =
      row.workers.length > 0 ? isDisclosureOpen(workersDisclosureKey(row.key)) : undefined
    const nested = workersOpen
      ? row.workers.map((worker) => ({ itemKey: `${itemKey}>${worker.key}`, row: worker }))
      : []
    return [{ itemKey, row, workersOpen }, ...nested]
  })
}

export function MobileHomeActivityTab(props: {
  data: MobileHomeData
  handlers: ActivityRowHandlers
  onNewWorkspace: (preferredHostId?: string) => void
  onOpenSettings: () => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
}) {
  const { data, handlers, onNewWorkspace, onOpenSettings, onPairDesktop, onPastePairingCode } =
    props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const hosts = data.sortedHosts
  const hostById = useMemo(() => new Map(hosts.map((host) => [host.id, host])), [hosts])

  const stored = useSerializedStoredState(
    DEFAULT_AGENT_LIST_VIEW,
    loadAgentListView,
    saveAgentListView
  )
  const { refresh: refreshStoredView } = stored
  useEffect(() => refreshStoredView(), [refreshStoredView])
  const view = stored.value

  const [statusFilter, setStatusFilter] = useState<ActivityStatusFilter>('all')
  const [pickedHostFilter, setPickedHostFilter] = useState<ActivityHostFilter>(null)
  const [query, setQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [collapsedOpen, setCollapsedOpen] = useState(false)
  const [disclosureRevision, setDisclosureRevision] = useState(0)
  const {
    committedRanks,
    frozenOrderBySection,
    syncModelState,
    resetStability,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
    onSwipeStateChange
  } = useActivityListStability()

  const hostFilter: ActivityHostFilter = useMemo(() => {
    if (!pickedHostFilter) {
      return null
    }
    if (pickedHostFilter.kind === 'desktop') {
      return hosts.some((host) => host.id === pickedHostFilter.hostId) ? pickedHostFilter : null
    }
    return data.relayedPicks.some(
      (pick) =>
        pick.desktopHostId === pickedHostFilter.hostId &&
        pick.host.hostId === pickedHostFilter.executionHostId
    )
      ? pickedHostFilter
      : null
  }, [data.relayedPicks, hosts, pickedHostFilter])

  const model = useMemo(
    () =>
      buildActivityCommandModel(data.activityCommandInput, {
        view,
        statusFilter,
        hostFilter,
        query,
        committedRanks,
        frozenOrderBySection
      }),
    [
      data.activityCommandInput,
      view,
      statusFilter,
      hostFilter,
      query,
      committedRanks,
      frozenOrderBySection
    ]
  )

  useEffect(() => {
    syncModelState(model.sections, model.ranks)
  }, [model.ranks, model.sections, syncModelState])

  const handleStatusFilterChange = useCallback(
    (next: ActivityStatusFilter) => {
      setStatusFilter(next)
      resetStability()
    },
    [resetStability]
  )

  const handleHostFilterChange = useCallback(
    (next: ActivityHostFilter) => {
      setPickedHostFilter(next)
      resetStability()
    },
    [resetStability]
  )

  const handleViewChange = useCallback(
    (next: typeof view) => {
      stored.setValue(next)
      stored.persist(next)
      resetStability()
    },
    [resetStability, stored]
  )

  const handleRefresh = useCallback(() => {
    setRefreshing(true)
    resetStability()
    void data.refreshAgents().finally(() => setRefreshing(false))
  }, [data, resetStability])

  const handleToggleWorkers = useCallback((rowKey: string) => {
    toggleDisclosure(workersDisclosureKey(rowKey))
    setDisclosureRevision((rev) => rev + 1)
  }, [])

  const offlineHostsCount = useMemo(
    () => hosts.filter((host) => data.hostStates[host.id] !== 'connected').length,
    [data.hostStates, hosts]
  )
  const onlineHostCount = data.connectedHosts.length + data.relayedPicks.length
  const allVisibleRows = useMemo(
    () => model.sections.flatMap((section) => section.data.flatMap((row) => [row, ...row.workers])),
    [model.sections]
  )
  const unreadRows = useMemo(
    () => allVisibleRows.filter((row) => row.unread && !row.offline),
    [allVisibleRows]
  )
  const clearableRows = useMemo(
    () => allVisibleRows.filter((row) => row.clearable && !row.offline),
    [allVisibleRows]
  )
  const clearedCollapsedRows = useMemo(
    () => model.collapsedRows.filter((row) => row.locallyCleared && !row.offline),
    [model.collapsedRows]
  )
  const newSessionHandler = useMemo(() => {
    if (data.connectedHosts.length === 0) {
      return undefined
    }
    if (hostFilter && data.hostStates[hostFilter.hostId] === 'connected') {
      return () => onNewWorkspace(hostFilter.hostId)
    }
    return () => onNewWorkspace()
  }, [data.connectedHosts.length, data.hostStates, hostFilter, onNewWorkspace])

  // Keep ListEmptyComponent visible when no active or collapsed rows exist yet (e.g. cold boot while connecting).
  const showCollapsedSection =
    statusFilter === 'all' &&
    (model.collapsedRows.length > 0 ||
      (model.sections.length > 0 && offlineHostsCount > 0 && !query.trim()))

  const listSections = useMemo((): ActivityListSection[] => {
    const prefix = disclosureRevision >= 0 ? '' : ''
    const built: ActivityListSection[] = model.sections.map((section) => {
      const clearRows =
        section.kind === 'recent'
          ? section.data.filter((row) => row.clearable && !row.offline)
          : undefined
      return {
        key: section.key,
        kind: section.kind,
        title: section.title,
        data: expandWorkers(section.data, prefix),
        clearRows: clearRows && clearRows.length > 0 ? clearRows : undefined
      }
    })
    if (showCollapsedSection) {
      built.push({
        key: 'collapsed',
        kind: 'collapsed',
        data: collapsedOpen ? expandWorkers(model.collapsedRows, 'p3>') : []
      })
    }
    return built
  }, [collapsedOpen, disclosureRevision, model.collapsedRows, model.sections, showCollapsedSection])

  const renderSectionHeader = useCallback(
    ({ section }: { section: SectionListData<ActivityListItem, ActivityListSection> }) => (
      <ActivitySectionHeader
        kind={section.kind}
        title={section.title}
        count={section.data.length}
        first={listSections[0]?.key === section.key}
        collapsedOpen={collapsedOpen}
        collapsedExpandable={model.collapsedRows.length > 0}
        counts={model.counts}
        offlineHostsCount={offlineHostsCount}
        onToggleCollapsed={() => setCollapsedOpen((open) => !open)}
        onClearDone={
          section.clearRows ? () => handlers.onClear(section.clearRows ?? []) : undefined
        }
        onClearAllCleared={
          section.kind === 'collapsed' && clearedCollapsedRows.length > 0
            ? () => handlers.onRemoveCleared(clearedCollapsedRows)
            : undefined
        }
      />
    ),
    [
      clearedCollapsedRows,
      collapsedOpen,
      handlers,
      listSections,
      model.collapsedRows.length,
      model.counts,
      offlineHostsCount
    ]
  )

  const renderItem = useCallback(
    ({
      item,
      index,
      section
    }: SectionListRenderItemInfo<ActivityListItem, ActivityListSection>) => (
      <ActivityCardRow
        row={item.row}
        host={hostById.get(item.row.hostId) ?? null}
        showDesktop={model.nameDesktop}
        now={data.activityCommandInput.now}
        isFirst={index === 0}
        isLast={index === section.data.length - 1}
        workersOpen={item.workersOpen}
        onToggleWorkers={handleToggleWorkers}
        onSwipeStateChange={onSwipeStateChange}
        handlers={handlers}
      />
    ),
    [
      data.activityCommandInput.now,
      handleToggleWorkers,
      handlers,
      hostById,
      model.nameDesktop,
      onSwipeStateChange
    ]
  )

  const headerNode = (
    <ActivityHeaderControls
      hosts={hosts}
      hostStates={data.hostStates}
      relayedPicks={data.relayedPicks}
      hostFilter={hostFilter}
      onHostFilterChange={handleHostFilterChange}
      counts={model.counts}
      onlineHostCount={onlineHostCount}
      view={view}
      onViewChange={handleViewChange}
      unreadCount={unreadRows.length}
      clearableCount={clearableRows.length}
      onMarkAllRead={() => handlers.onSetRead(unreadRows, true)}
      onClearFinished={() => handlers.onClear(clearableRows)}
      onNewSession={newSessionHandler}
      onOpenSettings={onOpenSettings}
    />
  )

  if (!data.homeListsReady) {
    return (
      <View style={styles.container}>
        {headerNode}
        <MobileStateView loading title={t('agents.list.loading', 'Loading agents…')} />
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

  const awaitingDesktop = hosts.some((host) =>
    data.hostStates[host.id] === 'connected'
      ? !data.worktreeInfo[host.id]?.catalogUnavailable
      : !data.unreachableHosts.has(host.id)
  )

  return (
    <View style={styles.container}>
      {headerNode}
      <ActivityFilterBar
        statusFilter={statusFilter}
        onStatusFilterChange={handleStatusFilterChange}
        counts={model.counts}
        query={query}
        onQueryChange={setQuery}
      />
      <SectionList<ActivityListItem, ActivityListSection>
        sections={listSections}
        keyExtractor={(item) => item.itemKey}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScrollBeginDrag={onScrollBeginDrag}
        onScrollEndDrag={onScrollEndDrag}
        onMomentumScrollBegin={onMomentumScrollBegin}
        onMomentumScrollEnd={onMomentumScrollEnd}
        ListHeaderComponent={
          <View style={styles.bannerWrap}>
            <MobileHomeAppMoveBanner />
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <ActivityEmptyState
              query={query}
              statusFilter={statusFilter}
              anyLive={model.anyLive}
              awaitingDesktop={awaitingDesktop}
            />
          </View>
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
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.groupedPage },
  bannerWrap: { paddingHorizontal: spacing.lg },
  listContent: { paddingTop: spacing.xs, paddingBottom: spacing.xl, flexGrow: 1 },
  emptyWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg }
}))
