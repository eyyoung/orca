import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import type { ActivityCommandCounts, ActivitySectionKind } from './activity-command-model'
import { MobileHomeSectionHeading } from '../home/MobileHomeSectionHeading'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

const CLEAR_ALL_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const

export function ActivitySectionHeader(props: {
  kind: ActivitySectionKind | 'collapsed'
  title?: string
  count: number
  first: boolean
  collapsedOpen: boolean
  collapsedExpandable?: boolean
  counts: ActivityCommandCounts
  offlineHostsCount: number
  onToggleCollapsed: () => void
  onClearDone?: () => void
  onClearAllCleared?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  if (props.kind === 'collapsed') {
    const parts: string[] = []
    if (props.counts.idle > 0) {
      parts.push(t('activity.collapsed.idleCount', '{{count}} idle', { count: props.counts.idle }))
    }
    if (props.counts.cleared > 0) {
      parts.push(
        t('activity.collapsed.clearedCount', '{{count}} cleared', { count: props.counts.cleared })
      )
    }
    if (props.offlineHostsCount > 0) {
      parts.push(
        t('activity.collapsed.offlineHosts', '{{count}} offline host', {
          count: props.offlineHostsCount
        })
      )
    } else if (props.counts.offline > 0) {
      parts.push(`${props.counts.offline} · ${t('agents.sections.offline', 'Offline')}`)
    }
    const clearAllButton =
      props.onClearAllCleared && props.counts.cleared > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('activity.collapsed.clearAll', 'Clear all')}
          hitSlop={CLEAR_ALL_HIT_SLOP}
          onPress={(event) => {
            event.stopPropagation()
            props.onClearAllCleared?.()
          }}
          style={({ pressed }) => pressed && pressedStyle}
        >
          <Text style={styles.clearAllText} numberOfLines={1}>
            {t('activity.collapsed.clearAll', 'Clear all')}
          </Text>
        </Pressable>
      ) : null
    const expandable = props.collapsedExpandable !== false
    if (!expandable) {
      return (
        <View style={styles.collapsedBar}>
          <Text style={styles.collapsedBarText} numberOfLines={1}>
            {parts.join(' · ')}
          </Text>
          {clearAllButton}
        </View>
      )
    }
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.collapsedOpen }}
        onPress={props.onToggleCollapsed}
        style={({ pressed }) => [styles.collapsedBar, pressed && styles.collapsedBarPressed]}
      >
        {props.collapsedOpen ? (
          <ChevronDown size={15} color={colors.textMuted} />
        ) : (
          <ChevronRight size={15} color={colors.textMuted} />
        )}
        <Text style={styles.collapsedBarText} numberOfLines={1}>
          {parts.join(' · ')}
        </Text>
        {clearAllButton}
      </Pressable>
    )
  }

  const sectionTitles: Partial<Record<ActivitySectionKind, string>> = {
    'needs-you': t('activity.sections.needsYou', 'Needs attention'),
    working: t('activity.sections.working', 'Running'),
    recent: t('activity.sections.recent', 'Recent')
  }
  return (
    <View style={styles.sectionHeaderWrap}>
      <MobileHomeSectionHeading
        title={sectionTitles[props.kind] ?? props.title ?? ''}
        count={props.count}
        aside={props.onClearDone ? t('activity.sections.clearDone', 'Clear done') : undefined}
        onAsidePress={props.onClearDone}
        first={props.first}
      />
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  sectionHeaderWrap: { paddingHorizontal: spacing.lg },
  collapsedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    minHeight: 40,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup
  },
  collapsedBarPressed: { backgroundColor: colors.translucentFill },
  collapsedBarText: { ...type.footnote, color: colors.textSecondary, flex: 1 },
  clearAllText: { ...type.sectionHeader, color: colors.accentBlue }
}))
