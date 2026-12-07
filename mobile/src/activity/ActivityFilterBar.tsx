import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { ActivityCommandCounts, ActivityStatusFilter } from './activity-command-model'

export type ActivityFilterBarProps = Readonly<{
  statusFilter: ActivityStatusFilter
  onStatusFilterChange: (next: ActivityStatusFilter) => void
  counts: ActivityCommandCounts
  query: string
  onQueryChange: (next: string) => void
}>

/** Sticky status filter pills (All / Needs you / Running / Completed) plus compact real-time search bar. */
export function ActivityFilterBar(props: ActivityFilterBarProps) {
  const { statusFilter, onStatusFilterChange, counts, query, onQueryChange } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const pills: readonly {
    id: ActivityStatusFilter
    label: string
    count: number
    dotColor?: string
  }[] = [
    { id: 'all', label: t('activity.filters.all', 'All'), count: counts.all },
    {
      id: 'needs-you',
      label: t('activity.filters.needsYou', 'Needs you'),
      count: counts.needsYou,
      dotColor: counts.needsYou > 0 ? colors.agentQuestion : undefined
    },
    {
      id: 'working',
      label: t('activity.filters.working', 'Running'),
      count: counts.working,
      dotColor: counts.working > 0 ? colors.agentWorking : undefined
    },
    { id: 'done', label: t('activity.filters.done', 'Completed'), count: counts.done }
  ]

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillsRow}
        keyboardShouldPersistTaps="handled"
      >
        {pills.map((pill) => {
          const selected = pill.id === statusFilter
          return (
            <Pressable
              key={pill.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`${pill.label} (${pill.count})`}
              onPress={() => onStatusFilterChange(pill.id)}
              style={({ pressed }) => [
                styles.pill,
                selected && styles.pillSelected,
                pressed && pressedStyle
              ]}
            >
              {pill.dotColor ? (
                <View style={[styles.dot, { backgroundColor: pill.dotColor }]} />
              ) : null}
              <Text style={[styles.pillLabel, selected && styles.pillLabelSelected]}>
                {pill.label}
              </Text>
              <Text style={[styles.pillCount, selected && styles.pillCountSelected]}>
                {pill.count}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
      <View style={styles.searchWrap}>
        <MobileSearchField
          value={query}
          onChangeText={onQueryChange}
          placeholder={t(
            'activity.search.placeholder',
            'Search sessions, tools, repos, branches, hosts…'
          )}
          style={styles.searchField}
        />
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: {
    backgroundColor: colors.groupedPage,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    paddingBottom: spacing.sm,
    gap: spacing.sm
  },
  pillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  pillSelected: {
    backgroundColor: colors.surfaceBright,
    borderColor: colors.surfaceBright
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill
  },
  pillLabel: {
    ...type.buttonCompact,
    fontWeight: '500',
    color: colors.textSecondary
  },
  pillLabelSelected: {
    color: colors.bgBase,
    fontWeight: '600'
  },
  pillCount: {
    ...type.meta,
    color: colors.textMuted
  },
  pillCountSelected: {
    color: colors.bgBase,
    opacity: 0.85
  },
  searchWrap: {
    paddingHorizontal: spacing.lg
  },
  searchField: {
    minHeight: 36,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  }
}))
