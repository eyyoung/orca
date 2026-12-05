import { memo, useMemo } from 'react'
import { Text, View } from 'react-native'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { mobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import { mobileBotRowLimitText } from '../../bots/mobile-bot-row-line'
import { MobileBotFaceStack } from '../../bots/MobileBotFaceStack'
import { MobileBotRowView } from '../../bots/MobileBotHomeRow'
import {
  MobileBotNeedsYouCount,
  MobileBotRowAvatar,
  MobileBotRowStatus,
  MobileBotUpNextCount
} from '../../bots/MobileBotRowBadges'
import { MobileConnectorSourceIcon } from '../../bots/MobileConnectorSourceIcon'
import { useMobileBotUsageLimitStop } from '../../bots/use-mobile-bot-usage-limit-stop'
import { useSharedNowSnapshot } from '../../hooks/use-now'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from './home-bot-rows'

const keepNow = (now: number): number => now
const noClock = (): number => 0

/** A bot or room on Home: full desktop-parity status dot, badges, channel icon, and host label. */
export const MobileHomeBotRow = memo(function MobileHomeBotRow(props: {
  row: HomeBotRow
  divider: boolean
  grouped?: boolean
  nameComputer?: boolean
  onOpen: (row: HomeBotRow) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { row } = props
  const surface = props.grouped ? colors.sheetGroup : undefined
  const live =
    row.kind === 'bot' && row.dot !== null && row.executionHost === LOCAL_EXECUTION_HOST_ID
  const now = useSharedNowSnapshot(60_000, live ? keepNow : noClock)
  const homeId = row.kind === 'bot' ? botHomeWorktreeId(row.bot) : null
  const workspaceIds = useMemo(() => (homeId ? [homeId] : []), [homeId])
  const stop = useMobileBotUsageLimitStop(live ? row.pairedHostId : null, workspaceIds, now)
  const limitText =
    row.kind === 'bot'
      ? mobileBotRowLimitText(
          stop,
          row.line,
          { dot: row.dot, chatSessionId: row.bot.chatSessionId },
          now,
          t,
          intlLocale
        )
      : null
  const showHost = props.nameComputer === true || (row.kind === 'bot' && row.isRelayed)
  const previewText = showHost
    ? [row.hostLabel, limitText ?? row.preview].filter(Boolean).join(' · ')
    : (limitText ?? row.preview)
  const placeSource =
    limitText === null && row.kind === 'bot' && !row.offline ? row.placeSource : null
  const workerPillText =
    row.kind === 'bot' && !row.offline
      ? row.activeWorkersCount > 0
        ? row.activeWorkersCount === 1
          ? t('agents.list.workers_one', '{{count}} worker', { count: row.activeWorkersCount })
          : t('agents.list.workers_other', '{{count}} workers', { count: row.activeWorkersCount })
        : row.activeChatsCount > 1
          ? t('home.bots.activeChatsCount', '{{count}} chats', { count: row.activeChatsCount })
          : null
      : null

  return (
    <MobileBotRowView
      avatar={
        row.kind === 'bot' ? (
          <MobileBotRowAvatar
            avatar={mobileBotAvatarSource(row.bot)}
            dot={row.dot}
            stopped={limitText !== null}
            surface={surface}
          />
        ) : (
          <>
            <MobileBotFaceStack faces={row.faces} ringColor={surface} />
            <MobileBotRowStatus dot={row.dot} surface={surface} />
          </>
        )
      }
      title={row.title}
      unread={row.unread}
      preview={previewText}
      previewLeading={
        placeSource ? <MobileConnectorSourceIcon source={placeSource} size={12} /> : undefined
      }
      asking={limitText === null && row.kind === 'bot' && row.asking}
      age={row.age}
      dimmed={row.offline === true || (row.kind === 'bot' && row.bot.paused)}
      divider={props.divider}
      onPress={() => props.onOpen(row)}
      titleTrailing={
        <>
          {row.unread ? <View style={styles.unreadDot} /> : null}
          {workerPillText ? (
            <View style={styles.activityPill}>
              <Text style={styles.activityPillText} numberOfLines={1}>
                {workerPillText}
              </Text>
            </View>
          ) : null}
          {row.kind === 'bot' && row.upNext > 0 ? (
            <MobileBotUpNextCount count={row.upNext} />
          ) : null}
          {row.needsYou > 0 ? <MobileBotNeedsYouCount count={row.needsYou} /> : null}
        </>
      }
    />
  )
})

export const MobileHomeBotRows = memo(function MobileHomeBotRows(props: {
  rows: readonly HomeBotRow[]
  grouped?: boolean
  nameComputer?: ReadonlySet<string>
  onOpen: (row: HomeBotRow) => void
}) {
  return props.rows.map((row, index) => (
    <MobileHomeBotRow
      key={row.key}
      row={row}
      divider={index > 0}
      grouped={props.grouped}
      nameComputer={props.nameComputer?.has(row.key)}
      onOpen={props.onOpen}
    />
  ))
})

export function spansComputers(rows: readonly HomeBotRow[]): boolean {
  const first = rows[0]?.placeKey
  return rows.some((row) => row.placeKey !== first)
}

export function homeBotRowsByComputer(
  rows: readonly HomeBotRow[]
): { placeKey: string; label: string; rows: HomeBotRow[] }[] {
  const byPlace = new Map<string, { placeKey: string; label: string; rows: HomeBotRow[] }>()
  for (const row of rows) {
    const place = byPlace.get(row.placeKey)
    if (place) {
      place.rows.push(row)
    } else {
      byPlace.set(row.placeKey, { placeKey: row.placeKey, label: row.hostLabel, rows: [row] })
    }
  }
  return [...byPlace.values()]
}

const stylesSheet = themedStyleSheet((colors) => ({
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.statusAmber
  },
  activityPill: {
    paddingHorizontal: spacing.xsm,
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised
  },
  activityPillText: {
    ...type.meta,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums']
  }
}))
