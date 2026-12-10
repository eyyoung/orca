import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type {
  SessionsHostFilter,
  SessionsHostStatus,
  SessionsHostTarget
} from './sessions-grouping-types'

function statusDotColor(
  status: SessionsHostStatus,
  colors: ReturnType<typeof useMobileColors>
): string {
  switch (status) {
    case 'online':
      return colors.statusGreen
    case 'connecting':
      return colors.statusAmber
    case 'error':
      return colors.statusRed
    case 'offline':
      return colors.textMuted
  }
}

function isSameFilter(a: SessionsHostFilter, target: SessionsHostTarget): boolean {
  return (
    a !== null &&
    a.pairedHostId === target.pairedHostId &&
    a.executionHostId === target.executionHostId
  )
}

export function SessionsFilterBar(
  props: Readonly<{
    hostTargets: readonly SessionsHostTarget[]
    hostFilter: SessionsHostFilter
    onHostFilterChange: (next: SessionsHostFilter) => void
    query: string
    onQueryChange: (next: string) => void
  }>
) {
  const { hostTargets, hostFilter, onHostFilterChange, query, onQueryChange } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <View style={styles.container}>
      {hostTargets.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pillsRow}
          keyboardShouldPersistTaps="handled"
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: hostFilter === null }}
            accessibilityLabel={t('home.sessions.allHosts', 'All')}
            onPress={() => onHostFilterChange(null)}
            style={({ pressed }) => [
              styles.pill,
              hostFilter === null && styles.pillSelected,
              pressed && pressedStyle
            ]}
          >
            <Text style={[styles.pillLabel, hostFilter === null && styles.pillLabelSelected]}>
              {t('home.sessions.allHosts', 'All')}
            </Text>
          </Pressable>
          {hostTargets.map((target) => {
            const selected = isSameFilter(hostFilter, target)
            return (
              <Pressable
                key={target.targetKey}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={target.label}
                onPress={() =>
                  onHostFilterChange({
                    pairedHostId: target.pairedHostId,
                    executionHostId: target.executionHostId
                  })
                }
                style={({ pressed }) => [
                  styles.pill,
                  selected && styles.pillSelected,
                  pressed && pressedStyle
                ]}
              >
                <View
                  style={[styles.dot, { backgroundColor: statusDotColor(target.status, colors) }]}
                />
                <Text
                  style={[styles.pillLabel, selected && styles.pillLabelSelected]}
                  numberOfLines={1}
                >
                  {target.label}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
      ) : null}
      <View style={styles.searchWrap}>
        <MobileSearchField
          value={query}
          onChangeText={onQueryChange}
          placeholder={t('home.sessions.searchPlaceholder', 'Search bots, projects, workspaces…')}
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
    borderColor: colors.borderSubtle,
    maxWidth: 180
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
    color: colors.textSecondary,
    flexShrink: 1
  },
  pillLabelSelected: {
    color: colors.bgBase,
    fontWeight: '600'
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
