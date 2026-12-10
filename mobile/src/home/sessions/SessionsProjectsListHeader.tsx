import { Pressable, Text, View } from 'react-native'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { useSharedAgentRequests } from '../bots/MobileSharedAgentRequestRows'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import type { MobileHomeData } from '../use-mobile-home-data'
import { CollapsibleBotsSection } from './CollapsibleBotsSection'
import type { SessionsHostFilter } from './sessions-grouping-types'

export function SessionsProjectsListHeader(
  props: Readonly<{
    bots: MobileHomeData['bots']
    sharedRequests: ReturnType<typeof useSharedAgentRequests>
    hostFilter: SessionsHostFilter
    query: string
    botsCollapsed: boolean
    onToggleBotsCollapsed: () => void
    showPaused: boolean
    onToggleShowPaused: () => void
    onOpenBot: (row: HomeBotRow) => void
    onNewBot?: () => void
    onNewGroup?: () => void
    projectCount: number
    showToggleAll: boolean
    allCollapsed: boolean
    onToggleAllProjects: () => void
  }>
) {
  const {
    bots,
    sharedRequests,
    hostFilter,
    query,
    botsCollapsed,
    onToggleBotsCollapsed,
    showPaused,
    onToggleShowPaused,
    onOpenBot,
    onNewBot,
    onNewGroup,
    projectCount,
    showToggleAll,
    allCollapsed,
    onToggleAllProjects
  } = props
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)

  return (
    <View style={styles.listHeader}>
      <MobileHomeAppMoveBanner />
      <CollapsibleBotsSection
        bots={bots}
        sharedRequests={sharedRequests}
        hostFilter={hostFilter}
        query={query}
        collapsed={botsCollapsed}
        onToggleCollapsed={onToggleBotsCollapsed}
        showPaused={showPaused}
        onToggleShowPaused={onToggleShowPaused}
        onOpenBot={onOpenBot}
        onNewBot={onNewBot}
        onNewGroup={onNewGroup}
      />
      {projectCount > 0 ? (
        <View style={styles.projectsHeadingRow}>
          <Text style={styles.projectsHeading}>
            {t('home.sessions.projectsHeading', 'Projects ({{count}})', {
              count: projectCount
            })}
          </Text>
          {showToggleAll ? (
            <Pressable
              accessibilityRole="button"
              onPress={onToggleAllProjects}
              style={({ pressed }) => [pressed && pressedStyle]}
            >
              <Text style={styles.toggleAllText}>
                {allCollapsed
                  ? t('home.sessions.expandAll', 'Expand all')
                  : t('home.sessions.collapseAll', 'Collapse all')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  listHeader: {
    gap: spacing.xs
  },
  projectsHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs
  },
  projectsHeading: {
    ...type.sectionHeader,
    color: colors.textSecondary
  },
  toggleAllText: {
    ...type.meta,
    fontWeight: '600',
    color: colors.accentBlue
  }
}))
