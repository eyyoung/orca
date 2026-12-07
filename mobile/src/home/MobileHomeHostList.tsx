import { ChevronRight, CornerDownRight, Plus } from 'lucide-react-native'
import { Fragment, memo, useCallback } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  classifyHomeHostConnection,
  type HomeHostConnections
} from './home-host-connection-projection'
import { homeListStylesSheet } from './home-list-styles'
import { MobileHomeDesktopRow } from './MobileHomeDesktopRow'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

type MobileHomeHostListProps = {
  autoConnectHostIds: string[]
  first: boolean
  hostAttempts: Record<string, number>
  hostLastConnected: Record<string, number | null>
  hostConnections: HomeHostConnections
  hosts: HostCatalogEntry[]
  hostStates: Record<string, ConnectionState>
  /** Agents waiting on the user, per desktop. */
  needsYouByHost: Readonly<Record<string, number>>
  /** Agents waiting on the user, keyed by `${desktopHostId}:${executionHostId}`. */
  needsYouByRelayedHost?: Readonly<Record<string, number>>
  /** Relayed/WSL sub-hosts attached under each connected direct desktop. */
  relayedHostsByDesktop?: Readonly<Record<string, readonly MobileRelayHost[]>>
  worktreeInfo: Record<string, HostWorktreeInfo>
  onOpen: (host: HostCatalogEntry) => void
  onOpenActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
}

/** Computers section: each paired desktop, its relayed/WSL sub-hosts underneath, then "Pair a computer". */
export function MobileHomeHostList(props: MobileHomeHostListProps) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  return (
    <>
      <MobileHomeSectionHeading
        title={t('home.listHeader.computersHeading', 'Computers')}
        first={props.first}
      />
      <View style={homeListStyles.group}>
        {props.hosts.map((host) => {
          const relayedSubHosts = props.relayedHostsByDesktop?.[host.id] ?? []
          return (
            <Fragment key={host.id}>
              <MobileHomeHostRow
                item={host}
                autoConnectHostIds={props.autoConnectHostIds}
                hostAttempts={props.hostAttempts}
                hostLastConnected={props.hostLastConnected}
                hostConnections={props.hostConnections}
                hostStates={props.hostStates}
                needsYou={props.needsYouByHost[host.id] ?? 0}
                worktreeInfo={props.worktreeInfo}
                onOpen={props.onOpen}
                onOpenActions={props.onOpenActions}
              />
              {relayedSubHosts.map((subHost) => (
                <Fragment key={`${host.id}:${subHost.hostId}`}>
                  <View style={homeListStyles.separator} />
                  <RelayedSubHostRow
                    subHost={subHost}
                    needsYou={props.needsYouByRelayedHost?.[`${host.id}:${subHost.hostId}`] ?? 0}
                    onPress={() => props.onOpen(host)}
                  />
                </Fragment>
              ))}
              <View style={homeListStyles.separator} />
            </Fragment>
          )
        })}
        <ListRow
          title={t('home.computers.pairComputer', 'Pair a computer')}
          accent
          leading={<Plus size={18} color={colors.accentBlue} />}
          onPress={props.onPairDesktop}
        />
      </View>
    </>
  )
}

function RelayedSubHostRow(props: {
  subHost: MobileRelayHost
  needsYou: number
  onPress: () => void
}) {
  const { subHost, needsYou, onPress } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)

  const ready = subHost.health === 'available' && subHost.relay === 'ready'
  const dotColor = ready
    ? colors.statusGreen
    : subHost.health === 'connecting' || subHost.relay === 'update-needed'
      ? colors.statusAmber
      : subHost.health === 'error' || subHost.health === 'blocked'
        ? colors.statusRed
        : colors.textMuted

  const pathLabel = subHost.wsl
    ? t('home.servers.subHostWsl', 'WSL · {{distro}}', { distro: subHost.wsl.distro })
    : subHost.managedOverSsh
      ? t('home.servers.subHostSsh', 'SSH relay')
      : t('home.servers.subHostRelay', 'Relayed host')

  const statusLabel = ready
    ? t('activity.hostPicker.online', 'Online')
    : subHost.relay === 'update-needed'
      ? t('home.servers.subHostUpdateNeeded', 'Update needed')
      : subHost.health === 'connecting'
        ? t('home.servers.subHostConnecting', 'Connecting…')
        : t('agents.sections.offline', 'Offline')

  const subtitle = `${pathLabel} · ${statusLabel}`

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${subHost.label}, ${subtitle}`}
      onPress={onPress}
      style={({ pressed }) => [styles.subRow, pressed && homeListStyles.rowPressed]}
    >
      <CornerDownRight size={14} color={colors.textMuted} />
      <View style={[homeListStyles.statusDot, { backgroundColor: dotColor }]} />
      <View style={styles.subText}>
        <Text style={styles.subTitle} numberOfLines={1}>
          {subHost.label}
        </Text>
        <Text style={styles.subSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <View style={homeListStyles.trailing}>
        {needsYou > 0 ? (
          <View style={homeListStyles.countBadge}>
            <Text style={homeListStyles.countBadgeText}>{needsYou}</Text>
          </View>
        ) : null}
        <ChevronRight size={14} color={colors.textMuted} strokeWidth={2.2} />
      </View>
    </Pressable>
  )
}

type MobileHomeHostRowProps = Pick<
  MobileHomeHostListProps,
  | 'autoConnectHostIds'
  | 'hostAttempts'
  | 'hostLastConnected'
  | 'hostConnections'
  | 'hostStates'
  | 'worktreeInfo'
  | 'onOpen'
  | 'onOpenActions'
> & { item: HostCatalogEntry; needsYou: number }

const MobileHomeHostRow = memo(function MobileHomeHostRow(props: MobileHomeHostRowProps) {
  const { item, onOpen, onOpenActions } = props
  const t = useMobileTranslation()
  const { state, verdict } = classifyHomeHostConnection(item, props, t)
  const connection = props.hostConnections[item.id]
  const open = useCallback(() => onOpen(item), [item, onOpen])
  const openActions = useCallback(() => onOpenActions(item), [item, onOpenActions])

  return (
    <MobileHomeDesktopRow
      host={item}
      credentialStatus={item.credentialStatus}
      state={state}
      verdict={verdict}
      path={connection?.path ?? 'lan'}
      worktreeInfo={props.worktreeInfo[item.id]}
      needsYou={props.needsYou}
      onPress={open}
      onLongPress={openActions}
    />
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg + spacing.md,
    paddingVertical: 9
  },
  subText: {
    flex: 1,
    minWidth: 0,
    gap: 1
  },
  subTitle: {
    ...type.rowSubtitle,
    fontWeight: '500',
    color: colors.textPrimary
  },
  subSubtitle: {
    ...type.meta,
    color: colors.textMuted
  }
}))
