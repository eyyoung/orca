import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { WorktreeStatus } from '../../../src/shared/worktree/row-display/worktree-status-rollup'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { ActivityBotRole } from './activity-bot-resolution'
import type { ActivityInterventionReason } from './activity-row-presentation'

export type ActivityCardLeadingPresentation = Readonly<{
  kind: 'bot' | 'agent'
  slotSize: 32 | 24
  agentIconSize: 18 | 14
  agentIconId: string
  showLine3AgentIcon: boolean
  showLine3BotBadge: boolean
  showLine3BotName: boolean
}>

export function activityAgentIconId(agentType: RuntimeWorktreeAgentRow['agentType']): string {
  const trimmed = agentType?.trim()
  return trimmed && trimmed !== 'unknown' ? trimmed : '__blank__'
}

/** Resolves unified leading avatar geometry and line-3 icon deduplication across all card variants. */
export function resolveActivityCardLeadingPresentation(args: {
  hasBot: boolean
  botRole?: ActivityBotRole
  depth: number
  agentType: RuntimeWorktreeAgentRow['agentType']
}): ActivityCardLeadingPresentation {
  const isBotHome = args.hasBot && args.botRole === 'home' && args.depth === 0
  const isBotWorker = args.hasBot && !isBotHome
  const agentIconId = activityAgentIconId(args.agentType)
  const nested = args.depth > 0
  return {
    kind: isBotHome ? 'bot' : 'agent',
    slotSize: nested ? 24 : 32,
    agentIconSize: nested ? 14 : 18,
    agentIconId,
    showLine3AgentIcon: isBotHome && agentIconId !== '__blank__',
    showLine3BotBadge: isBotWorker,
    showLine3BotName: isBotHome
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

/** Corner badge for a leading Activity card avatar: urgent, failed/unconfirmed, usage-limit, or active; clean otherwise. */
export function activityCardAvatarBadgeFor(args: {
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
