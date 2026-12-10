import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Alert, BackHandler, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { botGroupRouteHref } from '../bots/bot-group-room-host'
import { useOpenBotHome } from '../bots/use-open-bot-home'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { handOffPastedPairingCode } from '../pairing/pasted-pairing-code'
import { useSoftKeyboard } from '../platform/keyboard/keyboard-occlusion'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { HomeNewBotSheet } from './bots/HomeNewBotSheet'
import type { HomeBotRow } from './bots/home-bot-rows'
import { publishHomeHostAttentionCounts } from './home-host-attention-counts'
import { HOME_TABS, type HomeTabId } from './tabs/home-tabs'
import { MobileHomeActivityTab } from './tabs/MobileHomeActivityTab'
import { MobileHomeSessionsTab } from './tabs/MobileHomeSessionsTab'
import { MobileHomeTabBar } from './tabs/MobileHomeTabBar'
import { MobileHomeUsageTab } from './tabs/MobileHomeUsageTab'
import { useHomeSparePage } from './use-home-spare-page'
import { useMobileHomeData } from './use-mobile-home-data'

export function MobileHomeScreen() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const data = useMobileHomeData()
  useHomeSparePage(data.hostCatalogLoaded ? data.sortedHosts.map((host) => host.id) : [])
  const insets = useSafeAreaInsets()
  const openMobileAccounts = useOpenMobileAccounts()
  const [tab, setTab] = useState<HomeTabId>('activity')
  // A tab mounts on first visit and then stays mounted, keeping its scroll and data.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<HomeTabId>>(
    () => new Set(['activity'])
  )
  const [newBotState, setNewBotState] = useState<{
    open: boolean
    preferredComputerKey?: string
  }>({ open: false })
  const openBotHome = useOpenBotHome({ standalone: true })
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [focused, setFocused] = useState(true)

  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )

  useEffect(() => {
    publishHomeHostAttentionCounts({
      needsYouByHost: data.needsYouByHost,
      needsYouByRelayedHost: data.needsYouByRelayedHost
    })
  }, [data.needsYouByHost, data.needsYouByRelayedHost])

  const bottomCovered = tabBarHeight
  useMobileDictationClearance(focused ? bottomCovered : 0)
  const agentActions = useAgentListRowActions(
    bottomCovered,
    data.sortedHosts,
    data.applyAgentActivity,
    data.clearLocalWithUndo,
    data.restoreClearedLocal,
    {
      clients: data.allClients,
      botIndex: data.activityBotIndex,
      refetchHostAgents: data.refetchHostAgents,
      onAddPendingClosedKey: data.addPendingClosedKey,
      onRemovePendingClosedKey: data.removePendingClosedKey
    }
  )

  const selectTab = useCallback((next: HomeTabId) => {
    setTab(next)
    setVisitedTabs((visited) => (visited.has(next) ? visited : new Set([...visited, next])))
  }, [])

  // Android Back from another tab returns to Activity before it leaves the app.
  useFocusEffect(
    useCallback(() => {
      if (tab === 'activity') {
        return undefined
      }
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        selectTab('activity')
        return true
      })
      return () => subscription.remove()
    }, [selectTab, tab])
  )

  const { router, bots, allClients, connectedHosts } = data
  const pairDesktop = useCallback(() => router.push('/pair-scan'), [router])
  const pastePairingCode = useCallback(
    (code: string) => {
      handOffPastedPairingCode(code)
      router.push('/pair-scan')
    },
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const openMachines = useCallback(() => router.push('/machines'), [router])
  const openBot = useCallback(
    (row: HomeBotRow) =>
      row.kind === 'shared'
        ? router.push(
            `/h/${encodeURIComponent(row.pairedHostId)}/shared/${encodeURIComponent(row.environmentId)}`
          )
        : row.offline
          ? Alert.alert(
              t('bots.list.cantReach', 'Can’t reach {{host}}. Its bots show when it’s back.', {
                host: row.hostLabel
              })
            )
          : row.kind === 'bot'
            ? openBotHome(row, row.bot)
            : router.push(botGroupRouteHref(row.pairedHostId, row.group.id, row.executionHost)),
    [openBotHome, router, t]
  )
  const openNewBot = useCallback(
    (preferredComputerKey?: string) => setNewBotState({ open: true, preferredComputerKey }),
    []
  )
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
  const newWorkspace = useCallback(
    (preferredHostId?: string) => {
      const ids = preferredHostId ? [preferredHostId] : connectedHosts.map((host) => host.id)
      router.push(newWorkspaceOverlayHref(ids))
    },
    [connectedHosts, router]
  )

  const contentBottom = spacing.xl

  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.fill}>
          {HOME_TABS.map((id) =>
            visitedTabs.has(id) ? (
              <View key={id} style={id === tab ? styles.fill : styles.hidden}>
                {id === 'activity' ? (
                  <MobileHomeActivityTab
                    data={data}
                    handlers={agentActions.handlers}
                    onNewWorkspace={newWorkspace}
                    onOpenSettings={openSettings}
                    onPairDesktop={pairDesktop}
                    onPastePairingCode={pastePairingCode}
                  />
                ) : id === 'sessions' ? (
                  <MobileHomeSessionsTab
                    data={data}
                    active={id === tab}
                    activated={visitedTabs.has('sessions')}
                    bottomCovered={bottomCovered}
                    onOpenBot={openBot}
                    onNewBot={openNewBot}
                    onOpenMachines={openMachines}
                    onOpenSettings={openSettings}
                    onPairDesktop={pairDesktop}
                    onPastePairingCode={pastePairingCode}
                  />
                ) : (
                  <MobileHomeUsageTab
                    active={id === tab}
                    hosts={data.sortedHosts}
                    connectedHosts={data.connectedHosts}
                    hostStates={data.hostStates}
                    accountsByHost={data.accountsByHost}
                    stats={data.stats}
                    bottomInset={contentBottom}
                    onOpenAccounts={openMobileAccounts}
                  />
                )}
              </View>
            ) : null
          )}
        </View>
        <View onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)}>
          <HomeTabBarUnderKeyboard focused={focused}>
            <MobileHomeTabBar
              tabs={HOME_TABS}
              active={tab}
              bottomInset={insets.bottom}
              activityBadge={data.activityNeedsYouCount}
              onSelect={selectTab}
            />
          </HomeTabBarUnderKeyboard>
        </View>
        {agentActions.sheet}
        <HomeNewBotSheet
          visible={newBotState.open}
          bots={bots}
          clientOf={clientOf}
          preferredComputerKey={newBotState.preferredComputerKey}
          onClose={() => setNewBotState({ open: false })}
        />
      </SafeAreaView>
    </GestureHandlerRootView>
  )
}

function HomeTabBarUnderKeyboard(props: { focused: boolean; children: ReactNode }) {
  const styles = useThemedStyles(stylesSheet)
  const keyboardUp = useSoftKeyboard().visible
  return <View style={props.focused && keyboardUp && styles.hidden}>{props.children}</View>
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.groupedPage },
  fill: { flex: 1 },
  hidden: { display: 'none' }
}))
