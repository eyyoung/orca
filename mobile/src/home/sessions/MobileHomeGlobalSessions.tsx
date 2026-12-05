// Native Home Global Sessions workbench: host pills, filters, active stream, collapsible Completed, and holdOrder anti-jump.
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react-native'
import { Fragment, memo, useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from '../home-list-styles'
import {
  hasActiveSessionFilters,
  MobileGlobalSessionFiltersBar
} from './MobileGlobalSessionFiltersBar'
import { MobileGlobalSessionRow } from './MobileGlobalSessionRow'
import type { HomeGlobalSessionsHandle } from './use-home-global-sessions'
import type { HomeGlobalSessionRowHandlers } from './use-home-session-row-actions'

const HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const

export const MobileHomeGlobalSessions = memo(function MobileHomeGlobalSessions(props: {
  globalSessions: HomeGlobalSessionsHandle
  handlers: HomeGlobalSessionRowHandlers
  now: number
  first: boolean
  hostsConnecting: boolean
  scrolling: boolean
}) {
  const { globalSessions, handlers, now, first, hostsConnecting, scrolling } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)

  const [completedOpen, setCompletedOpen] = useState(false)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [swipedOpenCount, setSwipedOpenCount] = useState(0)
  const swipedCountRef = useRef(0)

  const handleSwipeOpenChange = useCallback((open: boolean) => {
    const next = Math.max(0, swipedCountRef.current + (open ? 1 : -1))
    swipedCountRef.current = next
    setSwipedOpenCount(next)
  }, [])

  const { holdOrder, pendingUndoBatch } = globalSessions
  const shouldHold = scrolling || swipedOpenCount > 0 || pendingUndoBatch !== null
  useEffect(() => {
    holdOrder(shouldHold)
  }, [holdOrder, shouldHold])

  const { activeSessions, completedSessions, hostOptions, filters, setFilters } = globalSessions
  const showHost = hostOptions.length > 1 && !filters.hostTargetKey
  const filtered = hasActiveSessionFilters(filters)
  const filterBadgeCount =
    Number(Boolean(filters.query?.trim())) +
    Number(filters.unreadOnly === true) +
    Number(filters.showChildAgents === true) +
    Number(filters.showBotSessions === true)
  const controlsVisible = controlsOpen || filterBadgeCount > 0

  return (
    <View style={!first && styles.sectionTop}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>{t('home.sessions.heading', 'Sessions')}</Text>
          <Text style={styles.headerCount}>{activeSessions.length}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: controlsVisible }}
          accessibilityLabel={t('home.sessions.toggleFilters', 'Filter sessions')}
          hitSlop={HIT_SLOP}
          onPress={() => setControlsOpen((open) => !open)}
          style={({ pressed }) => [
            styles.filterButton,
            controlsVisible && styles.filterButtonActive,
            pressed && pressedStyle
          ]}
        >
          <SlidersHorizontal
            size={13}
            color={controlsVisible ? colors.onAccent : colors.textSecondary}
          />
          {filterBadgeCount > 0 ? (
            <Text style={styles.filterBadgeText}>{filterBadgeCount}</Text>
          ) : null}
        </Pressable>
      </View>

      <MobileGlobalSessionFiltersBar
        hostOptions={hostOptions}
        filters={filters}
        showControls={controlsVisible}
        onChangeFilters={setFilters}
      />

      {activeSessions.length > 0 ? (
        <View style={homeListStyles.group}>
          {activeSessions.map((item, index) => (
            <Fragment key={item.key}>
              {index > 0 ? <View style={homeListStyles.separator} /> : null}
              <MobileGlobalSessionRow
                item={item}
                now={now}
                showHost={showHost}
                handlers={handlers}
                onSwipeOpenChange={handleSwipeOpenChange}
              />
            </Fragment>
          ))}
        </View>
      ) : (
        <View style={[homeListStyles.group, styles.emptyBox]}>
          <Text style={styles.emptyTitle}>
            {filtered
              ? t('home.sessions.noMatchesTitle', 'No matching sessions')
              : completedSessions.length > 0
                ? t('home.sessions.allDoneTitle', 'All caught up')
                : hostsConnecting
                  ? t('home.sessions.connectingTitle', 'Connecting to your computers…')
                  : t('home.sessions.emptyTitle', 'No sessions yet')}
          </Text>
          {filtered ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setFilters({})}
              style={({ pressed }) => [styles.clearButton, pressed && pressedStyle]}
            >
              <Text style={styles.clearButtonText}>
                {t('home.sessions.clearFilters', 'Clear filters')}
              </Text>
            </Pressable>
          ) : completedSessions.length === 0 && !hostsConnecting ? (
            <Text style={styles.emptySubtitle}>
              {t(
                'home.sessions.emptySubtitle',
                'Tap + to start a session on any connected computer.'
              )}
            </Text>
          ) : null}
        </View>
      )}

      {completedSessions.length > 0 ? (
        <View style={styles.completedSection}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: completedOpen }}
            onPress={() => setCompletedOpen((open) => !open)}
            style={({ pressed }) => [styles.completedToggle, pressed && pressedStyle]}
          >
            {completedOpen ? (
              <ChevronDown size={14} color={colors.textMuted} />
            ) : (
              <ChevronRight size={14} color={colors.textMuted} />
            )}
            <Text style={styles.completedTitle}>
              {t('home.sessions.completedHeading', 'Completed ({{count}})', {
                count: completedSessions.length
              })}
            </Text>
          </Pressable>
          {completedOpen ? (
            <View style={homeListStyles.group}>
              {completedSessions.map((item, index) => (
                <Fragment key={item.key}>
                  {index > 0 ? <View style={homeListStyles.separator} /> : null}
                  <MobileGlobalSessionRow
                    item={item}
                    now={now}
                    showHost={showHost}
                    handlers={handlers}
                    onSwipeOpenChange={handleSwipeOpenChange}
                  />
                </Fragment>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  sectionTop: { marginTop: spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    paddingHorizontal: spacing.xs
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  headerTitle: { ...type.sectionHeader, color: colors.textSecondary },
  headerCount: {
    ...type.sectionHeader,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  filterButtonActive: {
    backgroundColor: colors.accentBlue,
    borderColor: colors.accentBlue
  },
  filterBadgeText: {
    ...type.meta,
    color: colors.onAccent,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  emptyBox: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.xs
  },
  emptyTitle: { ...type.rowTitle, color: colors.textSecondary, textAlign: 'center' },
  emptySubtitle: { ...type.rowSubtitle, color: colors.textMuted, textAlign: 'center' },
  clearButton: {
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised
  },
  clearButtonText: { ...type.meta, color: colors.accentBlue, fontWeight: '600' },
  completedSection: { marginTop: spacing.md, gap: spacing.xs },
  completedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs
  },
  completedTitle: {
    ...type.sectionHeader,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  }
}))
