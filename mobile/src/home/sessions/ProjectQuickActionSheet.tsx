import { GitFork, Plus, SquareTerminal } from 'lucide-react-native'
import { useCallback, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { useBottomDrawerFollowUp } from '../../components/bottom-drawer/use-bottom-drawer-follow-up'
import { MobileAgentIcon } from '../../components/icons/MobileAgentIcon'
import { MobileRepoIcon } from '../../components/icons/MobileRepoIcon'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { readMobileRepoIcon } from '../../host-screen/host-screen-reply-schema'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { resolveRepoBadgeColor } from '../../../../src/shared/repository/appearance/repo-badge-color'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { resolveMainWorktreeForRepo } from './aggregated-project-grouping'
import { quickActionSheetStyles } from './project-quick-action-sheet-styles'
import { QuickActionTargetPickers } from './QuickActionTargetPickers'
import type {
  AggregatedProjectGroup,
  AggregatedProjectInstance,
  SessionsHostFilter
} from './sessions-grouping-types'
import {
  pickDefaultProjectInstance,
  QUICK_LAUNCH_TERMINAL_ID,
  type QuickLaunchChoice,
  type QuickLaunchOutcome
} from './sessions-quick-launch'
import { useSessionsQuickLaunch } from './use-sessions-quick-launch'

function rowsForInstance(
  instance: AggregatedProjectInstance,
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
): readonly Worktree[] {
  const info = worktreeInfo[instance.pairedHostId]
  if (!info) {
    return []
  }
  return instance.executionHostId === LOCAL_EXECUTION_HOST_ID
    ? (info.rows ?? [])
    : (info.relayedRows?.[instance.executionHostId] ?? [])
}

export function ProjectQuickActionSheet(
  props: Readonly<{
    project: AggregatedProjectGroup | null
    hostFilter: SessionsHostFilter
    lastHostByProject: Readonly<Record<string, string>>
    worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
    allClients: readonly { hostId: string; client: RpcClient }[]
    onClose: () => void
    onRememberHost: (mergeKey: string, targetKey: string) => void
    onNavigateSession: (
      instance: AggregatedProjectInstance,
      worktreeId: string,
      displayName: string,
      paneKey?: string,
      fallbackToast?: boolean
    ) => void
    onOpenNewWorktree: (instance: AggregatedProjectInstance) => void
  }>
) {
  const {
    project,
    hostFilter,
    lastHostByProject,
    worktreeInfo,
    allClients,
    onClose,
    onRememberHost,
    onNavigateSession,
    onOpenNewWorktree
  } = props
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(quickActionSheetStyles)

  const [pickedState, setPickedState] = useState<{
    mergeKey: string
    instanceKey: string
  } | null>(null)

  const handleClose = useCallback(() => {
    setPickedState(null)
    onClose()
  }, [onClose])

  const followUp = useBottomDrawerFollowUp(handleClose)

  const defaultInstance = useMemo(() => {
    if (!project) {
      return null
    }
    return pickDefaultProjectInstance(project.instances, {
      hostFilter,
      lastTargetKey: lastHostByProject[project.mergeKey]
    })
  }, [hostFilter, lastHostByProject, project])

  const selectedInstance = useMemo(() => {
    if (!project) {
      return null
    }
    if (pickedState?.mergeKey === project.mergeKey) {
      const matched = project.instances.find((inst) => inst.instanceKey === pickedState.instanceKey)
      if (matched) {
        return matched
      }
    }
    return defaultInstance
  }, [defaultInstance, pickedState, project])

  const hostTabs = useMemo(() => {
    if (!project) {
      return []
    }
    const seen = new Map<string, AggregatedProjectInstance>()
    for (const instance of project.instances) {
      if (!seen.has(instance.targetKey)) {
        seen.set(instance.targetKey, instance)
      }
    }
    return [...seen.values()]
  }, [project])

  const sameHostInstances = useMemo(() => {
    if (!project || !selectedInstance) {
      return []
    }
    return project.instances.filter((inst) => inst.targetKey === selectedInstance.targetKey)
  }, [project, selectedInstance])

  const mainWorktree = useMemo(() => {
    if (!selectedInstance) {
      return null
    }
    return resolveMainWorktreeForRepo(
      selectedInstance,
      rowsForInstance(selectedInstance, worktreeInfo)
    )
  }, [selectedInstance, worktreeInfo])

  const quickLaunch = useSessionsQuickLaunch({
    visible: project !== null,
    selectedInstance,
    mainWorktree,
    allClients
  })

  const handleLaunchChoice = async (choiceId: string, choice: QuickLaunchChoice) => {
    if (!project || !selectedInstance || mainWorktree?.kind !== 'available') {
      return
    }
    const outcome: QuickLaunchOutcome | null = await quickLaunch.launch(choiceId, choice)
    if (!outcome) {
      return
    }
    if (outcome.kind === 'navigate') {
      onRememberHost(project.mergeKey, selectedInstance.targetKey)
      followUp.closeThen(() =>
        onNavigateSession(
          selectedInstance,
          mainWorktree.worktreeId,
          mainWorktree.displayName,
          outcome.paneKey
        )
      )
    } else if (outcome.kind === 'fallback-open') {
      onRememberHost(project.mergeKey, selectedInstance.targetKey)
      followUp.closeThen(() =>
        onNavigateSession(
          selectedInstance,
          mainWorktree.worktreeId,
          mainWorktree.displayName,
          undefined,
          true
        )
      )
    } else if (outcome.kind === 'cancelled') {
      handleClose()
    }
  }

  const repoIcon = project ? readMobileRepoIcon(project.repoIcon) : null
  const repoColor = resolveRepoBadgeColor(project?.badgeColor)
  const isLaunching = quickLaunch.launchingId !== null
  const hostOnline = selectedInstance?.hostConnected === true
  const optionAAvailable = hostOnline && mainWorktree?.kind === 'available'
  const optionADisabledReason = !hostOnline
    ? t(
        'home.sessions.quickLaunch.hostOffline',
        'Host is offline. Open Machines & Tools to reconnect.'
      )
    : mainWorktree?.kind === 'unavailable'
      ? mainWorktree.reason === 'archived'
        ? t(
            'home.sessions.quickLaunch.mainArchived',
            'Main workspace is archived. Create a new worktree instead.'
          )
        : t(
            'home.sessions.quickLaunch.mainUnavailable',
            'Main workspace is unavailable. Create a new worktree instead.'
          )
      : null

  const optionBLabel =
    selectedInstance?.kind === 'folder'
      ? t('home.sessions.quickLaunch.newFolderWorkspace', 'New folder workspace')
      : t('home.sessions.quickLaunch.newWorktree', 'New worktree')

  return (
    <BottomDrawer
      visible={project !== null}
      {...followUp.drawerProps}
      dismissible={!isLaunching}
      dragContentToDismiss
    >
      {project && selectedInstance ? (
        <View style={styles.sheet}>
          <SheetHeader
            title={project.title}
            subtitle={hostTabs.length === 1 ? selectedInstance.hostLabel : undefined}
            titleLeading={<MobileRepoIcon repoIcon={repoIcon} size={18} color={repoColor} />}
          />

          <QuickActionTargetPickers
            hostTabs={hostTabs}
            sameHostInstances={sameHostInstances}
            selectedInstance={selectedInstance}
            disabled={isLaunching}
            onSelectInstance={(inst) =>
              setPickedState({
                mergeKey: project.mergeKey,
                instanceKey: inst.instanceKey
              })
            }
          />

          <View style={styles.cardGroup}>
            <View style={[styles.optionBox, !optionAAvailable && styles.optionDisabled]}>
              <View style={styles.optionHeader}>
                <View style={styles.optionIconSlot}>
                  <Plus size={17} color={colors.textPrimary} strokeWidth={2.2} />
                </View>
                <View style={styles.optionTextBlock}>
                  <Text style={styles.optionTitle}>
                    {mainWorktree?.kind === 'available' && mainWorktree.isFolder
                      ? t('home.sessions.quickLaunch.startInFolder', 'New session in folder')
                      : t('home.sessions.quickLaunch.startInMain', 'New session in main workspace')}
                  </Text>
                  <Text style={styles.optionSubtitle} numberOfLines={2}>
                    {optionADisabledReason ??
                      (mainWorktree?.kind === 'available'
                        ? mainWorktree.displayName
                        : selectedInstance.repoName)}
                  </Text>
                </View>
                {quickLaunch.loadState === 'loading' ? (
                  <ActivityIndicator size="small" color={colors.textSecondary} />
                ) : null}
              </View>

              {optionAAvailable ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.agentCapsulesRow}
                >
                  {quickLaunch.agentOptions.map((option) => {
                    const busy = quickLaunch.launchingId === option.agent
                    return (
                      <Pressable
                        key={option.agent}
                        accessibilityRole="button"
                        disabled={quickLaunch.launchingId !== null}
                        onPress={() =>
                          void handleLaunchChoice(option.agent, {
                            agent: option.agent,
                            nativeChatDefault: option.nativeChatDefault
                          })
                        }
                        style={({ pressed }) => [
                          styles.agentCapsule,
                          busy && styles.agentCapsuleBusy,
                          pressed && pressedStyle
                        ]}
                      >
                        {busy ? (
                          <ActivityIndicator size="small" color={colors.textPrimary} />
                        ) : (
                          <MobileAgentIcon agentId={option.agent} size={15} />
                        )}
                        <Text style={styles.agentCapsuleText}>{option.label}</Text>
                      </Pressable>
                    )
                  })}
                  <Pressable
                    accessibilityRole="button"
                    disabled={quickLaunch.launchingId !== null}
                    onPress={() =>
                      void handleLaunchChoice(QUICK_LAUNCH_TERMINAL_ID, QUICK_LAUNCH_TERMINAL_ID)
                    }
                    style={({ pressed }) => [
                      styles.agentCapsule,
                      quickLaunch.launchingId === QUICK_LAUNCH_TERMINAL_ID &&
                        styles.agentCapsuleBusy,
                      pressed && pressedStyle
                    ]}
                  >
                    {quickLaunch.launchingId === QUICK_LAUNCH_TERMINAL_ID ? (
                      <ActivityIndicator size="small" color={colors.textPrimary} />
                    ) : (
                      <SquareTerminal size={15} color={colors.textSecondary} />
                    )}
                    <Text style={styles.agentCapsuleText}>
                      {t('session.sheets.terminal', 'Terminal')}
                    </Text>
                  </Pressable>
                </ScrollView>
              ) : null}

              {quickLaunch.launchError ? (
                <Text style={styles.launchError}>{quickLaunch.launchError}</Text>
              ) : null}
            </View>

            <View style={styles.separator} />

            <Pressable
              accessibilityRole="button"
              disabled={!hostOnline || isLaunching}
              onPress={() => {
                onRememberHost(project.mergeKey, selectedInstance.targetKey)
                followUp.closeThen(() => onOpenNewWorktree(selectedInstance))
              }}
              style={({ pressed }) => [
                styles.optionRow,
                (!hostOnline || isLaunching) && styles.optionDisabled,
                pressed && hostOnline && !isLaunching && styles.optionPressed
              ]}
            >
              <View style={styles.optionIconSlot}>
                <GitFork size={17} color={colors.textPrimary} strokeWidth={2.1} />
              </View>
              <View style={styles.optionTextBlock}>
                <Text style={styles.optionTitle}>{optionBLabel}</Text>
                <Text style={styles.optionSubtitle}>
                  {t(
                    'home.sessions.quickLaunch.newWorktreeHint',
                    'Create an isolated branch workspace'
                  )}
                </Text>
              </View>
            </Pressable>
          </View>
        </View>
      ) : null}
    </BottomDrawer>
  )
}
