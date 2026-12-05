// Compact 3-line Global Sessions row with status glyph, swipe Done/Reopen + Read/Unread, and long-press actions.
import { Bell, Check, Eye, EyeOff, RotateCcw } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { AgentListStatus } from '../../../../src/shared/agent-status/presentation/agent-list-status'
import { AgentSpinner, type AgentSpinnerStatus } from '../../agents/presentation/AgentSpinner'
import { mobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../../bots/MobileBotAvatar'
import { MobileAgentIcon } from '../../components/icons/MobileAgentIcon'
import { SwipeRowActions } from '../../components/list/SwipeRowActions'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { triggerMediumImpact } from '../../platform/haptics/haptics'
import { MobileForkMarkedName } from '../../session/fork/MobileForkMarkedName'
import { mobileForkAccessibleName } from '../../session/fork/mobile-fork-marked-name'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  agentStateLabel,
  formatTimeAgo,
  type AgentDotState
} from '../../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { homeListStylesSheet } from '../home-list-styles'
import type { HomeGlobalSessionItem } from './home-global-session-types'
import { formatMobileSessionMeta } from './home-session-worktree-meta'
import type { HomeGlobalSessionRowHandlers } from './use-home-session-row-actions'

const GLYPH_STATUS: Record<AgentListStatus, AgentSpinnerStatus> = {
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

export type MobileGlobalSessionRowProps = Readonly<{
  item: HomeGlobalSessionItem
  now: number
  showHost: boolean
  showProject?: boolean
  handlers: HomeGlobalSessionRowHandlers
  onSwipeOpenChange?: (open: boolean) => void
}>

export const MobileGlobalSessionRow = memo(function MobileGlobalSessionRow(
  props: MobileGlobalSessionRowProps
) {
  const { item, now, showHost, showProject = true, handlers, onSwipeOpenChange } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)

  const live = !item.stale
  const unread = live && item.unread
  const needsAttention = live && !item.isCompleted && item.needsAttention
  const failed = live && !item.isCompleted && item.status === 'failed'
  const stateWord =
    !live || item.isCompleted
      ? ''
      : needsAttention
        ? item.status === 'permission'
          ? t('agents.sections.needsYou', 'Needs you')
          : agentStateLabel(item.status satisfies AgentDotState, t)
        : failed
          ? agentStateLabel('failed', t)
          : ''

  const age = item.sortAt > 0 ? formatTimeAgo(item.sortAt, now, t) : ''
  const timeLabel = item.offline
    ? age
      ? t('home.sessions.offlineAge', 'Offline · {{age}}', { age })
      : t('agents.sections.offline', 'Offline')
    : age
  const meta = formatMobileSessionMeta(item, { showProject, showHost })
  const metaText = meta.fullText
  const glyphStatus: AgentSpinnerStatus | null = item.stale
    ? null
    : item.isCompleted
      ? 'done'
      : GLYPH_STATUS[item.status]
  const dimmed = item.stale || item.isCompleted

  const longPress = () => {
    triggerMediumImpact()
    handlers.onLongPress(item)
  }

  return (
    <SwipeRowActions
      onOpenChange={onSwipeOpenChange}
      leading={
        !item.offline && !item.stale
          ? {
              label: unread ? t('agents.swipe.read', 'Read') : t('agents.swipe.unread', 'Unread'),
              accessibilityLabel: unread
                ? t('agents.actions.markRead', 'Mark as read')
                : t('agents.actions.markUnread', 'Mark as unread'),
              icon: unread ? Eye : EyeOff,
              background: colors.accentBlue,
              foreground: colors.onAccent,
              onPress: () => handlers.onSetRead([item], unread)
            }
          : undefined
      }
      trailing={
        item.isCompleted
          ? {
              label: t('home.sessions.swipeReopen', 'Reopen'),
              accessibilityLabel: t('home.sessions.reopenAction', 'Reopen session'),
              icon: RotateCcw,
              background: colors.accentBlue,
              foreground: colors.onAccent,
              onPress: () => handlers.onReopen([item])
            }
          : {
              label: t('home.sessions.swipeDone', 'Done'),
              accessibilityLabel: t('home.sessions.markDoneAction', 'Mark as done'),
              icon: Check,
              background: colors.mergeGreen,
              foreground: colors.onMergeGreen,
              onPress: () => handlers.onComplete([item])
            }
      }
    >
      {(guardPress) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            item.forked ? mobileForkAccessibleName(item.title, t) : item.title,
            unread ? t('agents.list.unread', 'Unread') : null,
            stateWord || null,
            item.preview || null,
            metaText || null,
            timeLabel || null
          ]
            .filter(Boolean)
            .join(', ')}
          accessibilityActions={[
            {
              name: 'longpress',
              label: t('agents.list.actions', 'Actions for {{title}}', { title: item.title })
            },
            item.isCompleted
              ? { name: 'reopen', label: t('home.sessions.reopenAction', 'Reopen session') }
              : { name: 'complete', label: t('home.sessions.markDoneAction', 'Mark as done') }
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'longpress') {
              longPress()
            } else if (event.nativeEvent.actionName === 'complete') {
              handlers.onComplete([item])
            } else if (event.nativeEvent.actionName === 'reopen') {
              handlers.onReopen([item])
            }
          }}
          style={({ pressed }) => [
            homeListStyles.row,
            styles.row,
            pressed && homeListStyles.rowPressed
          ]}
          onPress={guardPress(() => handlers.onOpen(item))}
          onLongPress={longPress}
          delayLongPress={400}
        >
          <View
            style={[homeListStyles.status, dimmed && styles.dimmed]}
            accessible={false}
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {glyphStatus ? <AgentSpinner status={glyphStatus} /> : <View style={styles.staleDot} />}
          </View>
          <View style={[styles.text, dimmed && styles.dimmed]}>
            <View style={styles.titleLine}>
              <Text style={[styles.title, unread && styles.titleUnread]} numberOfLines={1}>
                {item.forked ? <MobileForkMarkedName name={item.title} /> : item.title}
              </Text>
              {timeLabel ? <Text style={styles.time}>{timeLabel}</Text> : null}
            </View>
            {stateWord || item.preview ? (
              <Text style={styles.preview} numberOfLines={1}>
                {stateWord ? (
                  <Text style={failed ? styles.stateFailed : styles.stateNeedsYou}>
                    {stateWord}
                  </Text>
                ) : null}
                {stateWord && item.preview ? ' · ' : ''}
                {item.preview}
              </Text>
            ) : null}
            <View style={styles.footer}>
              {item.bot ? (
                <MobileBotAvatar avatar={mobileBotAvatarSource(item.bot)} size={13} />
              ) : item.agentType ? (
                <MobileAgentIcon agentId={item.agentType} size={13} />
              ) : null}
              {metaText ? (
                <Text style={styles.meta} numberOfLines={1}>
                  {meta.ownerLabel ? <Text style={styles.metaOwner}>{meta.ownerLabel}</Text> : null}
                  {meta.ownerLabel && meta.trailingText ? ' · ' : ''}
                  {meta.trailingText}
                </Text>
              ) : null}
              {unread ? (
                <View style={styles.unreadTrailing}>
                  <Bell size={11} color={colors.statusAmber} fill={colors.statusAmber} />
                  <View style={styles.unreadDot} />
                </View>
              ) : null}
            </View>
          </View>
        </Pressable>
      )}
    </SwipeRowActions>
  )
}, areStructurallyEqual)

const stylesSheet = themedStyleSheet((colors) => ({
  row: { backgroundColor: colors.sheetGroup },
  dimmed: { opacity: 0.5 },
  staleDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.textMuted,
    opacity: 0.55
  },
  text: { flex: 1, minWidth: 0, paddingTop: 9, paddingBottom: 10, paddingRight: 14, gap: 3 },
  titleLine: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  title: { ...type.rowTitle, flex: 1, minWidth: 0, fontWeight: '500', color: colors.textPrimary },
  titleUnread: { fontWeight: '600' },
  time: { ...type.meta, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  preview: { ...type.rowSubtitle, color: colors.textSecondary },
  stateNeedsYou: { color: colors.agentQuestionText, fontWeight: '600' },
  stateFailed: { color: colors.statusRed, fontWeight: '600' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  meta: { ...type.meta, flexShrink: 1, color: colors.textMuted },
  metaOwner: { fontWeight: '500', color: colors.textSecondary },
  unreadTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginLeft: 'auto'
  },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.agentQuestion
  }
}))
