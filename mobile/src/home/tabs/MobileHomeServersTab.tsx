import { CalendarClock, ListTodo, Settings } from 'lucide-react-native'
import { useState } from 'react'
import { Animated as ScrollAnimated, RefreshControl, View } from 'react-native'
import { ListGroup, ListRow, LIST_LEADING_INSET } from '../../components/list/ListGroup'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { PickerModal } from '../../components/sheets/PickerModal'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useConnectedHostPicker } from '../../host-catalog/selection/use-connected-host-picker'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeAppUpdateCard } from '../MobileHomeAppUpdateCard'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostList } from '../MobileHomeHostList'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import type { MobileHomeData } from '../use-mobile-home-data'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'

/** Tab 2 (Servers): paired computers, their relayed/WSL sub-hosts, pairing entry, and compact Tools group. */
export function MobileHomeServersTab(props: {
  data: MobileHomeData
  bottomInset: number
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
  onOpenAutomations: () => void
  onOpenTasks: (hostId: string) => void
  onOpenSettings: () => void
}) {
  const { data } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const [refreshing, setRefreshing] = useState(false)
  const tabTitle = useMobileHomeTabTitle({ refreshable: true })
  const title = t('home.tabs.servers', 'Servers')
  const taskHostPicker = useConnectedHostPicker(data.connectedHosts)

  const header = (
    <MobileHomeTabHeader
      title={title}
      tabTitle={tabTitle}
      trailing={
        <NavBarButton
          icon={Settings}
          accessibilityLabel={t('common.settings', 'Settings')}
          onPress={props.onOpenSettings}
        />
      }
    />
  )
  const pageTitle = <MobileHomeTabTitle title={title} tabTitle={tabTitle} />

  if (!data.homeListsReady) {
    return (
      <>
        {header}
        {pageTitle}
      </>
    )
  }

  if (data.hostCatalog.length === 0) {
    return (
      <>
        {header}
        {pageTitle}
        <MobileHomeEmptyState
          contentMaxWidth={contentMaxWidth}
          isWideLayout={isWideLayout}
          onScanCode={props.onPairDesktop}
          onPasteCode={props.onPastePairingCode}
        />
      </>
    )
  }

  const refresh = () => {
    setRefreshing(true)
    void data.refreshAgents().finally(() => setRefreshing(false))
  }

  const hasConnectedHost = data.connectedHosts.length > 0

  return (
    <>
      {header}
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.textSecondary}
            colors={[colors.textSecondary]}
          />
        }
      >
        {pageTitle}
        <View style={styles.content}>
          <MobileHomeAppMoveBanner />
          <MobileHomeHostList
            autoConnectHostIds={data.autoConnectHostIds}
            first
            hostAttempts={data.hostAttempts}
            hostLastConnected={data.hostLastConnected}
            hostConnections={data.hostConnections}
            hosts={data.sortedHostCatalog}
            hostStates={data.hostStates}
            needsYouByHost={data.needsYouByHost}
            needsYouByRelayedHost={data.needsYouByRelayedHost}
            relayedHostsByDesktop={data.relayedHostsByDesktop}
            worktreeInfo={data.worktreeInfo}
            onOpen={props.onOpenHost}
            onOpenActions={props.onOpenHostActions}
            onPairDesktop={props.onPairDesktop}
          />
          <MobileHomeSectionHeading title={t('home.servers.toolsHeading', 'Tools')} first={false} />
          <ListGroup separatorInset={LIST_LEADING_INSET}>
            <ListRow
              title={t('home.tabs.automations', 'Automations')}
              subtitle={t('home.servers.automationsSubtitle', 'Scheduled runs across computers')}
              leading={<CalendarClock size={18} color={colors.textSecondary} />}
              navigates
              onPress={props.onOpenAutomations}
            />
            <ListRow
              title={t('home.sections.tasks', 'Tasks')}
              subtitle={
                hasConnectedHost
                  ? t('home.servers.tasksSubtitle', 'Issues and workspace tasks')
                  : t('home.servers.connectToOpen', 'Connect a computer to open')
              }
              leading={<ListTodo size={18} color={colors.textSecondary} />}
              disabled={!hasConnectedHost}
              navigates={data.connectedHosts.length === 1}
              picker={data.connectedHosts.length > 1}
              onPress={() => taskHostPicker.pickHost(props.onOpenTasks)}
            />
          </ListGroup>
          <MobileHomeAppUpdateCard />
        </View>
      </ScrollAnimated.ScrollView>
      <PickerModal
        title={t('home.listFooter.openTasksOn', 'Open Tasks on')}
        {...taskHostPicker.pickerProps}
      />
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg }
}))
