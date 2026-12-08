import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { getAgentRowPrimaryText } from '../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { formatAgentToolPreviewLine } from '../../../src/shared/agent-status/presentation/agent-tool-preview'
import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import { agentVerdictStatusLine } from '../../../src/shared/agent-status/presentation/agent-verdict-status-line'
import { withoutNativeChatVisualDirectiveLines } from '../../../src/shared/native-chat/visuals/native-chat-visual-directive'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { WorktreeStatus } from '../../../src/shared/worktree/row-display/worktree-status-rollup'
import type { Translate } from '../i18n/mobile-i18n'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { ActivityBotRole } from './activity-bot-resolution'

export type ActivityInterventionReason = 'approval' | 'question' | 'failed' | 'usage-limit' | null

const TERSE_FOLLOW_UP_PATTERN =
  /^(yes|no|ok|yep|nope|sure|thanks|thank you|please|proceed|continue|go ahead|lgtm|done|looks good|ok proceed|hi|hey|hello|yo)\.?$/i

// Mirror desktop activity-thread-display.ts orchestration preview unwrapping.
const WORKER_DONE_SENT = /\bworker_done sent(?:\s+with outcome \w+)?/i
const ORCHESTRATION_SUMMARY_PREFIX = /^(?:\*{0,2})summary of what happened:\s*/i
const ORCHESTRATION_VERDICT_PREFIX = /^(?:\*{0,2})verdict:(?:\*{0,2})\s*/i

export function collapseWhitespace(text: string | null | undefined): string {
  return text?.replace(/\s+/g, ' ').trim() ?? ''
}

function isTerseFollowUp(text: string): boolean {
  const trimmed = text.trim()
  return trimmed.length === 0 || (trimmed.length <= 24 && TERSE_FOLLOW_UP_PATTERN.test(trimmed))
}

function unwrapOrchestrationReply(text: string): string {
  let next = text.trim()
  const workerDone = WORKER_DONE_SENT.exec(next)
  if (workerDone && workerDone.index < 96) {
    next = next.slice(workerDone.index + workerDone[0].length).replace(/^[.\s…*—–-]+/, '')
  }
  next = next.replace(ORCHESTRATION_SUMMARY_PREFIX, '').trim()
  next = next.replace(ORCHESTRATION_VERDICT_PREFIX, '').trim()
  return next
}

/** Denoises an assistant message for single/two-line previews, stripping directive and boilerplate prefixes. */
export function denoiseAssistantMessage(
  raw: string | null | undefined,
  prompt?: string | null
): string {
  if (!raw) {
    return ''
  }
  const stripped = collapseWhitespace(withoutNativeChatVisualDirectiveLines(raw))
  if (!stripped || isTerseFollowUp(stripped)) {
    return ''
  }
  const promptTrimmed = prompt ? collapseWhitespace(prompt) : ''
  if (promptTrimmed && stripped === promptTrimmed) {
    return ''
  }
  const unwrapped = unwrapOrchestrationReply(stripped)
  if (!unwrapped || /^[.\s…]+$/.test(unwrapped) || isTerseFollowUp(unwrapped)) {
    return ''
  }
  if (promptTrimmed && unwrapped === promptTrimmed) {
    return ''
  }
  return unwrapped
}

export function activityReasonLabel(
  reason: Exclude<ActivityInterventionReason, null>,
  t: Translate
): string {
  switch (reason) {
    case 'approval':
      return t('activity.reason.approval', 'Approval')
    case 'question':
      return t('activity.reason.question', 'Reply needed')
    case 'failed':
      return t('activity.reason.failed', 'Failed')
    case 'usage-limit':
      return t('activity.reason.usageLimit', 'Usage limit')
  }
}

export type ActivityPreviewArgs = Readonly<{
  agent: RuntimeWorktreeAgentRow
  overlay?: AgentSessionStatusSummary
  cachedLastMessage?: string
  dotState: AgentDotState
  reason: ActivityInterventionReason
  stopping: boolean
  stale: boolean
  title: string
  t: Translate
}>

/** Builds the card's line 2 progress/summary text with real-time approval, question, tool and denoised reply priority. */
export function buildActivityPreviewLine(args: ActivityPreviewArgs): string {
  const { agent, overlay, cachedLastMessage, dotState, reason, stopping, stale, title, t } = args
  if (stale) {
    const reply =
      denoiseAssistantMessage(agent.lastAssistantMessage, agent.prompt) || cachedLastMessage || ''
    if (reply) {
      return reply
    }
    const prompt = collapseWhitespace(getAgentRowPrimaryText({ prompt: agent.prompt }))
    return prompt === title ? '' : prompt
  }

  if (reason === 'approval') {
    const approval = overlay?.awaitsApproval
    const toolPreview = approval
      ? collapseWhitespace(
          formatAgentToolPreviewLine({ toolName: approval.tool, toolInput: approval.input }, false)
        )
      : collapseWhitespace(formatAgentToolPreviewLine(agent, false))
    if (toolPreview) {
      return t('activity.preview.requestApproval', 'Request {{tool}}', { tool: toolPreview })
    }
    return (
      denoiseAssistantMessage(
        overlay?.lastAssistantMessage ?? agent.lastAssistantMessage,
        agent.prompt
      ) || t('activity.preview.approvalPending', 'Waiting for tool permission')
    )
  }

  if (reason === 'question') {
    const questionText =
      collapseWhitespace(overlay?.awaitsBlockingQuestion?.text) ||
      collapseWhitespace(overlay?.awaitsQuestion?.text)
    if (questionText) {
      return questionText
    }
    const reply = denoiseAssistantMessage(
      overlay?.lastAssistantMessage ?? agent.lastAssistantMessage,
      agent.prompt
    )
    if (reply) {
      return reply
    }
    const tool = collapseWhitespace(formatAgentToolPreviewLine(agent, false))
    return tool || t('activity.preview.questionPending', 'Waiting for your reply')
  }

  if (reason === 'usage-limit') {
    const reply =
      denoiseAssistantMessage(overlay?.lastAssistantMessage, agent.prompt) ||
      denoiseAssistantMessage(agent.lastAssistantMessage, agent.prompt) ||
      cachedLastMessage
    return reply || t('activity.preview.usageLimitPaused', 'Paused at usage limit')
  }

  if (dotState === 'working' || dotState === 'monitoring') {
    if (stopping) {
      return t('worktree.agentRowDisplay.stopping', 'Stopping…')
    }
    const toolSource =
      overlay?.toolName !== undefined
        ? { toolName: overlay.toolName, toolInput: overlay.toolInput }
        : agent
    const tool = collapseWhitespace(formatAgentToolPreviewLine(toolSource, false))
    if (tool) {
      return tool
    }
    if (dotState === 'monitoring') {
      return t('worktree.agentRowDisplay.monitoring', 'Monitoring background tasks')
    }
    const liveReply = denoiseAssistantMessage(
      overlay?.lastAssistantMessage ?? agent.lastAssistantMessage,
      agent.prompt
    )
    if (liveReply) {
      return liveReply
    }
    const prompt = collapseWhitespace(getAgentRowPrimaryText({ prompt: agent.prompt }))
    return prompt === title ? '' : prompt
  }

  const reply =
    denoiseAssistantMessage(overlay?.lastAssistantMessage, agent.prompt) ||
    denoiseAssistantMessage(agent.lastAssistantMessage, agent.prompt) ||
    cachedLastMessage ||
    ''
  if (reply) {
    return reply
  }
  const verdictLine = agentVerdictStatusLine({
    state: agent.state,
    mainAgent: agent.mainAgent,
    interrupted: agent.interrupted,
    agentType: agent.agentType ?? undefined,
    lastAssistantMessage: agent.lastAssistantMessage ?? undefined,
    programStatus: agent.programStatus
  })
  if (verdictLine) {
    return verdictLine
  }
  const prompt = collapseWhitespace(getAgentRowPrimaryText({ prompt: agent.prompt }))
  return prompt === title ? '' : prompt
}

export type ActivityMetadataSegments = Readonly<{
  agentLabel: string
  hostLabel: string | null
  repoLabel: string | null
  workspaceBranchLabel: string | null
}>

/**
 * Formats line 3 context metadata with deduplication between repo, workspaceName and branch.
 * Relayed sub-hosts always surface their sub-host name; single direct hosts omit hostLabel.
 */
export function buildActivityMetadataSegments(args: {
  agentType: RuntimeWorktreeAgentRow['agentType']
  desktopLabel: string | null
  executionHostLabel?: string
  repo: string
  workspaceName: string
  branch: string
  showDesktop: boolean
  botName?: string | null
  botRole?: ActivityBotRole
}): ActivityMetadataSegments {
  const agentLabel = formatAgentTypeLabel(args.agentType)
  const hostLabel = args.executionHostLabel?.trim()
    ? args.executionHostLabel.trim()
    : args.showDesktop && args.desktopLabel?.trim()
      ? args.desktopLabel.trim()
      : null
  const botLower = args.botName?.trim().toLowerCase() ?? ''
  const rawRepo = args.repo.trim()
  const rawWs = args.workspaceName.trim()
  const rawBranch = args.branch.trim()
  // Bot home folders live in the hidden synthetic "Bots" project group, not a user repository.
  const isHiddenBotsGroup =
    args.botRole === 'home' && rawRepo.toLowerCase() === 'bots' && rawBranch.length === 0
  const repo =
    rawRepo && !isHiddenBotsGroup && (!botLower || rawRepo.toLowerCase() !== botLower)
      ? rawRepo
      : ''
  const ws = rawWs && (!botLower || rawWs.toLowerCase() !== botLower) ? rawWs : ''
  const branch = rawBranch && (!botLower || rawBranch.toLowerCase() !== botLower) ? rawBranch : ''
  const repoLower = repo.toLowerCase()

  let workspaceBranchLabel: string | null = null
  const wsSameAsRepo = ws.length > 0 && repo.length > 0 && ws.toLowerCase() === repoLower
  const branchSameAsRepo =
    branch.length > 0 && repo.length > 0 && branch.toLowerCase() === repoLower
  if (wsSameAsRepo) {
    workspaceBranchLabel = branch && !branchSameAsRepo ? branch : null
  } else if (ws && branch) {
    workspaceBranchLabel = ws.toLowerCase() === branch.toLowerCase() ? ws : `${ws} / ${branch}`
  } else {
    const candidate = ws || branch
    workspaceBranchLabel = candidate && candidate.toLowerCase() !== repoLower ? candidate : null
  }

  return {
    agentLabel,
    hostLabel,
    repoLabel: repo || null,
    workspaceBranchLabel
  }
}

export type ActivitySpinnerGlyphStatus = WorktreeStatus | 'blocked' | 'waiting'

export const ACTIVITY_GLYPH_STATUS: Record<AgentDotState, ActivitySpinnerGlyphStatus> = {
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

/** Corner badge for a Bot Home avatar: urgent, failed/unconfirmed, usage-limit, or active; clean otherwise. */
export function activityBotAvatarBadgeFor(args: {
  dotState: AgentDotState
  shownReason: ActivityInterventionReason
  stale: boolean
  locallyCleared: boolean
}): 'usage-limit' | ActivitySpinnerGlyphStatus | null {
  if (args.stale || args.locallyCleared) {
    return null
  }
  if (args.shownReason === 'usage-limit') {
    return 'usage-limit'
  }
  if (
    args.shownReason === 'approval' ||
    args.shownReason === 'question' ||
    args.shownReason === 'failed' ||
    args.dotState === 'blocked' ||
    args.dotState === 'waiting' ||
    args.dotState === 'permission' ||
    args.dotState === 'failed' ||
    args.dotState === 'unconfirmed' ||
    args.dotState === 'working' ||
    args.dotState === 'monitoring'
  ) {
    return ACTIVITY_GLYPH_STATUS[args.dotState]
  }
  return null
}
