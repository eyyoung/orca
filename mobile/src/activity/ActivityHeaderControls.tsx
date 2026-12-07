import { CheckCheck, ChevronDown, Ellipsis, Plus, Settings, Trash2 } from 'lucide-react-native'
import { useMemo, useRef, useState } from 'react'
import { Pressable, Text, View, type HostInstance } from 'react-native'
import {
  AGENT_LIST_GROUP_BY_CHOICES,
  type AgentListGroupBy,
  type AgentListView
} from '../agents/agent-list-model'
import { StatusDot } from '../components/feedback/StatusDot'
import { NavBarButton, NavBarButtonOnSheetContext } from '../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../components/nav-bar/PullDownMenu'
import type { ActionSheetAction } from '../components/sheets/ActionSheetModal'
import { PickerModal, type PickerOption } from '../components/sheets/PickerModal'
import type { HomeRelayedHostPick } from '../home/home-wsl-host-agents'
import type { HostProfile } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { ActivityCommandCounts, ActivityHostFilter } from './activity-command-model'

const ALL_HOSTS_VALUE = 'all'

function encodeHostFilter(filter: ActivityHostFilter): string {
  if (!filter) {
    return ALL_HOSTS_VALUE
  }
  return filter.kind === 'desktop'
    ? `desktop:${filter.hostId}`
    : `relayed:${filter.hostId}:${filter.executionHostId}`
}

function decodeHostFilter(
  value: string,
  hosts: readonly HostProfile[],
  relayedPicks: readonly HomeRelayedHostPick[]
): ActivityHostFilter {
  if (value === ALL_HOSTS_VALUE) {
    return null
  }
  if (value.startsWith('desktop:')) {
    const hostId = value.slice('desktop:'.length)
    return hosts.some((host) => host.id === hostId) ? { kind: 'desktop', hostId } : null
  }
  if (value.startsWith('relayed:')) {
    const rest = value.slice('relayed:'.length)
    const split = rest.indexOf(':')
    if (split > 0) {
      const hostId = rest.slice(0, split)
      const executionHostId = rest.slice(split + 1)
      const match = relayedPicks.find(
        (pick) => pick.desktopHostId === hostId && pick.host.hostId === executionHostId
      )
      if (match) {
        return { kind: 'relayed', hostId, executionHostId: match.host.hostId }
      }
    }
  }
  return null
}

export type ActivityHeaderControlsProps = Readonly<{
  hosts: readonly HostProfile[]
  hostStates: Readonly<Record<string, ConnectionState>>
  relayedPicks: readonly HomeRelayedHostPick[]
  hostFilter: ActivityHostFilter
  onHostFilterChange: (next: ActivityHostFilter) => void
  counts: ActivityCommandCounts
  onlineHostCount: number
  view: AgentListView
  onViewChange: (next: AgentListView) => void
  unreadCount: number
  clearableCount: number
  onMarkAllRead: () => void
  onClearFinished: () => void
  onNewSession?: () => void
  onOpenSettings: () => void
}>

/** Activity Command Center top bar: title + host selector + summary subtitle on left; + / ··· / ⚙ on right. */
export function ActivityHeaderControls(props: ActivityHeaderControlsProps) {
  const {
    hosts,
    hostStates,
    relayedPicks,
    hostFilter,
    onHostFilterChange,
    counts,
    onlineHostCount,
    view,
    onViewChange,
    unreadCount,
    clearableCount,
    onMarkAllRead,
    onClearFinished,
    onNewSession,
    onOpenSettings
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [hostPickerOpen, setHostPickerOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const moreRef = useRef<HostInstance>(null)

  const hostNameById = useMemo(() => new Map(hosts.map((host) => [host.id, host.name])), [hosts])

  const allHostsLabel = t('activity.hostPicker.allHosts', 'All hosts')
  const selectedLabel = useMemo(() => {
    if (!hostFilter) {
      return allHostsLabel
    }
    if (hostFilter.kind === 'desktop') {
      return hostNameById.get(hostFilter.hostId) ?? allHostsLabel
    }
    const pick = relayedPicks.find(
      (candidate) =>
        candidate.desktopHostId === hostFilter.hostId &&
        candidate.host.hostId === hostFilter.executionHostId
    )
    return pick?.host.label ?? allHostsLabel
  }, [allHostsLabel, hostFilter, hostNameById, relayedPicks])

  const selectedState: ConnectionState | null = !hostFilter
    ? null
    : hostFilter.kind === 'desktop'
      ? (hostStates[hostFilter.hostId] ?? 'disconnected')
      : hostStates[hostFilter.hostId] === 'connected'
        ? 'connected'
        : 'disconnected'

  const hostOptions = useMemo<PickerOption[]>(() => {
    const directSection =
      relayedPicks.length > 0 ? t('activity.hostPicker.directHosts', 'Direct hosts') : undefined
    const relayedSection = t('activity.hostPicker.relayedHosts', 'Relayed hosts')
    return [
      { value: ALL_HOSTS_VALUE, label: allHostsLabel },
      ...hosts.map((host) => ({
        value: `desktop:${host.id}`,
        label: host.name,
        subtitle:
          hostStates[host.id] === 'connected'
            ? t('activity.hostPicker.online', 'Online')
            : t('agents.sections.offline', 'Offline'),
        section: directSection
      })),
      ...relayedPicks.map((pick) => ({
        value: `relayed:${pick.desktopHostId}:${pick.host.hostId}`,
        label: pick.host.label,
        subtitle: t('activity.hostPicker.relayedVia', 'Via {{desktop}}', {
          desktop: hostNameById.get(pick.desktopHostId) ?? pick.desktopHostId
        }),
        section: relayedSection
      }))
    ]
  }, [allHostsLabel, hostNameById, hostStates, hosts, relayedPicks, t])

  const canPickHost = hosts.length + relayedPicks.length > 1

  const summaryParts: string[] = []
  if (counts.needsYou > 0) {
    summaryParts.push(
      t('activity.summary.needsYou', '{{count}} need you', { count: counts.needsYou })
    )
  }
  if (counts.working > 0) {
    summaryParts.push(t('activity.summary.working', '{{count}} running', { count: counts.working }))
  }
  if (hosts.length > 0) {
    summaryParts.push(
      t('activity.summary.onlineHosts', '{{count}} online', { count: onlineHostCount })
    )
  }
  const summaryLine = summaryParts.join(' · ')

  const groupByLabels: Record<AgentListGroupBy, string> = {
    status: t('agents.groupBy.status', 'Status'),
    desktop: t('activity.groupBy.host', 'Host'),
    project: t('agents.groupBy.project', 'Project'),
    workspace: t('agents.groupBy.workspace', 'Workspace'),
    agent: t('agents.groupBy.agent', 'Agent')
  }

  const menuGroups: ActionSheetAction[][] = [
    [
      {
        id: 'mark-all-read',
        label: t('agents.options.markAllRead', 'Mark all read'),
        icon: CheckCheck,
        disabled: unreadCount === 0,
        onPress: onMarkAllRead
      },
      {
        id: 'clear-finished',
        label: t('agents.options.clearFinished', 'Clear finished'),
        icon: Trash2,
        disabled: clearableCount === 0,
        onPress: onClearFinished
      }
    ],
    AGENT_LIST_GROUP_BY_CHOICES.map((choice) => ({
      id: `group:${choice}`,
      label: t('activity.menu.groupByItem', 'Group: {{label}}', { label: groupByLabels[choice] }),
      checked: view.groupBy === choice,
      onPress: () => onViewChange({ ...view, groupBy: choice })
    })),
    [
      {
        id: 'toggle-unread-only',
        label: t('agents.options.unreadOnly', 'Unread only'),
        checked: view.unreadOnly,
        onPress: () => onViewChange({ ...view, unreadOnly: !view.unreadOnly })
      },
      {
        id: 'toggle-show-workers',
        label: t('agents.options.showWorkers', 'Show worker agents'),
        checked: view.showWorkers,
        onPress: () => onViewChange({ ...view, showWorkers: !view.showWorkers })
      }
    ]
  ]

  return (
    <NavBarButtonOnSheetContext value>
      <View style={styles.header}>
        <View style={styles.left}>
          <View style={styles.titleRow}>
            <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
              {t('home.tabs.activity', 'Activity')}
            </Text>
            {canPickHost ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(
                  'home.tabs.chooseComputer',
                  '{{desktop}}, choose another computer',
                  {
                    desktop: selectedLabel
                  }
                )}
                onPress={() => setHostPickerOpen(true)}
                style={({ pressed }) => [styles.hostPill, pressed && pressedStyle]}
              >
                {selectedState ? <StatusDot state={selectedState} /> : null}
                <Text style={styles.hostPillText} numberOfLines={1}>
                  {selectedLabel}
                </Text>
                <ChevronDown size={13} color={colors.textSecondary} strokeWidth={2.2} />
              </Pressable>
            ) : null}
          </View>
          {summaryLine ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {summaryLine}
            </Text>
          ) : null}
        </View>
        <View style={styles.right}>
          {onNewSession ? (
            <NavBarButton
              icon={Plus}
              accessibilityLabel={t('home.bottomBar.newWorkspace', 'New workspace')}
              onPress={onNewSession}
            />
          ) : null}
          <NavBarButton
            ref={moreRef}
            icon={Ellipsis}
            accessibilityLabel={t('agents.options.more', 'More')}
            active={menuOpen}
            onPress={() => setMenuOpen(true)}
          />
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={onOpenSettings}
          />
        </View>
      </View>

      <PullDownMenu
        visible={menuOpen}
        anchorRef={moreRef}
        groups={menuGroups}
        onClose={() => setMenuOpen(false)}
      />
      {canPickHost ? (
        <PickerModal
          visible={hostPickerOpen}
          title={t('activity.hostPicker.title', 'Select host')}
          options={hostOptions}
          selected={encodeHostFilter(hostFilter)}
          onSelect={(value) => onHostFilterChange(decodeHostFilter(value, hosts, relayedPicks))}
          onClose={() => setHostPickerOpen(false)}
        />
      ) : null}
    </NavBarButtonOnSheetContext>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    backgroundColor: colors.groupedPage
  },
  left: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0
  },
  title: {
    ...type.pageTitle,
    color: colors.textPrimary,
    flexShrink: 0
  },
  hostPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.cardPillFill,
    maxWidth: 168,
    flexShrink: 1
  },
  hostPillText: {
    ...type.meta,
    fontWeight: '600',
    color: colors.textPrimary,
    flexShrink: 1
  },
  subtitle: {
    ...type.meta,
    color: colors.textSecondary
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0
  }
}))
