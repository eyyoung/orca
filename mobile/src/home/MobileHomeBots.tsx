import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { memo, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { isPriorityHomeBotRow, partitionHomeBotRows } from './bots/home-bot-relayed-facts'
import type { HomeBotRow } from './bots/home-bot-rows'
import { MobileHomeBotRows, spansComputers } from './bots/MobileHomeBotRow'
import { HOME_ROW_TEXT_INSET, homeListStylesSheet } from './home-list-styles'

export { isPriorityHomeBotRow, partitionHomeBotRows }

const LINK_HIT_SLOP = { top: 12, bottom: 12, left: 10, right: 10 } as const

/** Feed's collapsible Bots section: all active/attention/unread bots visible, quiet idle overflow folded inline. */
export const MobileHomeBots = memo(function MobileHomeBots(props: {
  rows: readonly HomeBotRow[]
  onOpen: (row: HomeBotRow) => void
  onSeeAll: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const [sectionOpen, setSectionOpen] = useState(true)
  const [expandedExtra, setExpandedExtra] = useState(false)

  const { shown, hiddenCount, collapsibleCount } = useMemo(
    () => partitionHomeBotRows(props.rows, expandedExtra),
    [props.rows, expandedExtra]
  )
  const multiComputer = useMemo(() => spansComputers(props.rows), [props.rows])
  const named = useMemo(
    () =>
      new Set(
        shown
          .filter(
            (row) =>
              multiComputer ||
              (row.kind === 'bot' && row.isRelayed) ||
              shown.some((other) => other.title === row.title && other.placeKey !== row.placeKey)
          )
          .map((row) => row.key)
      ),
    [shown, multiComputer]
  )

  if (props.rows.length === 0) {
    return null
  }

  return (
    <>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: sectionOpen }}
          hitSlop={LINK_HIT_SLOP}
          onPress={() => setSectionOpen((open) => !open)}
          style={({ pressed }) => [styles.headerToggle, pressed && pressedStyle]}
        >
          {sectionOpen ? (
            <ChevronDown size={14} color={colors.textSecondary} />
          ) : (
            <ChevronRight size={14} color={colors.textSecondary} />
          )}
          <Text style={styles.headerTitle}>{t('bots.section.title', 'Bots')}</Text>
          <Text style={styles.headerCount}>{props.rows.length}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="link"
          hitSlop={LINK_HIT_SLOP}
          onPress={props.onSeeAll}
          style={({ pressed }) => pressed && pressedStyle}
        >
          <Text style={styles.seeAll}>{t('home.bots.seeAll', 'See all bots')}</Text>
        </Pressable>
      </View>
      {sectionOpen ? (
        <View style={homeListStyles.group}>
          <MobileHomeBotRows rows={shown} grouped nameComputer={named} onOpen={props.onOpen} />
          {collapsibleCount > 0 ? (
            <>
              <View style={[homeListStyles.separator, { marginLeft: HOME_ROW_TEXT_INSET }]} />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: expandedExtra }}
                onPress={() => setExpandedExtra((open) => !open)}
                style={({ pressed }) => [styles.expandRow, pressed && homeListStyles.rowPressed]}
              >
                <Text style={styles.expandLabel}>
                  {expandedExtra
                    ? t('home.bots.hideExtra', 'Hide quiet bots')
                    : t('home.bots.showMore', 'Show {{count}} more bots', { count: hiddenCount })}
                </Text>
                {expandedExtra ? (
                  <ChevronDown size={15} color={colors.textMuted} />
                ) : (
                  <ChevronRight size={15} color={colors.textMuted} />
                )}
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
    </>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    paddingHorizontal: spacing.xs
  },
  headerToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs
  },
  headerTitle: {
    ...type.sectionHeader,
    color: colors.textSecondary
  },
  headerCount: {
    ...type.sectionHeader,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  },
  seeAll: {
    ...type.sectionHeader,
    color: colors.accentBlue
  },
  expandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingLeft: HOME_ROW_TEXT_INSET,
    paddingRight: spacing.lg
  },
  expandLabel: {
    ...type.rowSubtitle,
    color: colors.textSecondary
  }
}))
