import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { AggregatedProjectInstance, SessionsHostStatus } from './sessions-grouping-types'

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

export function QuickActionTargetPickers(
  props: Readonly<{
    hostTabs: readonly AggregatedProjectInstance[]
    sameHostInstances: readonly AggregatedProjectInstance[]
    selectedInstance: AggregatedProjectInstance
    disabled?: boolean
    onSelectInstance: (instance: AggregatedProjectInstance) => void
  }>
) {
  const {
    hostTabs,
    sameHostInstances,
    selectedInstance,
    disabled: pickerDisabled = false,
    onSelectInstance
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <>
      {hostTabs.length > 1 ? (
        <View style={styles.pickerSection}>
          <Text style={styles.pickerLabel}>
            {t('home.sessions.quickLaunch.targetHost', 'Computer')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillRow}
          >
            {hostTabs.map((inst) => {
              const selected = inst.targetKey === selectedInstance.targetKey
              const hostOffline = !inst.hostConnected
              const disabled = pickerDisabled || hostOffline
              return (
                <Pressable
                  key={inst.targetKey}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => onSelectInstance(inst)}
                  style={({ pressed }) => [
                    styles.hostPill,
                    selected && styles.hostPillSelected,
                    disabled && styles.hostPillDisabled,
                    pressed && !disabled && pressedStyle
                  ]}
                >
                  <View
                    style={[
                      styles.hostDot,
                      { backgroundColor: statusDotColor(inst.hostStatus, colors) }
                    ]}
                  />
                  <Text
                    style={[styles.hostPillText, selected && styles.hostPillTextSelected]}
                    numberOfLines={1}
                  >
                    {inst.hostLabel}
                  </Text>
                  {hostOffline ? (
                    <Text style={styles.offlineTag}>{t('agents.sections.offline', 'Offline')}</Text>
                  ) : null}
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      ) : null}

      {sameHostInstances.length > 1 ? (
        <View style={styles.pickerSection}>
          <Text style={styles.pickerLabel}>
            {t('home.sessions.quickLaunch.targetPath', 'Path')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillRow}
          >
            {sameHostInstances.map((inst) => {
              const selected = inst.instanceKey === selectedInstance.instanceKey
              return (
                <Pressable
                  key={inst.instanceKey}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: pickerDisabled }}
                  disabled={pickerDisabled}
                  onPress={() => onSelectInstance(inst)}
                  style={({ pressed }) => [
                    styles.hostPill,
                    selected && styles.hostPillSelected,
                    pickerDisabled && styles.hostPillDisabled,
                    pressed && !pickerDisabled && pressedStyle
                  ]}
                >
                  <Text
                    style={[styles.hostPillText, selected && styles.hostPillTextSelected]}
                    numberOfLines={1}
                  >
                    {inst.pathTail ?? inst.repoPath}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      ) : null}
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  pickerSection: {
    gap: spacing.xs
  },
  pickerLabel: {
    ...type.meta,
    color: colors.textMuted,
    paddingHorizontal: spacing.xs
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm
  },
  hostPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    maxWidth: 180
  },
  hostPillSelected: {
    backgroundColor: colors.surfaceBright,
    borderColor: colors.surfaceBright
  },
  hostPillDisabled: {
    opacity: 0.45
  },
  hostDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill
  },
  hostPillText: {
    ...type.buttonCompact,
    color: colors.textSecondary,
    flexShrink: 1
  },
  hostPillTextSelected: {
    color: colors.bgBase,
    fontWeight: '600'
  },
  offlineTag: {
    ...type.meta,
    color: colors.textMuted
  }
}))
