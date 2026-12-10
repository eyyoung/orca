import { ChevronRight, Folder, GitBranch, Home } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { formatAgentTypeLabel } from '../../../../src/shared/agent-status/presentation/agent-type-label'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { agentDisplayLabel, formatTimeAgo } from '../../worktree/agent-lineage/agent-row-display'
import type {
  ProjectWorktreeDotState,
  ProjectWorktreeItem,
  SessionsHostStatus
} from './sessions-grouping-types'

function agentDotColor(
  dotState: ProjectWorktreeDotState,
  colors: ReturnType<typeof useMobileColors>
): string {
  switch (dotState) {
    case 'needs-you':
      return colors.agentQuestion
    case 'working':
      return colors.agentWorking
    case 'done':
      return colors.agentDone
    case 'idle':
      return colors.textMuted
  }
}

function hostDotColor(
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

export const ProjectWorktreeRow = memo(function ProjectWorktreeRow(props: {
  item: ProjectWorktreeItem
  showHostBadge: boolean
  isLast: boolean
  now: number
  onPress: (item: ProjectWorktreeItem) => void
}) {
  const { item, showHostBadge, isLast, now, onPress } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const iconColor = item.hostConnected ? colors.textSecondary : colors.textMuted
  const LeadingIcon = item.isFolder ? Folder : item.isMainWorktree ? Home : GitBranch
  const showBranch = !item.isFolder && item.branch !== '' && item.branch !== item.displayName

  let agentSummary = ''
  if (item.primaryAgent) {
    const typeLabel = formatAgentTypeLabel(item.primaryAgent.agentType)
    const detail = agentDisplayLabel(item.primaryAgent, now, t)
    agentSummary = typeLabel ? `${typeLabel} · ${detail}` : detail
  } else if (item.liveTerminalCount > 0) {
    agentSummary =
      item.liveTerminalCount === 1
        ? t('home.sessions.terminalCount_one', '{{count}} terminal', { count: 1 })
        : t('home.sessions.terminalCount_other', '{{count}} terminals', {
            count: item.liveTerminalCount
          })
  } else if (item.isFolder) {
    agentSummary = t('home.sessions.folderKind', 'Folder')
  }

  const subParts = [
    showBranch ? item.branch : null,
    item.pathTail ?? null,
    agentSummary || null
  ].filter(Boolean)
  const subText = subParts.join(' · ')
  const timeText = item.lastActivityAt > 0 ? formatTimeAgo(item.lastActivityAt, now, t) : ''

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.displayName}, ${item.hostLabel}${subText ? `, ${subText}` : ''}`}
      onPress={() => onPress(item)}
      style={({ pressed }) => [
        styles.row,
        isLast && styles.rowLast,
        !item.hostConnected && styles.rowOffline,
        pressed && styles.rowPressed
      ]}
    >
      <View style={styles.separator} />
      <View style={styles.leadingCol}>
        <LeadingIcon size={15} color={iconColor} strokeWidth={2} />
        {item.dotState !== 'idle' || item.isActive ? (
          <View
            style={[
              styles.agentDot,
              {
                backgroundColor: agentDotColor(item.dotState, colors),
                borderColor: colors.sheetGroup
              }
            ]}
          />
        ) : null}
      </View>
      <View style={styles.content}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, item.unread && styles.titleUnread]} numberOfLines={1}>
            {item.displayName}
          </Text>
          {item.isMainWorktree && !item.isFolder ? (
            <View style={styles.mainBadge}>
              <Text style={styles.mainBadgeText}>{t('home.sessions.mainBadge', 'Main')}</Text>
            </View>
          ) : null}
          {showHostBadge ? (
            <View style={styles.hostPill}>
              <View
                style={[styles.hostDot, { backgroundColor: hostDotColor(item.hostStatus, colors) }]}
              />
              <Text style={styles.hostPillText} numberOfLines={1}>
                {item.hostLabel}
              </Text>
            </View>
          ) : null}
        </View>
        {subText ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subText}
          </Text>
        ) : null}
      </View>
      <View style={styles.trailing}>
        {timeText ? <Text style={styles.time}>{timeText}</Text> : null}
        {item.unread ? <View style={styles.unreadDot} /> : null}
        <ChevronRight size={14} color={colors.textMuted} strokeWidth={2.2} />
      </View>
    </Pressable>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.sheetGroup,
    paddingLeft: spacing.lg + 20,
    paddingRight: spacing.md,
    paddingVertical: 10,
    minHeight: 50
  },
  rowLast: {
    borderBottomLeftRadius: radii.surface,
    borderBottomRightRadius: radii.surface
  },
  rowOffline: {
    opacity: 0.72
  },
  rowPressed: {
    backgroundColor: colors.translucentFill
  },
  separator: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: spacing.lg + 20,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator
  },
  leadingCol: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  agentDot: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 8,
    height: 8,
    borderRadius: radii.pill,
    borderWidth: 1.5
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  title: {
    ...type.rowTitle,
    fontSize: 14,
    fontWeight: '500',
    color: colors.textPrimary,
    flexShrink: 1
  },
  titleUnread: {
    fontWeight: '700'
  },
  mainBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.mark,
    backgroundColor: colors.translucentFill
  },
  mainBadgeText: {
    ...type.badge,
    fontSize: 10,
    color: colors.textSecondary
  },
  hostPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    maxWidth: 112
  },
  hostDot: {
    width: 5,
    height: 5,
    borderRadius: radii.pill
  },
  hostPillText: {
    ...type.meta,
    fontSize: 11,
    color: colors.textSecondary
  },
  subtitle: {
    ...type.rowSubtitle,
    fontSize: 12,
    color: colors.textMuted
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  time: {
    ...type.meta,
    color: colors.textMuted,
    fontVariant: ['tabular-nums']
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.accentBlue
  }
}))
