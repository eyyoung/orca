// State & persistence hook for HomeQuickSessionSheet: host selection, project catalog, agent options, and submit.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TuiAgent } from '../../../../src/shared/agent-launch/catalog/tui-agent'
import { useMobileNewTabAgentOptions } from '../../session/agent-launch/use-mobile-new-tab-agent-options'
import { useOpenMobileSession } from '../../session/use-open-mobile-session'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import { homeGlobalSessionKey, type HomeSessionTarget } from '../sessions/home-global-session-types'
import type { HomeGlobalSessionsHandle } from '../sessions/use-home-global-sessions'
import {
  buildQuickSessionProjects,
  readQuickSessionProjects,
  submitHomeQuickSession,
  type QuickSessionProjectOption
} from './home-quick-session-submit'

const LAST_HOST_TARGET_KEY = 'orca:quickSession:lastHostTargetKey'

export type QuickSessionChoiceKey = `agent:${TuiAgent}` | 'terminal'

export function useHomeQuickSession(args: {
  visible: boolean
  globalSessions: HomeGlobalSessionsHandle
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  onClose: () => void
  onOpenNewWorktree: (preferredHostId: string | null) => void
}) {
  const { visible, globalSessions, worktreeInfo, onClose, onOpenNewWorktree } = args
  const openMobileSession = useOpenMobileSession()

  const onlineTargets = useMemo(
    () => globalSessions.targets.filter((target) => target.connected && target.client !== null),
    [globalSessions.targets]
  )

  const [pickedTargetKey, setPickedTargetKey] = useState<string | null>(null)
  const [projectsByTarget, setProjectsByTarget] = useState<
    ReadonlyMap<string, readonly QuickSessionProjectOption[]>
  >(() => new Map())
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [pickedProjectId, setPickedProjectId] = useState<string | null>(null)
  const [projectQuery, setProjectQuery] = useState('')
  const [createWorktree, setCreateWorktree] = useState(false)
  const [choiceKey, setChoiceKey] = useState<QuickSessionChoiceKey | null>(null)
  const [prompt, setPrompt] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) {
      return
    }
    let cancelled = false
    void AsyncStorage.getItem(LAST_HOST_TARGET_KEY)
      .then((saved) => {
        if (!cancelled && saved) {
          setPickedTargetKey((current) => current ?? saved)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [visible])

  const selectedTarget: HomeSessionTarget | null = useMemo(() => {
    if (onlineTargets.length === 0) {
      return null
    }
    if (pickedTargetKey) {
      const found = onlineTargets.find((target) => target.targetKey === pickedTargetKey)
      if (found) {
        return found
      }
    }
    return onlineTargets[0] ?? null
  }, [onlineTargets, pickedTargetKey])

  const selectTarget = useCallback((targetKey: string) => {
    setPickedTargetKey(targetKey)
    setPickedProjectId(null)
    setErrorMessage(null)
    void AsyncStorage.setItem(LAST_HOST_TARGET_KEY, targetKey).catch(() => undefined)
  }, [])

  const targetWorktrees = useMemo(() => {
    if (!selectedTarget) {
      return []
    }
    return selectedTarget.isRelayed
      ? (globalSessions.relayedWorktreesByTargetKey.get(selectedTarget.targetKey) ?? [])
      : (worktreeInfo[selectedTarget.hostId]?.rows ?? [])
  }, [selectedTarget, globalSessions.relayedWorktreesByTargetKey, worktreeInfo])

  const seededProjects = useMemo(
    () => buildQuickSessionProjects({ repos: [], folders: [], worktrees: targetWorktrees }),
    [targetWorktrees]
  )

  useEffect(() => {
    if (!visible || !selectedTarget?.client) {
      return
    }
    let cancelled = false
    setProjectsLoading(true)
    void readQuickSessionProjects(selectedTarget.client, targetWorktrees)
      .then((loaded) => {
        if (cancelled) {
          return
        }
        setProjectsByTarget((prev) => {
          const next = new Map(prev)
          next.set(selectedTarget.targetKey, loaded)
          return next
        })
      })
      .finally(() => {
        if (!cancelled) {
          setProjectsLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [visible, selectedTarget, targetWorktrees])

  const projects = useMemo(() => {
    if (!selectedTarget) {
      return []
    }
    return projectsByTarget.get(selectedTarget.targetKey) ?? seededProjects
  }, [selectedTarget, projectsByTarget, seededProjects])

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase()
    if (!q) {
      return projects
    }
    return projects.filter(
      (project) =>
        project.name.toLowerCase().includes(q) ||
        (project.branch?.toLowerCase().includes(q) ?? false)
    )
  }, [projects, projectQuery])

  const selectedProject = useMemo(() => {
    if (projects.length === 0) {
      return null
    }
    if (pickedProjectId) {
      const found = projects.find((project) => project.id === pickedProjectId)
      if (found) {
        return found
      }
    }
    return projects[0] ?? null
  }, [projects, pickedProjectId])

  const targetCapabilities = useMemo(() => {
    if (!selectedTarget) {
      return null
    }
    return selectedTarget.isRelayed
      ? (globalSessions.childCapsByTargetKey.get(selectedTarget.targetKey)?.capabilities ?? null)
      : (globalSessions.pairedCapsByHostId.get(selectedTarget.hostId)?.capabilities ?? null)
  }, [selectedTarget, globalSessions.childCapsByTargetKey, globalSessions.pairedCapsByHostId])

  const agentOptionsState = useMobileNewTabAgentOptions({
    client: selectedTarget?.client ?? null,
    connState: selectedTarget?.connected ? 'connected' : 'disconnected',
    hostId: selectedTarget?.hostId ?? '',
    hostCapabilities: targetCapabilities,
    worktreeId: selectedProject?.worktreeId ?? '',
    open: visible && selectedProject !== null,
    prefetch: false
  })

  const effectiveChoiceKey = useMemo<QuickSessionChoiceKey>(() => {
    if (choiceKey === 'terminal') {
      return 'terminal'
    }
    if (choiceKey && choiceKey.startsWith('agent:')) {
      const agentId = choiceKey.slice('agent:'.length)
      const matched = agentOptionsState.options.find((opt) => opt.agent === agentId)
      if (matched) {
        return `agent:${matched.agent}`
      }
    }
    const first = agentOptionsState.options[0]
    return first ? `agent:${first.agent}` : 'terminal'
  }, [choiceKey, agentOptionsState.options])

  const handleToggleCreateWorktree = useCallback(
    (next: boolean) => {
      setCreateWorktree(next)
      if (next) {
        onClose()
        setCreateWorktree(false)
        onOpenNewWorktree(selectedTarget?.hostId ?? null)
      }
    },
    [onClose, onOpenNewWorktree, selectedTarget]
  )

  const handleSubmit = useCallback(async () => {
    if (submitting || !selectedTarget?.client || !selectedProject) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    const selectedAgentOption =
      effectiveChoiceKey === 'terminal'
        ? null
        : (agentOptionsState.options.find((opt) => `agent:${opt.agent}` === effectiveChoiceKey) ??
          null)

    const result = await submitHomeQuickSession({
      client: selectedTarget.client,
      hostId: selectedTarget.hostId,
      executionHostId: selectedTarget.executionHostId,
      isRelayed: selectedTarget.isRelayed,
      hostCapabilities: targetCapabilities,
      project: selectedProject,
      selection: selectedAgentOption
        ? {
            kind: 'agent',
            agent: selectedAgentOption.agent,
            surface: selectedAgentOption.cliOnly
              ? 'terminal'
              : agentOptionsState.surfaceChoice?.selected,
            nativeChatDefault: selectedAgentOption.nativeChatDefault
          }
        : { kind: 'terminal' },
      prompt
    })
    setSubmitting(false)
    if (result.kind === 'error') {
      setErrorMessage(result.message)
      return
    }
    if (result.paneKey) {
      globalSessions.noteLocalSessionSent(
        homeGlobalSessionKey(selectedTarget.targetKey, result.paneKey)
      )
    }
    setPrompt('')
    onClose()
    openMobileSession({
      hostId: result.hostId,
      worktreeId: result.worktreeId,
      name: result.worktreeName,
      standalone: true,
      ...(result.paneKey ? { paneKey: result.paneKey } : {}),
      ...(result.isRelayed ? { executionHost: result.executionHostId } : {})
    })
  }, [
    submitting,
    selectedTarget,
    selectedProject,
    effectiveChoiceKey,
    agentOptionsState.options,
    agentOptionsState.surfaceChoice?.selected,
    targetCapabilities,
    prompt,
    globalSessions,
    onClose,
    openMobileSession
  ])

  return {
    onlineTargets,
    selectedTarget,
    selectTarget,
    projects,
    filteredProjects,
    projectsLoading,
    selectedProject,
    setPickedProjectId,
    projectQuery,
    setProjectQuery,
    createWorktree,
    handleToggleCreateWorktree,
    agentOptions: agentOptionsState.options,
    agentLoadState: agentOptionsState.loadState,
    surfaceChoice: agentOptionsState.surfaceChoice,
    effectiveChoiceKey,
    setChoiceKey,
    prompt,
    setPrompt,
    submitting,
    errorMessage,
    handleSubmit
  }
}
