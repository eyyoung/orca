import { Settings } from 'lucide-react-native'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { Animated as ScrollAnimated, RefreshControl, View } from 'react-native'
import Animated, {
  FadeIn,
  ReduceMotion,
  withTiming,
  type LayoutAnimationsValues
} from 'react-native-reanimated'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from '../bots/home-bot-rows'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeAppUpdateCard } from '../MobileHomeAppUpdateCard'
import { MobileHomeBots } from '../MobileHomeBots'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostList } from '../MobileHomeHostList'
import { MobileHomeTasksSection } from '../MobileHomeTasksSection'
import {
  HomeComputersDrawerButton,
  MobileHomeComputersDrawer
} from '../sessions/MobileHomeComputersDrawer'
import { MobileHomeGlobalSessions } from '../sessions/MobileHomeGlobalSessions'
import type { HomeGlobalSessionRowHandlers } from '../sessions/use-home-session-row-actions'
import type { MobileHomeData } from '../use-mobile-home-data'
import { HOME_EASE_OUT } from './home-tabs'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'

const SCROLL_ORDER_HOLD_MS = 1_500

/** Home's first tab: collapsible Bots, Global Sessions workbench, compact Computers, and Tasks. */
export function MobileHomeFeedTab(props: {
  data: MobileHomeData
  bottomInset: number
  sessionHandlers: HomeGlobalSessionRowHandlers
  onOpenBot: (row: HomeBotRow) => void
  onSeeAllBots: () => void
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onPastePairingCode: (code: string) => void
  onOpenTasks: (hostId: string) => void
  onOpenSettings: () => void
  active: boolean
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data } = props
  const [refreshing, setRefreshing] = useState(false)
  const [computersDrawerOpen, setComputersDrawerOpen] = useState(false)
  const [scrolling, setScrolling] = useState(false)
  const scrollHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const animate = useFeedMotion(props.active)
  const tabTitle = useMobileHomeTabTitle({ refreshable: true })
  const title = t('home.tabs.feed', 'Feed')

  useEffect(
    () => () => {
      if (scrollHoldTimerRef.current) {
        clearTimeout(scrollHoldTimerRef.current)
      }
    },
    []
  )

  const handleScrollBeginDrag = useCallback(() => {
    if (scrollHoldTimerRef.current) {
      clearTimeout(scrollHoldTimerRef.current)
      scrollHoldTimerRef.current = null
    }
    setScrolling(true)
  }, [])

  const scheduleScrollRelease = useCallback(() => {
    if (scrollHoldTimerRef.current) {
      clearTimeout(scrollHoldTimerRef.current)
    }
    scrollHoldTimerRef.current = setTimeout(() => {
      scrollHoldTimerRef.current = null
      setScrolling(false)
    }, SCROLL_ORDER_HOLD_MS)
  }, [])

  const totalComputers = data.sortedHostCatalog.length
  const onlineComputers = data.connectedHosts.length
  const headerNeedsAttention =
    data.globalSessions.needsAttentionCount > 0 || data.agentsNeedingYou.length > 0

  const header = (
    <MobileHomeTabHeader
      title={title}
      tabTitle={tabTitle}
      trailing={
        <View style={styles.headerTrailing}>
          {totalComputers > 0 ? (
            <HomeComputersDrawerButton
              onlineCount={onlineComputers}
              totalCount={totalComputers}
              needsAttention={headerNeedsAttention}
              onPress={() => setComputersDrawerOpen(true)}
            />
          ) : null}
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={props.onOpenSettings}
          />
        </View>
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
    void Promise.all([data.refreshAgents(), data.globalSessions.refreshSessions()]).finally(() =>
      setRefreshing(false)
    )
  }
  const hasBots = data.bots.rows.length > 0

  return (
    <>
      {header}
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={scheduleScrollRelease}
        onMomentumScrollEnd={scheduleScrollRelease}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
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
        <FeedMotionContext value={animate}>
          <FeedSection>
            <MobileHomeAppMoveBanner />
          </FeedSection>
          {hasBots ? (
            <FeedSection>
              <MobileHomeBots
                rows={data.bots.rows}
                onOpen={props.onOpenBot}
                onSeeAll={props.onSeeAllBots}
              />
            </FeedSection>
          ) : null}
          <FeedSection>
            <MobileHomeGlobalSessions
              globalSessions={data.globalSessions}
              handlers={props.sessionHandlers}
              now={data.agentList.now}
              first={!hasBots}
              hostsConnecting={data.hostsConnecting}
              scrolling={scrolling}
            />
          </FeedSection>
          <FeedSection>
            <MobileHomeHostList
              autoConnectHostIds={data.autoConnectHostIds}
              first={false}
              collapsible
              defaultCollapsed
              hostAttempts={data.hostAttempts}
              hostLastConnected={data.hostLastConnected}
              hostConnections={data.hostConnections}
              hosts={data.sortedHostCatalog}
              hostStates={data.hostStates}
              needsYouByHost={data.needsYouByHost}
              worktreeInfo={data.worktreeInfo}
              onOpen={props.onOpenHost}
              onOpenActions={props.onOpenHostActions}
              onPairDesktop={props.onPairDesktop}
            />
            <MobileHomeTasksSection
              connectedHosts={data.connectedHosts}
              onOpen={props.onOpenTasks}
            />
            <MobileHomeAppUpdateCard />
          </FeedSection>
        </FeedMotionContext>
      </ScrollAnimated.ScrollView>
      <MobileHomeComputersDrawer
        visible={computersDrawerOpen}
        onClose={() => setComputersDrawerOpen(false)}
        autoConnectHostIds={data.autoConnectHostIds}
        hostAttempts={data.hostAttempts}
        hostLastConnected={data.hostLastConnected}
        hostConnections={data.hostConnections}
        hosts={data.sortedHostCatalog}
        hostStates={data.hostStates}
        needsYouByHost={data.needsYouByHost}
        worktreeInfo={data.worktreeInfo}
        onOpenHost={props.onOpenHost}
        onOpenHostActions={props.onOpenHostActions}
        onPairDesktop={props.onPairDesktop}
      />
    </>
  )
}

const SECTION_MOVE_MS = 220

function sectionLayout(values: LayoutAnimationsValues) {
  'worklet'
  const timing = { duration: SECTION_MOVE_MS, easing: HOME_EASE_OUT }
  return {
    initialValues: { originY: values.currentOriginY, height: values.currentHeight },
    animations: {
      originY: withTiming(values.targetOriginY, timing),
      height: withTiming(values.targetHeight, timing)
    }
  }
}

const SECTION_ENTERING = FadeIn.duration(180).easing(HOME_EASE_OUT).reduceMotion(ReduceMotion.Never)
const FeedMotionContext = createContext(false)

function useFeedMotion(active: boolean): boolean {
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (!active) {
      setAnimate(false)
      return undefined
    }
    const frame = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [active])
  return active && animate
}

function FeedSection({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(stylesSheet)
  const animate = useContext(FeedMotionContext)
  const reduceMotion = useReduceMotion()
  return (
    <Animated.View
      style={styles.content}
      entering={animate ? SECTION_ENTERING : undefined}
      layout={animate && !reduceMotion ? sectionLayout : undefined}
    >
      {children}
    </Animated.View>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg },
  headerTrailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs }
}))
