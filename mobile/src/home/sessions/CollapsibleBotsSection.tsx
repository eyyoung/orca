import { Bot, ChevronDown, ChevronRight, Eye, EyeOff, Mail, Plus, Users } from 'lucide-react-native'
import { useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type HostInstance } from 'react-native'
import type { SharedBotPhoneRequest } from '../../../../src/shared/bots/bot-share-phone'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { PullDownMenu } from '../../components/nav-bar/PullDownMenu'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { LIST_LEADING_INSET } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow, HomeBots } from '../bots/home-bot-rows'
import { MobileHomeBotRows, spansComputers } from '../bots/MobileHomeBotRow'
import { MobileSharedAgentRequestRows } from '../bots/MobileSharedAgentRequestRows'
import { homeListStylesSheet } from '../home-list-styles'
import type { SessionsHostFilter } from './sessions-grouping-types'

type HostRequest = { pairedHostId: string; request: SharedBotPhoneRequest }

function matchesHostFilter(row: HomeBotRow, filter: SessionsHostFilter): boolean {
  if (!filter) {
    return true
  }
  return row.pairedHostId === filter.pairedHostId && row.executionHost === filter.executionHostId
}

function matchesRequestFilter(entry: HostRequest, filter: SessionsHostFilter): boolean {
  if (!filter) {
    return true
  }
  return (
    filter.executionHostId === LOCAL_EXECUTION_HOST_ID && entry.pairedHostId === filter.pairedHostId
  )
}

function botMatchesQuery(row: HomeBotRow, needle: string): boolean {
  return (
    row.title.toLowerCase().includes(needle) ||
    row.hostLabel.toLowerCase().includes(needle) ||
    row.preview.toLowerCase().includes(needle)
  )
}

export function CollapsibleBotsSection(props: {
  bots: HomeBots
  sharedRequests: readonly HostRequest[]
  hostFilter: SessionsHostFilter
  query: string
  collapsed: boolean
  onToggleCollapsed: () => void
  showPaused: boolean
  onToggleShowPaused: () => void
  onOpenBot: (row: HomeBotRow) => void
  onNewBot?: () => void
  onNewGroup?: () => void
}) {
  const {
    bots,
    sharedRequests,
    hostFilter,
    query,
    collapsed,
    onToggleCollapsed,
    showPaused,
    onToggleShowPaused,
    onOpenBot,
    onNewBot,
    onNewGroup
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const listStyles = useThemedStyles(homeListStylesSheet)
  const [menuOpen, setMenuOpen] = useState(false)
  const [revealedSearchQuery, setRevealedSearchQuery] = useState<string | null>(null)
  const newRef = useRef<HostInstance>(null)

  const needle = query.trim().toLowerCase()
  const isSearching = needle !== ''

  const hostRows = bots.rows.filter((row) => matchesHostFilter(row, hostFilter))
  const hostRequests = sharedRequests.filter((req) => matchesRequestFilter(req, hostFilter))

  const searchRows = isSearching ? hostRows.filter((row) => botMatchesQuery(row, needle)) : hostRows
  const shownRequests = isSearching
    ? hostRequests.filter(
        (entry) =>
          entry.request.botName.toLowerCase().includes(needle) ||
          entry.request.ownerName.toLowerCase().includes(needle)
      )
    : hostRequests

  const pausedRows = searchRows.filter((row) => row.kind === 'bot' && row.bot.paused)
  const activeRows = searchRows.filter((row) => row.kind !== 'bot' || !row.bot.paused)
  const effectiveShowPaused = showPaused || (isSearching && revealedSearchQuery === query)
  const shownRows = effectiveShowPaused ? searchRows : activeRows

  const newActions: ActionSheetAction[] = [
    ...(onNewBot
      ? [
          {
            id: 'new-bot',
            label: t('bots.section.newBot', 'New bot'),
            icon: Bot,
            closeBeforePress: true,
            onPress: onNewBot
          }
        ]
      : []),
    ...(onNewGroup
      ? [
          {
            id: 'new-group',
            label: t('bots.groups.newGroup', 'New group'),
            icon: Users,
            closeBeforePress: true,
            onPress: onNewGroup
          }
        ]
      : [])
  ]

  if (
    isSearching &&
    shownRows.length === 0 &&
    shownRequests.length === 0 &&
    pausedRows.length === 0
  ) {
    return null
  }

  if (
    !isSearching &&
    hostRows.length === 0 &&
    hostRequests.length === 0 &&
    newActions.length === 0
  ) {
    return null
  }

  const expanded = isSearching || !collapsed
  const needsYouCount = hostRows.reduce((sum, row) => sum + row.needsYou, 0)
  const headerCount = isSearching
    ? shownRows.length + shownRequests.length
    : hostRows.length + hostRequests.length
  const showComputerNames = hostFilter === null && spansComputers(bots.rows)
  const nameComputer = showComputerNames ? new Set(shownRows.map((row) => row.key)) : undefined

  const pausedRowCount = pausedRows.length
  const showPausedToggle =
    isSearching && !effectiveShowPaused ? pausedRowCount > 0 : !isSearching && pausedRowCount > 0
  const hasCardBody = shownRequests.length > 0 || shownRows.length > 0 || showPausedToggle

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={t('home.sessions.botsSectionToggle', 'Bots, {{count}}', {
            count: headerCount
          })}
          onPress={isSearching ? undefined : onToggleCollapsed}
          style={({ pressed }) => [styles.headerMain, !isSearching && pressed && pressedStyle]}
        >
          {expanded ? (
            <ChevronDown size={15} color={colors.textSecondary} strokeWidth={2.2} />
          ) : (
            <ChevronRight size={15} color={colors.textSecondary} strokeWidth={2.2} />
          )}
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('home.tabs.bots', 'Bots')}
          </Text>
          <Text style={styles.headerCount}>({headerCount})</Text>
          {needsYouCount > 0 ? (
            <View style={styles.needsYouPill}>
              <Text style={styles.needsYouPillText}>
                {t('home.sessions.needsYouCount', '{{count}} need you', { count: needsYouCount })}
              </Text>
            </View>
          ) : null}
          {!expanded && hostRequests.length > 0 ? (
            <View style={styles.invitePill}>
              <Mail size={11} color={colors.onAccent} strokeWidth={2.3} />
              <Text style={styles.invitePillText}>
                {t('home.sessions.invitesCount', '{{count}}', { count: hostRequests.length })}
              </Text>
            </View>
          ) : null}
        </Pressable>
        {newActions.length > 0 ? (
          <Pressable
            ref={newRef}
            accessibilityRole="button"
            accessibilityLabel={
              newActions.length === 1
                ? newActions[0]!.label
                : t('home.bots.new', 'New bot or group')
            }
            onPress={newActions.length === 1 ? newActions[0]!.onPress : () => setMenuOpen(true)}
            hitSlop={6}
            style={({ pressed }) => [styles.addButton, pressed && pressedStyle]}
          >
            <Plus size={16} color={colors.textSecondary} strokeWidth={2.2} />
          </Pressable>
        ) : null}
      </View>

      {expanded && hasCardBody ? (
        <View style={listStyles.group}>
          <MobileSharedAgentRequestRows requests={shownRequests} />
          {shownRequests.length > 0 && shownRows.length > 0 ? (
            <View style={styles.insetSeparator} />
          ) : null}
          {shownRows.length > 0 ? (
            <MobileHomeBotRows
              rows={shownRows}
              grouped
              nameComputer={nameComputer}
              onOpen={onOpenBot}
            />
          ) : null}
          {showPausedToggle ? (
            <>
              {shownRows.length > 0 || shownRequests.length > 0 ? (
                <View style={styles.insetSeparator} />
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (isSearching) {
                    setRevealedSearchQuery(query)
                  } else {
                    onToggleShowPaused()
                  }
                }}
                style={({ pressed }) => [styles.pausedRow, pressed && listStyles.rowPressed]}
              >
                {effectiveShowPaused ? (
                  <EyeOff size={15} color={colors.textMuted} />
                ) : (
                  <Eye size={15} color={colors.textMuted} />
                )}
                <Text style={styles.pausedRowText}>
                  {isSearching
                    ? pausedRowCount === 1
                      ? t('home.sessions.showPausedMatch_one', '{{count}} paused match · Show', {
                          count: pausedRowCount
                        })
                      : t(
                          'home.sessions.showPausedMatch_other',
                          '{{count}} paused matches · Show',
                          {
                            count: pausedRowCount
                          }
                        )
                    : showPaused
                      ? t('home.sessions.hidePausedBots', 'Hide paused bots')
                      : pausedRowCount === 1
                        ? t('home.sessions.showPausedBots_one', 'Show {{count}} paused bot', {
                            count: pausedRowCount
                          })
                        : t('home.sessions.showPausedBots_other', 'Show {{count}} paused bots', {
                            count: pausedRowCount
                          })}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : expanded && !isSearching && hostRows.length === 0 ? (
        <Text style={styles.emptyHint}>
          {t('home.sessions.noBotsHint', 'No bots yet. Tap + to create one.')}
        </Text>
      ) : null}

      <PullDownMenu
        visible={menuOpen}
        anchorRef={newRef}
        groups={[newActions]}
        onClose={() => setMenuOpen(false)}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  section: {
    marginBottom: spacing.lg
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    marginBottom: spacing.xs
  },
  headerMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingRight: spacing.sm
  },
  headerTitle: {
    ...type.sectionHeader,
    color: colors.textSecondary
  },
  headerCount: {
    ...type.meta,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  },
  needsYouPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.agentQuestion
  },
  needsYouPillText: {
    ...type.badge,
    color: colors.onAgentQuestion
  },
  invitePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.accentBlue
  },
  invitePillText: {
    ...type.badge,
    color: colors.onAccent
  },
  addButton: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sheetGroup,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  insetSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginLeft: LIST_LEADING_INSET
  },
  pausedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: 11
  },
  pausedRowText: {
    ...type.rowSubtitle,
    color: colors.textSecondary
  },
  emptyHint: {
    ...type.rowSubtitle,
    color: colors.textMuted,
    paddingVertical: spacing.xs
  }
}))
