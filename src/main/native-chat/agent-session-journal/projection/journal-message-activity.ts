import { isRootAgentJournalItem } from '../../../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalItemBody,
  AgentJournalProducerLinkage,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { PULL_REQUEST_EVENT_PRESENTATION } from '../../../../shared/native-chat/transcript/notices/native-chat-pull-request-event'
import type { JournalRow } from '../durable-rows/journal-row-schema'

export function isPullRequestEventBody(body: AgentJournalItemBody): boolean {
  return body.kind === 'status' && body.presentation === PULL_REQUEST_EVENT_PRESENTATION
}

export function isPullRequestEventRow(row: JournalRow): boolean {
  return row.kind === 'item' && isPullRequestEventBody(row.body)
}

function usableTimestamp(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * Timestamp to advance `lastMessageAt` for an item write, or 0 for non-message, streaming, or child rows.
 * Advances on root user messages, settled main-agent turns (completed/interrupted), and non-streaming
 * finalized root assistant replies outside a running turn.
 */
export function journalItemMessageAt(args: {
  body: AgentJournalItemBody
  ts: number
  linkage?: AgentJournalProducerLinkage
  previous?: Pick<AgentJournalRenderItem, 'body'>
  isTextSnapshot?: boolean
  turnBody?: AgentJournalItemBody
}): number {
  const ts = usableTimestamp(args.ts)
  if (ts === 0 || isPullRequestEventBody(args.body)) {
    return 0
  }
  if (args.linkage && !isRootAgentJournalItem(args.linkage)) {
    return 0
  }
  const { body, previous } = args
  if (body.kind === 'message') {
    if (body.role === 'user') {
      return ts
    }
    if (body.role === 'assistant') {
      const inRunningTurn = args.turnBody?.kind === 'turn' && args.turnBody.state === 'running'
      if (args.isTextSnapshot || body.state === 'running' || inRunningTurn) {
        return 0
      }
      const completedAt = usableTimestamp(body.completedAt)
      if (completedAt > 0) {
        return completedAt
      }
      return previous ? 0 : ts
    }
    return 0
  }
  if (body.kind === 'turn' && (body.state === 'completed' || body.state === 'interrupted')) {
    const wasSettled =
      previous?.body.kind === 'turn' &&
      (previous.body.state === 'completed' || previous.body.state === 'interrupted')
    const completedAt = usableTimestamp(body.completedAt)
    // A revision adding only contextUsage to an already settled turn must not move lastMessageAt.
    if (wasSettled && completedAt === 0) {
      return 0
    }
    return completedAt || ts
  }
  return 0
}

export function journalDomainItemActivity(
  row: { fence: number; body: AgentJournalItemBody; ts: number },
  linkage?: AgentJournalProducerLinkage,
  previous?: Pick<AgentJournalRenderItem, 'body'>,
  isTextSnapshot?: boolean,
  turnBody?: AgentJournalItemBody
): { fence: number; observedAt: number; messageAt: number } {
  return {
    fence: row.fence,
    observedAt: isPullRequestEventBody(row.body) ? 0 : row.ts,
    messageAt: journalItemMessageAt({
      body: row.body,
      ts: row.ts,
      linkage,
      previous,
      isTextSnapshot,
      turnBody
    })
  }
}

export function journalReplacementItemActivity(
  fence: number,
  savedAt: number,
  item: AgentJournalRenderItem,
  previous?: Pick<AgentJournalRenderItem, 'body'>
): { fence: number; observedAt: number; messageAt: number } {
  return {
    fence,
    observedAt: savedAt,
    messageAt: journalItemMessageAt({
      body: item.body,
      ts: item.observedAt,
      linkage: item,
      previous
    })
  }
}
