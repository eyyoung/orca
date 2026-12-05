// Pure field extraction for mobile Global Sessions: bot lineage traversal, status/timestamp derivation, titles, and previews.
import type { AgentSessionStatusSummary } from '../../../../src/shared/agent-session/agent-session-wire'
import type {
  AgentStatusEntry,
  AgentStatusState,
  AgentType
} from '../../../../src/shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../src/shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { AgentListStatus } from '../../../../src/shared/agent-status/presentation/agent-list-status'
import { getAgentRowPrimaryText } from '../../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { formatAgentTypeLabel } from '../../../../src/shared/agent-status/presentation/agent-type-label'
import { aiVaultTitleOfSession } from '../../../../src/shared/ai-vault/contracts/ai-vault-session-title'
import { withoutNativeChatVisualDirectiveLines } from '../../../../src/shared/native-chat/visuals/native-chat-visual-directive'
import type { GlobalSessionStatusTimestamps } from '../../../../src/shared/sessions/global-session-scoring'
import {
  normalizeWorkspaceSessionKeyToWorkspaceId,
  workspaceKeyOfRow
} from '../../../../src/shared/workspace/identity/workspace-scope'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { agentListPreview, agentListTitle } from '../../agents/agent-list-row-text'
import { agentStatusGroup, listedAgentVerdict } from '../../agents/agent-list-rows'
import type { MobileSessionTab } from '../../session/tabs/mobile-session-tabs'
import { agentDotState } from '../../worktree/agent-lineage/agent-row-display'
import type { HomeAgentBot } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeTargetLineageSnapshot } from './home-session-targets'

export function resolveAgentType(...candidates: (string | null | undefined)[]): AgentType {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate
    }
  }
  return 'unknown'
}

export function resolveBotForWorktree(
  worktreeId: string,
  worktreesById: ReadonlyMap<string, Worktree>,
  botByHomeWorktreeId: ReadonlyMap<string, HomeAgentBot>,
  lineage: HomeTargetLineageSnapshot | null | undefined
): { isBotSession: boolean; bot: HomeAgentBot | null } {
  const visited = new Set<string>()
  let cursor: string | null | undefined = worktreeId
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor)
    const directBot = botByHomeWorktreeId.get(cursor)
    if (directBot) {
      return { isBotSession: true, bot: directBot }
    }
    const row = worktreesById.get(cursor)
    if (
      row?.botHome === true ||
      row?.crossStoreParent?.parent.botOwned === true ||
      (typeof row?.bot === 'string' && row.bot.length > 0)
    ) {
      return {
        isBotSession: true,
        bot: row.bot ? { id: row.bot, name: row.displayName || row.bot, avatar: null } : null
      }
    }
    const rowWorkspaceKey = workspaceKeyOfRow(cursor)
    const folderParentKey: string | undefined =
      row?.workspaceLineage?.parentWorkspaceKey ??
      lineage?.workspaceLineage[rowWorkspaceKey]?.parentWorkspaceKey ??
      lineage?.workspaceLineage[cursor]?.parentWorkspaceKey
    const nextParent: string | null | undefined =
      row?.parentWorktreeId ??
      lineage?.lineage[cursor]?.parentWorktreeId ??
      (folderParentKey ? normalizeWorkspaceSessionKeyToWorkspaceId(folderParentKey) : null)
    cursor = nextParent
  }
  return { isBotSession: false, bot: null }
}

export function structuredSummaryToStatus(summary: AgentSessionStatusSummary): AgentListStatus {
  if (summary.status === 'attention') {
    return summary.attentionAsksOnlyQuestions === true ? 'waiting' : 'blocked'
  }
  if (summary.status === 'working') {
    return 'working'
  }
  if (summary.awaitsAnswer === true) {
    return 'waiting'
  }
  if (summary.status === 'idle') {
    if (summary.turnOutcome === 'failure') {
      return 'failed'
    }
    if (summary.turnOutcome === 'interruption' || summary.turnOutcome === 'cancellation') {
      return 'interrupted'
    }
    if (summary.turnOutcome === 'unconfirmed') {
      return 'unconfirmed'
    }
    return 'done'
  }
  return 'idle'
}

export function structuredSummaryToTimestamps(
  summary: AgentSessionStatusSummary
): GlobalSessionStatusTimestamps | null {
  if (summary.status === null) {
    return null
  }
  const state: AgentStatusState =
    summary.status === 'attention'
      ? summary.attentionAsksOnlyQuestions === true
        ? 'waiting'
        : 'blocked'
      : summary.status === 'working'
        ? 'working'
        : 'done'
  const stateStartedAt = summary.statusStartedAt ?? summary.lastMessageAt ?? 0
  return {
    state,
    stateStartedAt,
    ...(state === 'working' && summary.statusStartedAt !== undefined
      ? { turnStartedAt: summary.statusStartedAt }
      : {}),
    ...(state === 'done' && summary.lastMessageAt !== undefined
      ? { turnEndedAt: summary.lastMessageAt }
      : {})
  }
}

export function agentEntryToTimestamps(
  entry: AgentStatusEntry | null | undefined,
  row: RuntimeWorktreeAgentRow | undefined
): GlobalSessionStatusTimestamps | null {
  if (entry) {
    return {
      state: entry.state,
      stateStartedAt: entry.stateStartedAt,
      turnStartedAt: entry.turnStartedAt,
      turnEndedAt: entry.turnEndedAt,
      evidenceObservedAt: entry.evidenceObservedAt,
      sessionBoundary: entry.sessionBoundary,
      restoredUnconfirmed: entry.restoredUnconfirmed
    }
  }
  if (row) {
    return {
      state: row.state,
      stateStartedAt: row.stateStartedAt,
      restoredUnconfirmed: row.restoredUnconfirmed
    }
  }
  return null
}

export function resolveTerminalStatus(args: {
  entry: AgentStatusEntry | null | undefined
  row: RuntimeWorktreeAgentRow | undefined
  hasLivePty: boolean
  now: number
}): AgentListStatus {
  const { entry, row, hasLivePty, now } = args
  if (row) {
    const verdict = listedAgentVerdict(row)
    return verdict ? verdict.status : agentDotState(row, now)
  }
  if (!entry || (entry.state === 'done' && entry.sessionBoundary === true)) {
    return 'idle'
  }
  const mark = agentVerdictDisplayMark(entry)
  if (mark) {
    return mark
  }
  return agentDotState({ ...entry, hasLivePty: hasLivePty ? true : undefined }, now)
}

function cleanLine(text: string | null | undefined): string {
  return text ? withoutNativeChatVisualDirectiveLines(text).replace(/\s+/g, ' ').trim() : ''
}

export function resolveStructuredPreview(
  summary: AgentSessionStatusSummary | undefined,
  row: RuntimeWorktreeAgentRow | undefined,
  status: AgentListStatus,
  title: string
): string {
  if (summary?.awaitsBlockingQuestion?.text) {
    return cleanLine(summary.awaitsBlockingQuestion.text)
  }
  if (summary?.awaitsApproval?.tool) {
    const input = summary.awaitsApproval.input ? ` ${summary.awaitsApproval.input}` : ''
    return cleanLine(`${summary.awaitsApproval.tool}${input}`)
  }
  if (summary?.awaitsQuestion?.text) {
    return cleanLine(summary.awaitsQuestion.text)
  }
  if (row) {
    return agentListPreview(row, agentStatusGroup(status), title)
  }
  if (summary?.toolName && status === 'working') {
    return cleanLine(
      summary.toolInput ? `${summary.toolName} ${summary.toolInput}` : summary.toolName
    )
  }
  const assistant = cleanLine(summary?.lastAssistantMessage)
  if (assistant) {
    return assistant
  }
  const prompt = cleanLine(getAgentRowPrimaryText({ prompt: summary?.latestPrompt ?? '' }))
  return prompt && prompt !== title ? prompt : ''
}

export function resolveTerminalTitle(args: {
  tab: Extract<MobileSessionTab, { type: 'terminal' }>
  row: RuntimeWorktreeAgentRow | undefined
  workspaceTitle: string
}): string {
  const { tab, row, workspaceTitle } = args
  const custom = tab.customTitle?.trim()
  if (custom) {
    return custom
  }
  if (row) {
    const verdictTitle = listedAgentVerdict(row)?.title.trim()
    if (verdictTitle) {
      return verdictTitle
    }
    const rowTitle = agentListTitle(row).trim()
    if (rowTitle) {
      return rowTitle
    }
  }
  const entry = tab.agentStatus
  const orch = entry?.orchestration?.displayName?.trim() || entry?.orchestration?.taskTitle?.trim()
  if (orch) {
    return orch
  }
  const aiTitle = aiVaultTitleOfSession(
    tab.aiVaultTitle,
    entry?.agentType ?? tab.launchAgent,
    entry?.providerSession?.id
  )
  if (aiTitle?.kind === 'named' && aiTitle.title.trim()) {
    return aiTitle.title.trim()
  }
  const generated = tab.generatedTitle?.trim()
  if (generated) {
    return generated
  }
  const prompt = entry ? getAgentRowPrimaryText({ prompt: entry.prompt }) : ''
  if (prompt) {
    return prompt
  }
  return (
    tab.title.trim() || formatAgentTypeLabel(entry?.agentType ?? tab.launchAgent) || workspaceTitle
  )
}
