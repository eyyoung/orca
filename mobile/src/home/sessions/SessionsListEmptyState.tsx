import { Text, View } from 'react-native'
import { MobileNoMatchState } from '../../components/feedback/MobileStateView'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

export function SessionsListEmptyState(
  props: Readonly<{
    isSearching: boolean
    hasHostFilter: boolean
    hasVisibleBots: boolean
    onClearFilters: () => void
  }>
) {
  const { isSearching, hasHostFilter, hasVisibleBots, onClearFilters } = props
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)

  if (isSearching || hasHostFilter) {
    if (!hasVisibleBots || isSearching) {
      return (
        <View style={styles.emptyWrap}>
          <MobileNoMatchState
            onClear={onClearFilters}
            clearLabel={
              hasHostFilter && isSearching
                ? t('home.bots.clearSearchAndFilters', 'Clear search and filters')
                : undefined
            }
          />
        </View>
      )
    }
    return null
  }

  return (
    <View style={styles.emptyProjectsWrap}>
      <Text style={styles.emptyProjectsText}>
        {t(
          'home.sessions.noProjectsHint',
          'No projects yet. Open Machines & Tools to manage or pair computers.'
        )}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  emptyWrap: {
    paddingTop: spacing.lg
  },
  emptyProjectsWrap: {
    paddingVertical: spacing.lg,
    alignItems: 'center'
  },
  emptyProjectsText: {
    ...type.rowSubtitle,
    color: colors.textMuted,
    textAlign: 'center'
  }
}))
