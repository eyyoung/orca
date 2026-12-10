import { ChevronDown, ChevronRight, Folder, Plus } from 'lucide-react-native'
import { memo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MobileRepoIcon } from '../../components/icons/MobileRepoIcon'
import { readMobileRepoIcon } from '../../host-screen/host-screen-reply-schema'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { resolveRepoBadgeColor } from '../../../../src/shared/repository/appearance/repo-badge-color'
import type { AggregatedProjectGroup, SessionsHostStatus } from './sessions-grouping-types'

function statusColor(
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

export const ProjectGroupCardHeader = memo(function ProjectGroupCardHeader(props: {
  group: AggregatedProjectGroup
  collapsed: boolean
  hasRows: boolean
  onToggleCollapse: (mergeKey: string) => void
  onQuickAdd: (group: AggregatedProjectGroup) => void
}) {
  const { group, collapsed, hasRows, onToggleCollapse, onQuickAdd } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const repoIcon = readMobileRepoIcon(group.repoIcon)
  const repoColor = resolveRepoBadgeColor(group.badgeColor)
  const uniqueHosts = new Map<
    string,
    { targetKey: string; label: string; status: SessionsHostStatus }
  >()
  for (const instance of group.instances) {
    if (!uniqueHosts.has(instance.targetKey)) {
      uniqueHosts.set(instance.targetKey, {
        targetKey: instance.targetKey,
        label: instance.hostLabel,
        status: instance.hostStatus
      })
    }
  }
  const hostEntries = [...uniqueHosts.values()]
  const worktreeCountLabel =
    group.worktrees.length === 0
      ? t('home.sessions.noWorkspaces', 'No workspaces')
      : group.worktrees.length === 1
        ? t('home.sessions.workspaceCount_one', '{{count}} workspace', { count: 1 })
        : t('home.sessions.workspaceCount_other', '{{count}} workspaces', {
            count: group.worktrees.length
          })

  const roundedBottom = collapsed || !hasRows

  return (
    <View style={[styles.cardHeader, roundedBottom && styles.cardHeaderBottomRounded]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={hasRows ? { expanded: !collapsed } : undefined}
        accessibilityLabel={`${group.title}, ${worktreeCountLabel}`}
        onPress={hasRows ? () => onToggleCollapse(group.mergeKey) : () => onQuickAdd(group)}
        style={({ pressed }) => [styles.mainArea, pressed && pressedStyle]}
      >
        <View style={styles.chevronSlot}>
          {hasRows ? (
            collapsed ? (
              <ChevronRight size={15} color={colors.textMuted} strokeWidth={2.2} />
            ) : (
              <ChevronDown size={15} color={colors.textMuted} strokeWidth={2.2} />
            )
          ) : (
            <View style={styles.emptyChevronDot} />
          )}
        </View>
        <View style={styles.iconSlot}>
          {group.kind === 'folder' && !repoIcon ? (
            <Folder size={17} color={repoColor} strokeWidth={2} />
          ) : (
            <MobileRepoIcon repoIcon={repoIcon} size={17} color={repoColor} />
          )}
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text style={styles.title} numberOfLines={1}>
              {group.title}
            </Text>
            {group.disambiguator ? (
              <Text style={styles.disambiguator} numberOfLines={1}>
                {group.disambiguator === 'Folder'
                  ? t('home.sessions.folderKind', 'Folder')
                  : group.disambiguator}
              </Text>
            ) : null}
            {collapsed && group.hasNeedsYou ? (
              <View style={[styles.alertDot, { backgroundColor: colors.agentQuestion }]} />
            ) : collapsed && group.hasActiveAgent ? (
              <View style={[styles.alertDot, { backgroundColor: colors.agentWorking }]} />
            ) : null}
          </View>
          <View style={styles.metaLine}>
            <Text style={styles.metaText} numberOfLines={1}>
              {worktreeCountLabel}
            </Text>
            {hostEntries.length > 0 ? <Text style={styles.metaDot}>·</Text> : null}
            {hostEntries.slice(0, 3).map((host) => (
              <View key={host.targetKey} style={styles.hostBadge}>
                <View
                  style={[styles.hostDot, { backgroundColor: statusColor(host.status, colors) }]}
                />
                <Text style={styles.hostBadgeText} numberOfLines={1}>
                  {host.label}
                </Text>
              </View>
            ))}
            {hostEntries.length > 3 ? (
              <Text style={styles.metaText}>+{hostEntries.length - 3}</Text>
            ) : null}
          </View>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('home.sessions.quickActionForProject', 'New session in {{project}}', {
          project: group.title
        })}
        onPress={() => onQuickAdd(group)}
        hitSlop={6}
        style={({ pressed }) => [styles.addBtn, pressed && pressedStyle]}
      >
        <Plus size={16} color={colors.textSecondary} strokeWidth={2.2} />
      </Pressable>
    </View>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.sheetGroup,
    borderTopLeftRadius: radii.surface,
    borderTopRightRadius: radii.surface,
    paddingRight: spacing.md,
    minHeight: 54
  },
  cardHeaderBottomRounded: {
    borderBottomLeftRadius: radii.surface,
    borderBottomRightRadius: radii.surface
  },
  mainArea: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingVertical: 10
  },
  chevronSlot: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyChevronDot: {
    width: 4,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.textMuted,
    opacity: 0.4
  },
  iconSlot: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center'
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  title: {
    ...type.rowTitle,
    fontWeight: '600',
    color: colors.textPrimary,
    flexShrink: 1
  },
  disambiguator: {
    ...type.meta,
    color: colors.textMuted,
    flexShrink: 1
  },
  alertDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5
  },
  metaText: {
    ...type.meta,
    color: colors.textMuted
  },
  metaDot: {
    ...type.meta,
    color: colors.textMuted
  },
  hostBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 110
  },
  hostDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill
  },
  hostBadgeText: {
    ...type.meta,
    color: colors.textSecondary
  },
  addBtn: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.translucentFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  }
}))
