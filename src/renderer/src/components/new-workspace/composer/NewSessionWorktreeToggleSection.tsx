import React, { useId, useMemo, useState } from 'react'
import { LoaderCircle, PlugZap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useGlobalSessions } from '@/components/sessions/projection/use-global-sessions'
import { countConcurrentActiveSessionsInWorkspace } from '@/hooks/composer-state/submission/quick-session-concurrency'
import type { QuickSessionHostOfflineInfo } from '@/hooks/composer-state/submission/quick-session-host-readiness'
import {
  getQuickSessionTargetWorkspaceId,
  type QuickSessionTargetResolution
} from '@/hooks/composer-state/submission/quick-session-target-resolution'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { startWslHostAndReloadProjects } from '@/runtime/hosts/wsl/wsl-host-user-start'
import { unwrapRuntimeRpcResult } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'

export type QuickSessionCardModeProps = {
  target: QuickSessionTargetResolution
  useWorktree: boolean
  onUseWorktreeChange: (next: boolean) => void
}

async function connectQuickSessionRuntimeHost(
  hostOffline: Extract<QuickSessionHostOfflineInfo, { kind: 'wsl-stopped' | 'runtime-offline' }>,
  fallbackError: string
): Promise<void> {
  try {
    if (hostOffline.kind === 'wsl-stopped') {
      await startWslHostAndReloadProjects(hostOffline.environmentId)
      return
    }
    const response = await window.api.runtimeEnvironments.connect({
      selector: hostOffline.environmentId,
      timeoutMs: 15_000
    })
    unwrapRuntimeRpcResult<RuntimeStatus>(response)
    await useAppStore.getState().readRuntimeHostStatusSnapshots()
  } catch (error) {
    if (hostOffline.kind === 'runtime-offline') {
      await useAppStore.getState().readRuntimeHostStatusSnapshots()
    }
    toast.error(error instanceof Error ? error.message : fallbackError)
  }
}

function QuickSessionRuntimeHostBanner({
  hostOffline
}: {
  hostOffline: Extract<QuickSessionHostOfflineInfo, { kind: 'wsl-stopped' | 'runtime-offline' }>
}): React.JSX.Element {
  const t = useTranslate()
  const [connecting, setConnecting] = useState(false)
  const mountedRef = useMountedRef()
  const isBlocked = hostOffline.kind === 'runtime-offline' && hostOffline.health === 'blocked'
  const isAlreadyConnecting =
    hostOffline.kind === 'runtime-offline' &&
    (hostOffline.health === 'connecting' ||
      hostOffline.health === 'waking' ||
      hostOffline.health === 'provisioning')

  const handleConnect = async (): Promise<void> => {
    setConnecting(true)
    await connectQuickSessionRuntimeHost(
      hostOffline,
      t('auto.components.NewWorkspaceComposerCard.hostConnectionFailed', 'Connection failed')
    )
    if (mountedRef.current) {
      setConnecting(false)
    }
  }

  const title =
    hostOffline.kind === 'wsl-stopped'
      ? t('components.sessions.composer.wslDistroStoppedTitle', '{{distro}} is stopped', {
          distro: hostOffline.distro || 'WSL'
        })
      : isBlocked
        ? t('components.sessions.composer.runtimeHostBlockedTitle', 'Host needs attention')
        : t('components.sessions.composer.runtimeHostOfflineTitle', 'Host is offline')
  const detail =
    hostOffline.kind === 'wsl-stopped'
      ? t(
          'components.sessions.composer.wslDistroStoppedDetail',
          'Start this WSL distribution to launch a session.'
        )
      : isBlocked
        ? t(
            'components.sessions.composer.runtimeHostBlockedDetail',
            'Update or re-pair this host before starting a session.'
          )
        : t(
            'components.sessions.composer.runtimeHostOfflineDetail',
            'Connect this host before starting a session.'
          )
  const busy = connecting || isAlreadyConnecting

  return (
    <div
      role="status"
      aria-live="polite"
      data-quick-session-host-offline={hostOffline.kind}
      className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/35 px-3 py-2"
    >
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-foreground">{title}</div>
        <div className="mt-0.5 text-2xs text-muted-foreground">{detail}</div>
      </div>
      {!isBlocked ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => void handleConnect()}
          disabled={busy}
          className="shrink-0"
        >
          {busy ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <PlugZap className="size-3.5" aria-hidden="true" />
          )}
          {busy
            ? t('auto.components.NewWorkspaceComposerCard.f660aa1454', 'Connecting')
            : hostOffline.kind === 'wsl-stopped'
              ? t('components.native-chat.hostOutage.start', 'Start')
              : t('auto.components.NewWorkspaceComposerCard.connect', 'Connect')}
        </Button>
      ) : null}
    </div>
  )
}

function QuickSessionConcurrencyNotice({
  workspaceId,
  executionHostId,
  canEnableWorktree,
  onEnableWorktree
}: {
  workspaceId: string
  executionHostId: ExecutionHostId
  canEnableWorktree: boolean
  onEnableWorktree: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { activeSessions } = useGlobalSessions({
    showChildAgents: false,
    showBotSessions: false
  })
  const counts = useMemo(
    () => countConcurrentActiveSessionsInWorkspace(activeSessions, workspaceId, executionHostId),
    [activeSessions, workspaceId, executionHostId]
  )
  if (counts.activeCount < 1) {
    return null
  }
  const message =
    counts.workingCount > 0
      ? t(
          'components.sessions.composer.concurrentSessionsWorking',
          '{{count}} active sessions are already open in this directory ({{workingCount}} working).',
          {
            count: counts.activeCount,
            workingCount: counts.workingCount,
            defaultValue_one:
              '{{count}} active session is already open in this directory ({{workingCount}} working).'
          }
        )
      : t(
          'components.sessions.composer.concurrentSessions',
          '{{count}} active sessions are already open in this directory.',
          {
            count: counts.activeCount,
            defaultValue_one: '{{count}} active session is already open in this directory.'
          }
        )

  return (
    <div
      role="status"
      data-quick-session-concurrency-notice="true"
      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground"
    >
      <span className="min-w-0">{message}</span>
      {canEnableWorktree ? (
        <Button
          type="button"
          variant="link-quiet"
          size="inlineText"
          onClick={onEnableWorktree}
          className="shrink-0"
        >
          {t('components.sessions.composer.enableWorktree', 'Use worktree')}
        </Button>
      ) : null}
    </div>
  )
}

export function NewSessionWorktreeToggleSection({
  target,
  useWorktree,
  onUseWorktreeChange,
  disabled = false
}: QuickSessionCardModeProps & { disabled?: boolean }): React.JSX.Element {
  const t = useTranslate()
  const switchId = useId()
  const policy = target.worktreePolicy
  const switchDisabled = disabled || policy.mode !== 'optional'
  const targetWorkspaceId = getQuickSessionTargetWorkspaceId(target)
  const targetExecutionHostId = target.kind === 'no-project' ? null : target.executionHostId
  const pathTitle =
    target.kind === 'no-project' || !target.targetPath ? undefined : target.targetPath

  const subtitle = (() => {
    if (target.kind === 'no-project') {
      return t('components.sessions.composer.selectProjectHint', 'Choose a project to get started.')
    }
    if (policy.mode === 'forced-on') {
      return policy.reason === 'bare-repo'
        ? t(
            'components.sessions.composer.bareRepoReason',
            'Bare repositories have no main working directory and require a worktree.'
          )
        : t(
            'components.sessions.composer.ephemeralVmReason',
            'Ephemeral VMs always create a new isolated workspace.'
          )
    }
    if (policy.mode === 'disabled-off') {
      if (target.kind === 'project-group-create-folder') {
        return t(
          'components.sessions.composer.projectGroupCreatesFolder',
          'Creates a new folder workspace in {{name}}.',
          { name: target.projectGroup.name }
        )
      }
      return t('components.sessions.composer.startDirectlyIn', 'Start directly in {{target}}', {
        target: target.targetPath
      })
    }
    if (useWorktree) {
      return t(
        'components.sessions.composer.useWorktreeDescription',
        'Create an isolated worktree and branch for this session.'
      )
    }
    const directLabel =
      (target.kind === 'git-default-checkout' ? target.branchLabel : null) || target.targetPath
    return directLabel
      ? t('components.sessions.composer.startDirectlyIn', 'Start directly in {{target}}', {
          target: directLabel
        })
      : t(
          'components.sessions.composer.startDirectlyDefault',
          'Start directly in the main project checkout.'
        )
  })()

  const runtimeOffline =
    target.hostOffline !== null && target.hostOffline.kind !== 'ssh' ? target.hostOffline : null

  return (
    <div className="space-y-2">
      {runtimeOffline ? <QuickSessionRuntimeHostBanner hostOffline={runtimeOffline} /> : null}

      <div
        data-quick-session-worktree-toggle="true"
        className="flex items-start justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2.5"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <label
            htmlFor={switchId}
            className={cn(
              'block text-xs font-medium',
              switchDisabled
                ? 'cursor-not-allowed text-muted-foreground'
                : 'cursor-pointer text-foreground'
            )}
          >
            {t('components.sessions.composer.useWorktree', 'Use worktree')}
          </label>
          <p
            title={pathTitle}
            className={cn(
              'truncate text-2xs text-muted-foreground',
              policy.mode === 'disabled-off' &&
                policy.reason !== 'project-group-creates-folder' &&
                'font-mono'
            )}
          >
            {subtitle}
          </p>
        </div>
        <Switch
          id={switchId}
          size="compact"
          checked={useWorktree}
          disabled={switchDisabled}
          onCheckedChange={onUseWorktreeChange}
          className="mt-0.5 shrink-0"
        />
      </div>

      {!useWorktree && targetWorkspaceId && targetExecutionHostId ? (
        <QuickSessionConcurrencyNotice
          workspaceId={targetWorkspaceId}
          executionHostId={targetExecutionHostId}
          canEnableWorktree={policy.mode === 'optional'}
          onEnableWorktree={() => onUseWorktreeChange(true)}
        />
      ) : null}
    </div>
  )
}

/** Collapsible worktree fields drawer for session mode when `Use worktree` is toggled on. */
export function QuickSessionWorktreeFieldsDrawer({
  expanded,
  children
}: {
  expanded: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-quick-session-worktree-fields={expanded ? 'open' : 'closed'}
      className={cn(
        'grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
        expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
      )}
      aria-hidden={!expanded}
      inert={!expanded}
    >
      <div className="min-h-0">
        <div className="space-y-4 pt-1">{children}</div>
      </div>
    </div>
  )
}
