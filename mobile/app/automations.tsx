import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useOpenMobileAutomations } from '../src/automations/use-open-mobile-automations'
import { reconcileMobileHomeHostStates } from '../src/home/mobile-home-connection-state'
import { MobileHomeAutomationsTab } from '../src/home/tabs/MobileHomeAutomationsTab'
import {
  selectConnectableHostProfiles,
  sortHostsByLastConnected
} from '../src/host-catalog/host-catalog-selection'
import type { HostCatalogEntry } from '../src/host-catalog/host-profile'
import { loadHostCatalog } from '../src/host-catalog/host-store'
import { spacing } from '../src/theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../src/theme/themed-styles'
import { usePrimeHosts } from '../src/transport/connection/host-client-hooks'
import { useAllHostClients } from '../src/transport/connection/use-all-host-clients'
import { selectHomeAutoConnectHostIds } from '../src/transport/hosts/home-host-auto-connect'

/** Standalone Automations screen reachable from the Servers tab's Tools section. */
export default function MobileAutomationsOverviewRoute() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const styles = useThemedStyles(stylesSheet)
  const openMobileAutomations = useOpenMobileAutomations()
  const [hostCatalog, setHostCatalog] = useState<HostCatalogEntry[]>([])
  const [focused, setFocused] = useState(true)

  useFocusEffect(
    useCallback(() => {
      let stale = false
      setFocused(true)
      void loadHostCatalog()
        .catch(() => null)
        .then((catalog) => {
          if (!stale && catalog) {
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
  const connectedHosts = useMemo(
    () => sortedHosts.filter((host) => hostStates[host.id] === 'connected'),
    [sortedHosts, hostStates]
  )

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <MobileHomeAutomationsTab
        active={focused}
        hosts={sortedHosts}
        connectedHosts={connectedHosts}
        hostStates={hostStates}
        bottomInset={insets.bottom + spacing.xl}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        onOpenAutomations={(hostId) => openMobileAutomations(hostId)}
        onCreateAutomation={(hostId) => openMobileAutomations(hostId, { create: true })}
      />
    </SafeAreaView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: { flex: 1, backgroundColor: colors.groupedPage }
}))
