import { Server, Settings } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { NavBarButton, NavBarButtonOnSheetContext } from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

export function SessionsTabHeader(
  props: Readonly<{
    machinesDotColor?: string
    onOpenMachines: () => void
    onOpenSettings: () => void
  }>
) {
  const { machinesDotColor, onOpenMachines, onOpenSettings } = props
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)

  return (
    <NavBarButtonOnSheetContext value>
      <View style={styles.header}>
        <Text style={styles.headerTitle} accessibilityRole="header" numberOfLines={1}>
          {t('home.tabs.sessions', 'Sessions')}
        </Text>
        <View style={styles.headerActions}>
          <NavBarButton
            icon={Server}
            accessibilityLabel={t('home.machines.title', 'Machines & Tools')}
            dotColor={machinesDotColor}
            onPress={onOpenMachines}
          />
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={onOpenSettings}
          />
        </View>
      </View>
    </NavBarButtonOnSheetContext>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    backgroundColor: colors.groupedPage
  },
  headerTitle: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.textPrimary
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md
  }
}))
