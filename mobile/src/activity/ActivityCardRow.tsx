import { Bell, ChevronDown, ChevronRight, Eye, EyeOff, RotateCcw, X } from 'lucide-react-native'
import { memo } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import { AgentSpinner, type AgentSpinnerStatus } from '../agents/presentation/AgentSpinner'
import type { ActivityRowHandlers } from '../agents/use-agent-list-row-actions'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../bots/MobileBotAvatar'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { SwipeRowActions } from '../components/list/SwipeRowActions'
import type { HostProfile } from '../host-catalog/host-profile'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { triggerMediumImpact } from '../platform/haptics/haptics'
import { MobileForkMarkedName } from '../session/fork/MobileForkMarkedName'
import { mobileForkAccessibleName } from '../session/fork/mobile-fork-marked-name'
import { spacing } from '../theme/mobile-theme'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { formatTimeAgo, type AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import { activityCardRowStylesSheet } from './activity-card-row-styles'
import type { ActivityCommandRow } from './activity-command-model'
import {
  activityReasonLabel,
  buildActivityMetadataSegments,
  buildActivityPreviewLine,
  type ActivityInterventionReason
} from './activity-row-presentation'

const GLYPH_STATUS: Record<AgentDotState, AgentSpinnerStatus> = {
  working: 'working',
  monitoring: 'monitoring',
  blocked: 'blocked',
  waiting: 'waiting',
  permission: 'permission',
  failed: 'failed',
  done: 'done',
  interrupted: 'interrupted',
  unconfirmed: 'unconfirmed',
  idle: 'inactive',
  unverifiable: 'inactive'
}

const WORKER_INDENT = 18
const TOGGLE_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const

function accentBarColor(
  row: ActivityCommandRow,
  colors: ReturnType<typeof useMobileColors>
): string | null {
  if (row.stale || row.locallyCleared) {
    return null
  }
  if (row.reason === 'approval' || row.reason === 'question' || row.reason === 'usage-limit') {
    return colors.agentQuestion
  }
  if (row.dotState === 'failed' || row.dotState === 'unconfirmed') {
    return colors.statusRed
  }
  if (row.dotState === 'working' || row.dotState === 'monitoring') {
    return colors.agentWorking
  }
  return null
}

function reasonBadgeColors(
  reason: Exclude<ActivityInterventionReason, null>,
  colors: ReturnType<typeof useMobileColors>
): { backgroundColor: string; color: string } {
  switch (reason) {
    case 'failed':
      return { backgroundColor: colors.diffDeletedBg, color: colors.statusRed }
    case 'usage-limit':
      return { backgroundColor: colors.agentQuestionTint, color: colors.statusAmberText }
    case 'approval':
    case 'question':
      return { backgroundColor: colors.agentQuestionTint, color: colors.agentQuestionText }
  }
}

export type ActivityCardRowProps = Readonly<{
  row: ActivityCommandRow
  host: HostProfile | null
  showDesktop: boolean
  now: number
  isFirst: boolean
  isLast: boolean
  /** Undefined when the row has no nested workers to toggle. */
  workersOpen?: boolean
  onToggleWorkers?: (rowKey: string) => void
  onSwipeStateChange?: (swiping: boolean) => void
  handlers: ActivityRowHandlers
}>

/** High-density 3-line Activity Command Center card with accent bar, reason badge, and swipe actions. */
export const ActivityCardRow = memo(function ActivityCardRow(props: ActivityCardRowProps) {
  const { row, host, showDesktop, now, isFirst, isLast, workersOpen, handlers } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(activityCardRowStylesSheet)
  const desktopTitle = useHostDisplay(host).title
  const { agent } = row.entry
  const barColor = accentBarColor(row, colors)
  const shownReason = !row.stale && !row.locallyCleared ? row.reason : null
  const reasonLabel = shownReason ? activityReasonLabel(shownReason, t) : null
  const badgeStyle = shownReason ? reasonBadgeColors(shownReason, colors) : null
  const preview = buildActivityPreviewLine({
    agent,
    overlay: row.overlay,
    cachedLastMessage: row.cachedLastMessage,
    dotState: row.dotState,
    reason: shownReason,
    stopping: row.stopping,
    stale: row.stale,
    title: row.title,
    t
  })
  const metadata = buildActivityMetadataSegments({
    agentType: agent.agentType,
    desktopLabel: desktopTitle,
    executionHostLabel: row.entry.executionHost?.label,
    repo: row.entry.repo,
    workspaceName: row.entry.workspaceName,
    branch: row.entry.branch,
    showDesktop
  })
  const isNeedsYou = !row.stale && !row.locallyCleared && row.naturalPartition === 'needs-you'
  const time = row.timeAt > 0 ? formatTimeAgo(row.timeAt, now, t) : ''
  const workerCount = row.workers.length
  const workersLabel =
    workerCount === 1
      ? t('agents.list.workers_one', '{{count}} worker', { count: workerCount })
      : t('agents.list.workers_other', '{{count}} workers', { count: workerCount })

  const open = () => {
    if (row.offline) {
      Alert.alert(
        t('agents.list.offlineTitle', '{{desktop}} is offline', { desktop: desktopTitle }),
        t('agents.list.offlineMessage', 'Reconnect it to open this agent.')
      )
      return
    }
    handlers.onOpen(row)
  }

  const longPress = () => {
    triggerMediumImpact()
    handlers.onLongPress(row)
  }

  const leadingSwipe =
    row.offline || row.locallyCleared
      ? undefined
      : {
          label: row.unread ? t('agents.swipe.read', 'Read') : t('agents.swipe.unread', 'Unread'),
          accessibilityLabel: row.unread
            ? t('agents.actions.markRead', 'Mark as read')
            : t('agents.actions.markUnread', 'Mark as unread'),
          icon: row.unread ? Eye : EyeOff,
          background: colors.accentBlue,
          foreground: colors.onAccent,
          onPress: () => handlers.onSetRead([row], row.unread)
        }

  const trailingSwipe = row.locallyCleared
    ? {
        label: t('activity.actions.restore', 'Restore'),
        accessibilityLabel: t('activity.actions.restore', 'Restore'),
        icon: RotateCcw,
        background: colors.accentBlue,
        foreground: colors.onAccent,
        onPress: () => handlers.onRestore([row])
      }
    : row.clearable && !row.offline
      ? {
          label: t('agents.swipe.clear', 'Clear'),
          accessibilityLabel: t('agents.actions.clear', 'Clear from list'),
          icon: X,
          background: colors.textMuted,
          foreground: colors.onAccent,
          onPress: () => handlers.onClear([row])
        }
      : undefined

  const metaSpoken = [
    metadata.agentLabel,
    metadata.hostLabel,
    metadata.repoLabel,
    metadata.workspaceBranchLabel
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <View
      style={[
        styles.cardShell,
        isFirst && styles.cardFirst,
        isLast && styles.cardLast,
        !isFirst && styles.cardSeparated
      ]}
    >
      <SwipeRowActions
        leading={leadingSwipe}
        trailing={trailingSwipe}
        onSwipeStateChange={props.onSwipeStateChange}
      >
        {(guardPress) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[
              row.forked ? mobileForkAccessibleName(row.title, t) : row.title,
              reasonLabel,
              row.unread ? t('agents.list.unread', 'Unread') : null,
              preview || null,
              metaSpoken,
              time
            ]
              .filter(Boolean)
              .join(', ')}
            style={({ pressed }) => [
              styles.row,
              row.depth > 0 && { paddingLeft: spacing.md + row.depth * WORKER_INDENT },
              pressed && styles.rowPressed
            ]}
            onPress={guardPress(open)}
            onLongPress={longPress}
            delayLongPress={400}
          >
            {barColor ? <View style={[styles.accentBar, { backgroundColor: barColor }]} /> : null}
            <View style={[styles.body, (row.stale || row.locallyCleared) && styles.dimmed]}>
              {/* Line 1: 16px status spinner + optional reason pill + title + relative time + unread bell */}
              <View style={styles.line1}>
                <View style={styles.spinnerSlot}>
                  <AgentSpinner
                    status={GLYPH_STATUS[row.dotState]}
                    workingMode={agent.workingMode}
                  />
                </View>
                {reasonLabel && badgeStyle ? (
                  <View
                    style={[styles.reasonPill, { backgroundColor: badgeStyle.backgroundColor }]}
                  >
                    <Text
                      style={[styles.reasonPillText, { color: badgeStyle.color }]}
                      numberOfLines={1}
                    >
                      {reasonLabel}
                    </Text>
                  </View>
                ) : null}
                <Text
                  style={[styles.title, row.unread && !row.stale && styles.titleUnread]}
                  numberOfLines={1}
                >
                  {row.forked ? <MobileForkMarkedName name={row.title} /> : row.title}
                </Text>
                <View style={styles.line1Trailing}>
                  {time ? <Text style={styles.time}>{time}</Text> : null}
                  {row.unread && !row.stale && !row.locallyCleared ? (
                    <Bell size={12} color={colors.statusAmber} fill={colors.statusAmber} />
                  ) : null}
                </View>
              </View>

              {/* Line 2: Progress / summary (2 lines for needs-you, 1 line otherwise) */}
              {preview ? (
                <Text
                  style={[styles.preview, isNeedsYou && styles.previewAttention]}
                  numberOfLines={isNeedsYou ? 2 : 1}
                >
                  {preview}
                </Text>
              ) : null}

              {/* Line 3: Context metadata ([icon + Agent] · host · repo · worktree/branch · [workers ▾]) */}
              <View style={styles.line3}>
                <View style={styles.metaLead}>
                  {row.entry.bot ? (
                    <MobileBotAvatar avatar={mobileBotAvatarSource(row.entry.bot)} size={13} />
                  ) : agent.agentType ? (
                    <MobileAgentIcon agentId={agent.agentType} size={13} />
                  ) : null}
                  <Text style={styles.metaAgent} numberOfLines={1}>
                    {metadata.agentLabel}
                  </Text>
                </View>
                {metadata.hostLabel ? (
                  <Text style={styles.metaHost} numberOfLines={1}>
                    {`· ${metadata.hostLabel}`}
                  </Text>
                ) : null}
                {metadata.repoLabel ? (
                  <Text style={styles.metaRepo} numberOfLines={1}>
                    {`· ${metadata.repoLabel}`}
                  </Text>
                ) : null}
                {metadata.workspaceBranchLabel ? (
                  <Text style={styles.metaBranch} numberOfLines={1}>
                    {`· ${metadata.workspaceBranchLabel}`}
                  </Text>
                ) : null}
                <View style={styles.line3Trailing}>
                  {row.locallyCleared ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('activity.actions.restore', 'Restore')}
                      hitSlop={TOGGLE_HIT_SLOP}
                      style={({ pressed }) => [styles.restorePill, pressed && styles.rowPressed]}
                      onPress={(event) => {
                        event.stopPropagation()
                        guardPress(() => handlers.onRestore([row]))()
                      }}
                    >
                      <RotateCcw size={11} color={colors.accentBlue} />
                      <Text style={styles.restoreText}>
                        {t('activity.actions.restore', 'Restore')}
                      </Text>
                    </Pressable>
                  ) : workersOpen !== undefined && props.onToggleWorkers ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: workersOpen }}
                      hitSlop={TOGGLE_HIT_SLOP}
                      style={styles.workersButton}
                      onPress={(event) => {
                        event.stopPropagation()
                        guardPress(() => props.onToggleWorkers?.(row.key))()
                      }}
                    >
                      <Text style={styles.workersLabel}>{workersLabel}</Text>
                      {workersOpen ? (
                        <ChevronDown size={12} color={colors.textSecondary} />
                      ) : (
                        <ChevronRight size={12} color={colors.textSecondary} />
                      )}
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          </Pressable>
        )}
      </SwipeRowActions>
    </View>
  )
}, areStructurallyEqual)
