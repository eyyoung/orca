import { Check, CheckCheck, Ellipsis, SquareTerminal } from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Animated as ScrollAnimated, RefreshControl, View, type HostInstance } from 'react-native'
import { DEFAULT_AGENT_LIST_VIEW } from '../../agents/agent-list-model'
import { loadAgentListView, saveAgentListView } from '../../agents/agent-list-preferences'
import { agentStatusGroup } from '../../agents/agent-list-rows'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../../components/nav-bar/PullDownMenu'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useSerializedStoredState } from '../../storage/use-serialized-stored-state'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { groupGlobalSessionsForAgentsTab } from '../sessions/global-sessions-agent-groups'
import type { HomeGlobalSessionRowHandlers } from '../sessions/use-home-session-row-actions'
import type { MobileHomeData } from '../use-mobile-home-data'
import { MobileHomeAgentsBottomBar } from './MobileHomeAgentsBottomBar'
import { MobileHomeAgentsSections } from './MobileHomeAgentsSections'
import { useHomeTabComputer } from './MobileHomeTabComputer'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'

const ALL_COMPUTERS = ''

/** Every session across paired & relayed computers, grouped multi-dimensionally with Done/Reopen + 5s Undo. */
export function MobileHomeAgentsTab(props: {
  data: MobileHomeData
  sessionHandlers: HomeGlobalSessionRowHandlers
  active: boolean
  onBarHeightChange: (height: number) => void
  onNewWorkspace?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, sessionHandlers } = props
  const hosts = data.sortedHosts
  const stored = useSerializedStoredState(
    DEFAULT_AGENT_LIST_VIEW,
    loadAgentListView,
    saveAgentListView
  )
  const { refresh } = stored
  useEffect(() => refresh(), [refresh])
  const view = stored.value
  const [query, setQuery] = useState('')
  const [pickedHost, setPickedHost] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [idleOpen, setIdleOpen] = useState(false)
  const [completedOpen, setCompletedOpen] = useState(false)
  const [barHeight, setBarHeight] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const moreRef = useRef<HostInstance>(null)
  const { onBarHeightChange } = props
  const onBarHeight = useCallback(
    (height: number) => {
      setBarHeight(height)
      onBarHeightChange(height)
    },
    [onBarHeightChange]
  )

  const hostOptions = data.globalSessions.hostOptions
  const hostFilter =
    pickedHost !== null && hostOptions.some((option) => option.targetKey === pickedHost)
      ? pickedHost
      : null
  const { now } = data.agentList
  const grouped = useMemo(
    () =>
      groupGlobalSessionsForAgentsTab({
        allSessions: data.globalSessions.allSessions,
        view,
        hostFilter,
        query,
        multiHost: hostOptions.length > 1
      }),
    [data.globalSessions.allSessions, view, hostFilter, query, hostOptions.length]
  )

  const activeRows = useMemo(
    () => grouped.sections.flatMap((section) => [...section.rows, ...(section.idleRows ?? [])]),
    [grouped.sections]
  )
  const unreadRows = useMemo(
    () => activeRows.filter((item) => !item.stale && !item.offline && item.unread),
    [activeRows]
  )
  const finishedRows = useMemo(
    () => activeRows.filter((item) => !item.stale && agentStatusGroup(item.status) === 'done'),
    [activeRows]
  )

  const pullToRefresh = () => {
    setRefreshing(true)
    void Promise.all([data.refreshAgents(), data.globalSessions.refreshSessions()]).finally(() =>
      setRefreshing(false)
    )
  }
  const setView = (next: typeof view) => {
    stored.setValue(next)
    stored.persist(next)
  }

  const menuGroups: ActionSheetAction[][] = [
    [
      {
        id: 'mark-all-read',
        label: t('agents.options.markAllRead', 'Mark all read'),
        icon: CheckCheck,
        disabled: unreadRows.length === 0,
        onPress: () => sessionHandlers.onSetRead(unreadRows, true)
      },
      {
        id: 'mark-finished-done',
        label: t('home.sessions.markFinishedDone', 'Mark finished done'),
        icon: Check,
        disabled: finishedRows.length === 0,
        onPress: () => sessionHandlers.onComplete(finishedRows)
      }
    ]
  ]

  const emptyState = (): ReactNode => {
    const trimmed = query.trim()
    if (trimmed) {
      return (
        <MobileHomeTabEmpty
          icon={SquareTerminal}
          title={t('agents.list.noMatches', 'No agents match “{{query}}”', { query: trimmed })}
        />
      )
    }
    if (hosts.length === 0) {
      return (
        <MobileHomeTabEmpty
          icon={SquareTerminal}
          title={t('agents.list.emptyTitle', 'No agents running')}
          message={t('agents.list.pairComputer', 'Pair a computer to see its agents here.')}
        />
      )
    }
    if (!grouped.anyLive && data.hostsConnecting) {
      return <MobileStateView loading title={t('agents.list.loading', 'Loading agents…')} />
    }
    if (data.connectedHosts.length === 0 && grouped.completedSessions.length === 0) {
      return (
        <MobileHomeTabEmpty
          icon={SquareTerminal}
          title={t('agents.list.noComputerTitle', 'No computer connected')}
          message={t('agents.list.noComputerBody', 'Agents show up here once a computer connects.')}
        />
      )
    }
    return (
      <MobileHomeTabEmpty
        icon={SquareTerminal}
        title={t('agents.list.emptyTitle', 'No agents running')}
        message={t(
          'agents.list.emptyBody',
          'Start an agent in any workspace and it shows up here.'
        )}
      />
    )
  }

  const tabTitle = useMobileHomeTabTitle({ refreshable: true })
  const title = t('home.tabs.agents', 'Agents')
  const allComputers = t('agents.filterSheet.allComputers', 'All computers')
  const selectedOption = hostOptions.find((option) => option.targetKey === hostFilter) ?? null
  const label = selectedOption ? selectedOption.label : allComputers
  const computerOptions = useMemo(
    () => [
      { value: ALL_COMPUTERS, label: allComputers },
      ...hostOptions.map((option) => ({ value: option.targetKey, label: option.label }))
    ],
    [allComputers, hostOptions]
  )
  const { computer, picker } = useHomeTabComputer({
    label,
    state: selectedOption ? (selectedOption.connected ? 'connected' : 'disconnected') : null,
    pickerTitle: t('agents.filterSheet.computer', 'Computer'),
    options: computerOptions,
    selected: hostFilter ?? ALL_COMPUTERS,
    onPick: (value) => setPickedHost(value === ALL_COMPUTERS ? null : value),
    chooseLabel: t('home.tabs.chooseComputer', '{{desktop}}, choose another computer', {
      desktop: label
    })
  })
  const shownComputer = hostOptions.length > 1 ? computer : null

  return (
    <>
      <MobileHomeTabHeader
        title={title}
        tabTitle={tabTitle}
        computer={shownComputer}
        trailing={
          <NavBarButton
            ref={moreRef}
            icon={Ellipsis}
            accessibilityLabel={t('agents.options.more', 'More')}
            active={menuOpen}
            onPress={() => setMenuOpen(true)}
          />
        }
      />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: barHeight + spacing.sm },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pullToRefresh}
            tintColor={colors.textSecondary}
            colors={[colors.textSecondary]}
          />
        }
      >
        <MobileHomeTabTitle title={title} tabTitle={tabTitle} computer={shownComputer} />
        <View style={styles.content}>
          {!data.hostCatalogLoaded ? null : grouped.sections.length === 0 &&
            grouped.completedSessions.length === 0 ? (
            emptyState()
          ) : (
            <MobileHomeAgentsSections
              sections={grouped.sections}
              completedSessions={grouped.completedSessions}
              showCompletedHost={hostOptions.length > 1 && !hostFilter}
              idleOpen={idleOpen}
              onToggleIdle={() => setIdleOpen((open) => !open)}
              completedOpen={completedOpen}
              onToggleCompleted={() => setCompletedOpen((open) => !open)}
              now={now}
              sessionHandlers={sessionHandlers}
            />
          )}
        </View>
      </ScrollAnimated.ScrollView>
      {props.active ? (
        <MobileHomeAgentsBottomBar
          query={query}
          onQueryChange={setQuery}
          onCoveredHeightChange={onBarHeight}
          onNewWorkspace={props.onNewWorkspace}
          hosts={hosts}
          view={view}
          onViewChange={setView}
        />
      ) : null}
      <PullDownMenu
        visible={menuOpen}
        anchorRef={moreRef}
        groups={menuGroups}
        onClose={() => setMenuOpen(false)}
      />
      {picker}
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg }
}))
