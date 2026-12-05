// Grouped sections, idle fold, and collapsible Completed list rendered inside MobileHomeAgentsTab.
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { Fragment } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { AgentListSectionKind } from '../../agents/agent-list-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { HOME_ROW_TEXT_INSET, homeListStylesSheet } from '../home-list-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import type { GlobalSessionAgentGroup } from '../sessions/global-sessions-agent-groups'
import type { HomeGlobalSessionItem } from '../sessions/home-global-session-types'
import { MobileGlobalSessionRow } from '../sessions/MobileGlobalSessionRow'
import type { HomeGlobalSessionRowHandlers } from '../sessions/use-home-session-row-actions'

export function MobileHomeAgentsSections(props: {
  sections: readonly GlobalSessionAgentGroup[]
  completedSessions: readonly HomeGlobalSessionItem[]
  showCompletedHost: boolean
  idleOpen: boolean
  onToggleIdle: () => void
  completedOpen: boolean
  onToggleCompleted: () => void
  now: number
  sessionHandlers: HomeGlobalSessionRowHandlers
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const homeListStyles = useThemedStyles(homeListStylesSheet)

  const renderRowGroup = (
    items: readonly HomeGlobalSessionItem[],
    showHost: boolean,
    showProject = true
  ) =>
    items.map((item, index) => (
      <Fragment key={item.key}>
        {index > 0 ? <View style={homeListStyles.separator} /> : null}
        <MobileGlobalSessionRow
          item={item}
          now={props.now}
          showHost={showHost}
          showProject={showProject}
          handlers={props.sessionHandlers}
        />
      </Fragment>
    ))

  return (
    <>
      {props.sections.map((section, index) => (
        <View key={section.key}>
          <AgentsGroupHeading
            section={section}
            first={index === 0}
            onMarkDone={
              section.kind === 'done' && section.rows.length > 0
                ? () => props.sessionHandlers.onComplete(section.rows)
                : undefined
            }
          />
          <View style={homeListStyles.group}>
            {renderRowGroup(section.rows, section.nameDesktop, section.kind !== 'project')}
            {section.idleRows && section.idleRows.length > 0 ? (
              <>
                {section.rows.length > 0 ? <View style={homeListStyles.separator} /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: props.idleOpen }}
                  onPress={props.onToggleIdle}
                  style={({ pressed }) => [styles.foldRow, pressed && homeListStyles.rowPressed]}
                >
                  <Text style={styles.foldLabel}>
                    {t('agents.list.idleCount', '{{count}} idle', {
                      count: section.idleRows.length
                    })}
                  </Text>
                  {props.idleOpen ? (
                    <ChevronDown size={15} color={colors.textMuted} />
                  ) : (
                    <ChevronRight size={15} color={colors.textMuted} />
                  )}
                </Pressable>
                {props.idleOpen ? (
                  <>
                    <View style={homeListStyles.separator} />
                    {renderRowGroup(
                      section.idleRows,
                      section.nameDesktop,
                      section.kind !== 'project'
                    )}
                  </>
                ) : null}
              </>
            ) : null}
          </View>
        </View>
      ))}
      {props.completedSessions.length > 0 ? (
        <View style={styles.completedWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.completedOpen }}
            onPress={props.onToggleCompleted}
            style={({ pressed }) => [styles.completedToggle, pressed && pressedStyle]}
          >
            {props.completedOpen ? (
              <ChevronDown size={14} color={colors.textMuted} />
            ) : (
              <ChevronRight size={14} color={colors.textMuted} />
            )}
            <Text style={styles.completedTitle}>
              {t('home.sessions.completedHeading', 'Completed ({{count}})', {
                count: props.completedSessions.length
              })}
            </Text>
          </Pressable>
          {props.completedOpen ? (
            <View style={homeListStyles.group}>
              {renderRowGroup(props.completedSessions, props.showCompletedHost)}
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  )
}

function AgentsGroupHeading(props: {
  section: GlobalSessionAgentGroup
  first: boolean
  onMarkDone?: () => void
}) {
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const t = useMobileTranslation()
  const { section } = props
  if (section.kind === 'idle') {
    return <View style={homeListStyles.headinglessGroup} />
  }
  const titles: Partial<Record<AgentListSectionKind, string>> = {
    'needs-you': t('agents.sections.needsYou', 'Needs you'),
    failed: t('agents.sections.failed', 'Failed'),
    working: t('agents.sections.working', 'Working'),
    done: t('agents.sections.done', 'Done')
  }
  return (
    <MobileHomeSectionHeading
      title={titles[section.kind] ?? section.title ?? ''}
      count={section.rows.length}
      aside={props.onMarkDone ? t('home.sessions.swipeDone', 'Done') : undefined}
      onAsidePress={props.onMarkDone}
      first={props.first}
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  foldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingLeft: HOME_ROW_TEXT_INSET,
    paddingRight: spacing.lg
  },
  foldLabel: { fontSize: 14, color: colors.textSecondary },
  completedWrap: { marginTop: spacing.lg, gap: spacing.xs },
  completedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs
  },
  completedTitle: {
    ...type.sectionHeader,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  }
}))
