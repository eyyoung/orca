// Agent / blank terminal selector with Chat/CLI switch for HomeQuickSessionSheet.
import { Terminal } from 'lucide-react-native'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { MobileAgentIcon } from '../../components/icons/MobileAgentIcon'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { MobileNewTabAgentOption } from '../../session/agent-launch/mobile-new-tab-agent-options'
import type { NewTabAgentSurfaceChoice } from '../../session/agent-launch/use-mobile-new-tab-agent-options'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { QuickSessionChoiceKey } from './use-home-quick-session'

export function HomeQuickSessionAgentPicker(props: {
  agentOptions: readonly MobileNewTabAgentOption[]
  surfaceChoice: NewTabAgentSurfaceChoice | null
  effectiveChoiceKey: QuickSessionChoiceKey
  onSelectChoice: (key: QuickSessionChoiceKey) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <View style={styles.block}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{t('home.quickSession.agentLabel', 'Agent')}</Text>
        {props.surfaceChoice ? (
          <View style={styles.surfaceSwitch}>
            {(['chat', 'terminal'] as const).map((surface) => {
              const selected = (props.surfaceChoice?.selected ?? 'chat') === surface
              return (
                <Pressable
                  key={surface}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => props.surfaceChoice?.onSelect(surface)}
                  style={[styles.surfaceBtn, selected && styles.surfaceBtnActive]}
                >
                  <Text style={[styles.surfaceText, selected && styles.pillTextActive]}>
                    {surface === 'chat'
                      ? t('home.quickSession.surfaceChat', 'Chat')
                      : t('home.quickSession.surfaceCli', 'CLI')}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        ) : null}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillsRow}
        keyboardShouldPersistTaps="handled"
      >
        {props.agentOptions.map((option) => {
          const key = `agent:${option.agent}` as const
          const selected = props.effectiveChoiceKey === key
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => props.onSelectChoice(key)}
              style={({ pressed }) => [
                styles.pill,
                selected && styles.pillActive,
                pressed && pressedStyle
              ]}
            >
              <MobileAgentIcon agentId={option.agent} size={14} />
              <Text style={[styles.pillText, selected && styles.pillTextActive]}>
                {option.label}
              </Text>
            </Pressable>
          )
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.effectiveChoiceKey === 'terminal' }}
          onPress={() => props.onSelectChoice('terminal')}
          style={({ pressed }) => [
            styles.pill,
            props.effectiveChoiceKey === 'terminal' && styles.pillActive,
            pressed && pressedStyle
          ]}
        >
          <Terminal
            size={13}
            color={props.effectiveChoiceKey === 'terminal' ? colors.onAccent : colors.textSecondary}
          />
          <Text
            style={[
              styles.pillText,
              props.effectiveChoiceKey === 'terminal' && styles.pillTextActive
            ]}
          >
            {t('home.quickSession.blankTerminal', 'Terminal')}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  block: { gap: spacing.xs },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...type.sectionHeader, color: colors.textSecondary },
  pillsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  pillActive: { backgroundColor: colors.accentBlue, borderColor: colors.accentBlue },
  pillText: { ...type.rowSubtitle, color: colors.textPrimary, fontWeight: '500' },
  pillTextActive: { color: colors.onAccent },
  surfaceSwitch: {
    flexDirection: 'row',
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    padding: 2,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  surfaceBtn: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radii.pill },
  surfaceBtnActive: { backgroundColor: colors.accentBlue },
  surfaceText: { ...type.meta, color: colors.textSecondary, fontWeight: '600' }
}))
