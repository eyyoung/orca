// Host pills, search box, and lightweight filter toggles for Home's Global Sessions workbench.
import { Search, X } from 'lucide-react-native'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeGlobalSessionFilters, HomeSessionHostOption } from './home-global-session-types'

export function hasActiveSessionFilters(filters: HomeGlobalSessionFilters): boolean {
  return (
    Boolean(filters.hostTargetKey) ||
    Boolean(filters.query?.trim()) ||
    filters.unreadOnly === true ||
    filters.showChildAgents === true ||
    filters.showBotSessions === true
  )
}

export function MobileGlobalSessionFiltersBar(props: {
  hostOptions: readonly HomeSessionHostOption[]
  filters: HomeGlobalSessionFilters
  showControls: boolean
  onChangeFilters: (
    update:
      | HomeGlobalSessionFilters
      | ((previous: HomeGlobalSessionFilters) => HomeGlobalSessionFilters)
  ) => void
}) {
  const { hostOptions, filters, showControls, onChangeFilters } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const multiHost = hostOptions.length > 1
  const selectedHost = filters.hostTargetKey ?? null

  if (!multiHost && !showControls) {
    return null
  }

  return (
    <View style={styles.container}>
      {multiHost ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pillsRow}
          keyboardShouldPersistTaps="handled"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: selectedHost === null }}
            onPress={() => onChangeFilters((prev) => ({ ...prev, hostTargetKey: null }))}
            style={({ pressed }) => [
              styles.pill,
              selectedHost === null && styles.pillActive,
              pressed && pressedStyle
            ]}
          >
            <Text style={[styles.pillText, selectedHost === null && styles.pillTextActive]}>
              {t('home.sessions.filterAllHosts', 'All')}
            </Text>
          </Pressable>
          {hostOptions.map((host) => {
            const active = selectedHost === host.targetKey
            return (
              <Pressable
                key={host.targetKey}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() =>
                  onChangeFilters((prev) => ({
                    ...prev,
                    hostTargetKey: prev.hostTargetKey === host.targetKey ? null : host.targetKey
                  }))
                }
                style={({ pressed }) => [
                  styles.pill,
                  active && styles.pillActive,
                  pressed && pressedStyle
                ]}
              >
                <View
                  style={[
                    styles.hostDot,
                    { backgroundColor: host.connected ? colors.agentDone : colors.textMuted }
                  ]}
                />
                <Text style={[styles.pillText, active && styles.pillTextActive]} numberOfLines={1}>
                  {host.label}
                </Text>
                {host.activeCount > 0 ? (
                  <Text style={[styles.pillCount, active && styles.pillTextActive]}>
                    {host.activeCount}
                  </Text>
                ) : null}
              </Pressable>
            )
          })}
        </ScrollView>
      ) : null}

      {showControls ? (
        <View style={styles.controlsWrap}>
          <View style={styles.searchBox}>
            <Search size={14} color={colors.textMuted} />
            <TextInput
              value={filters.query ?? ''}
              onChangeText={(text) => onChangeFilters((prev) => ({ ...prev, query: text }))}
              placeholder={t('home.sessions.searchPlaceholder', 'Search sessions')}
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              style={styles.searchInput}
            />
            {filters.query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('home.sessions.clearSearch', 'Clear search')}
                onPress={() => onChangeFilters((prev) => ({ ...prev, query: '' }))}
                hitSlop={8}
              >
                <X size={14} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillsRow}
            keyboardShouldPersistTaps="handled"
          >
            <FilterToggleChip
              label={t('home.sessions.filterUnread', 'Unread')}
              active={filters.unreadOnly === true}
              onPress={() => onChangeFilters((prev) => ({ ...prev, unreadOnly: !prev.unreadOnly }))}
            />
            <FilterToggleChip
              label={t('home.sessions.filterWorkers', 'Workers')}
              active={filters.showChildAgents === true}
              onPress={() =>
                onChangeFilters((prev) => ({ ...prev, showChildAgents: !prev.showChildAgents }))
              }
            />
            <FilterToggleChip
              label={t('home.sessions.filterBots', 'Bots')}
              active={filters.showBotSessions === true}
              onPress={() =>
                onChangeFilters((prev) => ({ ...prev, showBotSessions: !prev.showBotSessions }))
              }
            />
          </ScrollView>
        </View>
      ) : null}
    </View>
  )
}

function FilterToggleChip(props: { label: string; active: boolean; onPress: () => void }) {
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.chip,
        props.active && styles.pillActive,
        pressed && pressedStyle
      ]}
    >
      <Text style={[styles.chipText, props.active && styles.pillTextActive]}>{props.label}</Text>
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { gap: spacing.xs, marginBottom: spacing.sm },
  pillsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  pillActive: {
    backgroundColor: colors.accentBlue,
    borderColor: colors.accentBlue
  },
  hostDot: { width: 6, height: 6, borderRadius: radii.pill },
  pillText: { ...type.meta, color: colors.textSecondary, fontWeight: '500', maxWidth: 140 },
  pillCount: { ...type.meta, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  pillTextActive: { color: colors.onAccent },
  controlsWrap: { gap: spacing.xs },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    minHeight: 34,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  searchInput: {
    ...type.rowSubtitle,
    flex: 1,
    color: colors.textPrimary,
    paddingVertical: 5
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  chipText: { ...type.meta, color: colors.textSecondary, fontWeight: '500' }
}))
