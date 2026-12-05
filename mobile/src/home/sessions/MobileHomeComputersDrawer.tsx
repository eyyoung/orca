// Top-bar Computers trigger button and BottomDrawer listing all paired computers + Pair a computer.
import { Monitor, Plus, X } from 'lucide-react-native'
import { Fragment, memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { ListRow } from '../../components/list/ListGroup'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import {
  classifyHomeHostConnection,
  type HomeHostConnections
} from '../home-host-connection-projection'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeDesktopRow } from '../MobileHomeDesktopRow'

export function HomeComputersDrawerButton(props: {
  onlineCount: number
  totalCount: number
  needsAttention: boolean
  onPress: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(
        'home.computers.drawerButton',
        'Computers, {{online}} of {{total}} online',
        {
          online: props.onlineCount,
          total: props.totalCount
        }
      )}
      onPress={props.onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.trigger, pressed && pressedStyle]}
    >
      <Monitor size={15} color={colors.textPrimary} />
      <Text style={styles.triggerCount}>{props.onlineCount}</Text>
      {props.needsAttention ? <View style={styles.attentionDot} /> : null}
    </Pressable>
  )
}

export const MobileHomeComputersDrawer = memo(function MobileHomeComputersDrawer(props: {
  visible: boolean
  onClose: () => void
  autoConnectHostIds: string[]
  hostAttempts: Record<string, number>
  hostLastConnected: Record<string, number | null>
  hostConnections: HomeHostConnections
  hosts: HostCatalogEntry[]
  hostStates: Record<string, ConnectionState>
  needsYouByHost: Readonly<Record<string, number>>
  worktreeInfo: Record<string, HostWorktreeInfo>
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const homeListStyles = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)

  const onlineCount = props.hosts.filter((host) => props.hostStates[host.id] === 'connected').length

  return (
    <BottomDrawer visible={props.visible} onClose={props.onClose} contentScrollable>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title}>{t('home.listHeader.computersHeading', 'Computers')}</Text>
            <Text style={styles.subtitle}>
              {t('home.computers.onlineSummary', '{{online}} of {{total}} online', {
                online: onlineCount,
                total: props.hosts.length
              })}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.close', 'Close')}
            onPress={props.onClose}
            hitSlop={10}
            style={({ pressed }) => [styles.closeBtn, pressed && pressedStyle]}
          >
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View style={homeListStyles.group}>
          {props.hosts.map((host) => {
            const { state, verdict } = classifyHomeHostConnection(host, props, t)
            const connection = props.hostConnections[host.id]
            return (
              <Fragment key={host.id}>
                <MobileHomeDesktopRow
                  host={host}
                  credentialStatus={host.credentialStatus}
                  state={state}
                  verdict={verdict}
                  path={connection?.path ?? 'lan'}
                  worktreeInfo={props.worktreeInfo[host.id]}
                  needsYou={props.needsYouByHost[host.id] ?? 0}
                  onPress={() => {
                    props.onClose()
                    props.onOpenHost(host)
                  }}
                  onLongPress={() => {
                    props.onClose()
                    props.onOpenHostActions(host)
                  }}
                />
                <View style={homeListStyles.separator} />
              </Fragment>
            )
          })}
          <ListRow
            title={t('home.computers.pairComputer', 'Pair a computer')}
            accent
            leading={<Plus size={18} color={colors.accentBlue} />}
            onPress={() => {
              props.onClose()
              props.onPairDesktop()
            }}
          />
        </View>
      </View>
    </BottomDrawer>
  )
})

const stylesSheet = themedStyleSheet((colors) => ({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    minHeight: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  triggerCount: {
    ...type.meta,
    color: colors.textPrimary,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  attentionDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.agentQuestion
  },
  sheet: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.md
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  headerText: { gap: 2 },
  title: { ...type.detailTitle, color: colors.textPrimary },
  subtitle: { ...type.meta, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised
  }
}))
