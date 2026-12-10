import { useFocusEffect, useRouter } from 'expo-router'
import { CalendarClock, ChevronLeft, ListTodo, Settings } from 'lucide-react-native'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, RefreshControl, ScrollView, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useQueryClient } from '@tanstack/react-query'
import { ListGroup, ListRow, LIST_LEADING_INSET } from '../../components/list/ListGroup'
import { NavBar } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../../components/sheets/ConfirmModal'
import { PickerModal } from '../../components/sheets/PickerModal'
import { removeHostAndCloseClient } from '../../host-catalog/host-removal-lifecycle'
import {
  selectConnectableHostProfiles,
  sortHostsByLastConnected
} from '../../host-catalog/host-catalog-selection'
import type { HostCatalogEntry, HostProfile } from '../../host-catalog/host-profile'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { useConnectedHostPicker } from '../../host-catalog/selection/use-connected-host-picker'
import { getHostListActionSheetActions } from '../../host-list-action-sheet-actions'
import { useOpenMobileHostEdit } from '../../host-screen/identity/use-open-mobile-host-edit'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { handOffPastedPairingCode } from '../../pairing/pasted-pairing-code'
import { triggerError, triggerMediumImpact } from '../../platform/haptics/haptics'
import { useOpenMobileTasks } from '../../tasks/use-open-mobile-tasks'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  useDisconnectHostClient,
  useForceReconnect,
  useForgetHostClient,
  usePrimeHosts
} from '../../transport/connection/host-client-hooks'
import { mobileConnectionPathLabel } from '../../transport/connection/mobile-connection-path-label'
import { useAllHostClients } from '../../transport/connection/use-all-host-clients'
import {
  resolveHomeHostConnectionState,
  selectHomeAutoConnectHostIds
} from '../../transport/hosts/home-host-auto-connect'
import { hostEndpointLabel } from '../../transport/hosts/host-endpoint-label'
import { useHomeHostAttentionCounts } from '../home-host-attention-counts'
import { projectHomeHostConnections } from '../home-host-connection-projection'
import {
  readMobileHomeLastConnected,
  readMobileHomeReconnectAttempts,
  reconcileMobileHomeHostStates
} from '../mobile-home-connection-state'
import { MobileHomeAppMoveBanner } from '../MobileHomeAppMoveBanner'
import { MobileHomeAppUpdateCard } from '../MobileHomeAppUpdateCard'
import { MobileHomeEmptyState } from '../MobileHomeEmptyState'
import { MobileHomeHostList } from '../MobileHomeHostList'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { useHomeAgentRefresh } from '../use-home-agent-refresh'
import { useHomeWorktreeInfo } from '../use-home-wsl-agents'

/** Standalone Machines & Tools screen: paired computers, relayed sub-hosts, pairing, Tools, and updates. */
export function MobileMachinesScreen() {
  const router = useRouter()
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const insets = useSafeAreaInsets()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const queryClient = useQueryClient()
  const openMobileHostEdit = useOpenMobileHostEdit()
  const openMobileTasks = useOpenMobileTasks()
  const disconnectHostClient = useDisconnectHostClient()
  const forgetHostClient = useForgetHostClient()
  const forceReconnectHost = useForceReconnect()
  const attention = useHomeHostAttentionCounts()

  const [hostCatalog, setHostCatalog] = useState<HostCatalogEntry[]>([])
  const [hostCatalogLoaded, setHostCatalogLoaded] = useState(false)
  const [focused, setFocused] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [actionTarget, setActionTarget] = useState<HostProfile | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null)

  useFocusEffect(
    useCallback(() => {
      let stale = false
      setFocused(true)
      void loadHostCatalog()
        .catch(() => null)
        .then((catalog) => {
          if (stale) {
            return
          }
          setHostCatalogLoaded(true)
          if (catalog) {
            setHostCatalog(catalog)
          }
        })
      return () => {
        stale = true
        setFocused(false)
      }
    }, [])
  )

  const hosts = useMemo(() => selectConnectableHostProfiles(hostCatalog), [hostCatalog])
  const sortedHosts = useMemo(() => sortHostsByLastConnected(hosts), [hosts])
  const sortedHostCatalog = useMemo(() => sortHostsByLastConnected(hostCatalog), [hostCatalog])
  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts])
  const autoConnectHostIds = useMemo(() => selectHomeAutoConnectHostIds(hosts), [hosts])
  const allClients = useAllHostClients(hostIds, { autoConnectHostIds })
  const primeHosts = usePrimeHosts()
  useEffect(() => {
    if (hosts.length > 0) {
      primeHosts(hosts)
    }
  }, [hosts, primeHosts])

  const hostStates = useMemo(
    () => reconcileMobileHomeHostStates({}, allClients, hostCatalog),
    [allClients, hostCatalog]
  )
  const hostAttempts = useMemo(() => readMobileHomeReconnectAttempts({}, allClients), [allClients])
  const hostLastConnected = useMemo(() => readMobileHomeLastConnected({}, allClients), [allClients])
  const hostConnections = useMemo(() => projectHomeHostConnections(allClients), [allClients])
  const connectedHosts = useMemo(
    () => sortedHosts.filter((host) => hostStates[host.id] === 'connected'),
    [sortedHosts, hostStates]
  )
  const homeHosts = useMemo(() => {
    const clients = new Map(allClients.map((entry) => [entry.hostId, entry.client]))
    return hosts.map((host) => ({ hostId: host.id, client: clients.get(host.id) ?? null }))
  }, [hosts, allClients])
  const isLive = useCallback(
    (hostId: string, readAt: number): boolean => {
      const connectedAt = hostLastConnected[hostId]
      return connectedAt != null && readAt >= connectedAt
    },
    [hostLastConnected]
  )
  const { worktreeInfo, relayedPicks, relayedHostsByDesktop } = useHomeWorktreeInfo(
    homeHosts,
    isLive,
    focused
  )
  const { refreshAgents } = useHomeAgentRefresh(queryClient, allClients, relayedPicks)
  const taskHostPicker = useConnectedHostPicker(connectedHosts)

  const goBack = useCallback(
    () => (router.canGoBack() ? router.back() : router.replace('/')),
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const pairDesktop = useCallback(() => router.push('/pair-scan'), [router])
  const pastePairingCode = useCallback(
    (code: string) => {
      handOffPastedPairingCode(code)
      router.push('/pair-scan')
    },
    [router]
  )
  const openHost = useCallback(
    (host: HostCatalogEntry) => {
      if (host.credentialStatus === 'missing') {
        router.push('/pair-scan')
      } else if (host.credentialStatus === 'temporarily-unavailable') {
        void loadHostCatalog()
          .then(setHostCatalog)
          .catch(() =>
            Alert.alert(
              t('home.screen.pairingCheckFailed', 'Could not check pairing'),
              t('home.screen.tryAgain', 'Please try again.')
            )
          )
      } else {
        router.push(`/h/${host.id}`)
      }
    },
    [router, t]
  )
  const openHostActions = useCallback((host: HostCatalogEntry) => {
    triggerMediumImpact()
    if (host.profile) {
      setActionTarget(host.profile)
    } else {
      setConfirmRemove(host)
    }
  }, [])

  async function handleRemove(): Promise<void> {
    if (!confirmRemove) {
      return
    }
    const host = confirmRemove
    try {
      await removeHostAndCloseClient(host.id, forgetHostClient, queryClient)
      setConfirmRemove(null)
      setHostCatalog(await loadHostCatalog())
    } catch {
      setConfirmRemove(host)
      triggerError()
      Alert.alert(
        t('home.screen.removeComputerFailed', 'Couldn’t remove computer'),
        t('home.screen.tryAgain', 'Please try again.')
      )
    }
  }

  const refresh = useCallback(() => {
    setRefreshing(true)
    void refreshAgents().finally(() => setRefreshing(false))
  }, [refreshAgents])

  const actionTargetPath = actionTarget ? hostConnections[actionTarget.id]?.path : undefined
  const actionTargetConnected = actionTarget != null && hostStates[actionTarget.id] === 'connected'
  const hasConnectedHost = connectedHosts.length > 0

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <NavBar
        grouped
        title={t('home.machines.title', 'Machines & Tools')}
        leading={
          <NavBarButton
            icon={ChevronLeft}
            accessibilityLabel={t('common.back', 'Back')}
            onPress={goBack}
          />
        }
        trailing={
          <NavBarButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={openSettings}
          />
        }
      />
      {!hostCatalogLoaded ? null : hostCatalog.length === 0 ? (
        <MobileHomeEmptyState
          contentMaxWidth={contentMaxWidth}
          isWideLayout={isWideLayout}
          onScanCode={pairDesktop}
          onPasteCode={pastePairingCode}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[
            { paddingBottom: insets.bottom + spacing.xl },
            isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.textSecondary}
              colors={[colors.textSecondary]}
            />
          }
        >
          <View style={styles.content}>
            <MobileHomeAppMoveBanner />
            <MobileHomeHostList
              autoConnectHostIds={autoConnectHostIds}
              first
              hostAttempts={hostAttempts}
              hostLastConnected={hostLastConnected}
              hostConnections={hostConnections}
              hosts={sortedHostCatalog}
              hostStates={hostStates}
              needsYouByHost={attention.needsYouByHost}
              needsYouByRelayedHost={attention.needsYouByRelayedHost}
              relayedHostsByDesktop={relayedHostsByDesktop}
              worktreeInfo={worktreeInfo}
              onOpen={openHost}
              onOpenActions={openHostActions}
              onPairDesktop={pairDesktop}
            />
            <MobileHomeSectionHeading
              title={t('home.servers.toolsHeading', 'Tools')}
              first={false}
            />
            <ListGroup separatorInset={LIST_LEADING_INSET}>
              <ListRow
                title={t('home.tabs.automations', 'Automations')}
                subtitle={t('home.servers.automationsSubtitle', 'Scheduled runs across computers')}
                leading={<CalendarClock size={18} color={colors.textSecondary} />}
                navigates
                onPress={() => router.push('/automations')}
              />
              <ListRow
                title={t('home.sections.tasks', 'Tasks')}
                subtitle={
                  hasConnectedHost
                    ? t('home.servers.tasksSubtitle', 'Issues and workspace tasks')
                    : t('home.servers.connectToOpen', 'Connect a computer to open')
                }
                leading={<ListTodo size={18} color={colors.textSecondary} />}
                disabled={!hasConnectedHost}
                navigates={connectedHosts.length === 1}
                picker={connectedHosts.length > 1}
                onPress={() => taskHostPicker.pickHost((hostId) => openMobileTasks(hostId))}
              />
            </ListGroup>
            <MobileHomeAppUpdateCard />
          </View>
        </ScrollView>
      )}
      <PickerModal
        title={t('home.listFooter.openTasksOn', 'Open Tasks on')}
        {...taskHostPicker.pickerProps}
      />
      <ActionSheetModal
        visible={actionTarget != null}
        title={actionTarget?.name}
        message={
          actionTarget
            ? [
                [
                  actionTargetConnected && actionTargetPath
                    ? mobileConnectionPathLabel(actionTargetPath, t)
                    : null,
                  hostEndpointLabel(actionTarget.endpoint)
                ]
                  .filter(Boolean)
                  .join(' · '),
                actionTarget.relay
                  ? null
                  : t(
                      'home.screen.sameNetworkOnly',
                      'Connects on the same Wi-Fi or Tailscale. To connect from anywhere, sign in to Orca on your computer and pair again.'
                    )
              ]
                .filter(Boolean)
                .join('\n')
            : undefined
        }
        actions={getHostListActionSheetActions({
          host: actionTarget,
          state: actionTarget
            ? resolveHomeHostConnectionState(
                actionTarget.id,
                hostStates[actionTarget.id],
                autoConnectHostIds
              )
            : 'disconnected',
          hasEverConnected: actionTarget
            ? (hostLastConnected[actionTarget.id] ?? null) != null
            : false,
          onDismiss: () => setActionTarget(null),
          onReconnect: (hostId) => void forceReconnectHost?.(hostId),
          onDisconnect: disconnectHostClient,
          onDiagnostics: (hostId) =>
            router.push({ pathname: '/connection-log', params: { hostId } }),
          onEdit: openMobileHostEdit,
          onRemove: (host) => setConfirmRemove(host),
          t
        })}
        onClose={() => setActionTarget(null)}
      />
      <ConfirmModal
        visible={confirmRemove != null}
        title={t('home.screen.removeComputerTitle', 'Remove computer')}
        message={t(
          'home.screen.removeComputerMessage',
          'Remove “{{name}}”? You can pair it again later.',
          { name: confirmRemove?.name }
        )}
        confirmLabel={t('common.remove', 'Remove')}
        destructive
        onConfirm={() => void handleRemove()}
        onCancel={() => setConfirmRemove(null)}
      />
    </SafeAreaView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.groupedPage },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs }
}))
