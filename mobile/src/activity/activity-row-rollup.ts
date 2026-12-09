import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { createActivityBotResolutionContext } from './activity-bot-resolution'
import { denoiseAssistantMessage } from './activity-row-presentation'
import {
  buildHostCommandRows,
  flattenActivityRows,
  type ActivityCommandInput,
  type ActivityCommandRow
} from './activity-row-builder'

export type ActivityHostFilter =
  | null
  | Readonly<{ kind: 'desktop'; hostId: string }>
  | Readonly<{ kind: 'relayed'; hostId: string; executionHostId: ExecutionHostId }>

export function matchesActivityHostFilter(
  row: ActivityCommandRow,
  filter: ActivityHostFilter
): boolean {
  if (!filter) {
    return true
  }
  if (filter.kind === 'desktop') {
    return row.hostId === filter.hostId && row.entry.executionHost === undefined
  }
  return row.hostId === filter.hostId && row.entry.executionHost?.id === filter.executionHostId
}

export function activityRowMatchesQuery(
  row: ActivityCommandRow,
  query: string,
  hostNameById: ReadonlyMap<string, string>
): boolean {
  const { entry, overlay, cachedLastMessage } = row
  const { agent } = entry
  const fields: (string | null | undefined)[] = [
    row.title,
    row.bot?.name,
    denoiseAssistantMessage(
      overlay?.lastAssistantMessage ?? agent.lastAssistantMessage,
      agent.prompt
    ),
    cachedLastMessage,
    overlay?.toolName ?? agent.toolName,
    overlay?.toolInput ?? agent.toolInput,
    overlay?.awaitsApproval?.tool,
    overlay?.awaitsApproval?.input,
    overlay?.awaitsBlockingQuestion?.text,
    overlay?.awaitsQuestion?.text,
    entry.repo,
    entry.branch,
    entry.workspaceName,
    entry.executionHost?.label,
    hostNameById.get(row.hostId),
    formatAgentTypeLabel(agent.agentType),
    agent.prompt
  ]
  return fields.some((field) => field?.toLowerCase().includes(query))
}

export type ActivityBadgeRollup = Readonly<{
  totalNeedsYou: number
  needsYouByHost: Readonly<Record<string, number>>
  needsYouByRelayedHost: Readonly<Record<string, number>>
}>

export function computeActivityBadgeRollup(input: ActivityCommandInput): ActivityBadgeRollup {
  let totalNeedsYou = 0
  const needsYouByHost: Record<string, number> = {}
  const needsYouByRelayedHost: Record<string, number> = {}
  const botContext = createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)
  for (const host of input.hosts) {
    const { roots, live } = buildHostCommandRows(input, host.id, botContext)
    if (!live) {
      continue
    }
    for (const row of flattenActivityRows(roots)) {
      if (row.naturalPartition !== 'needs-you') {
        continue
      }
      totalNeedsYou += 1
      needsYouByHost[host.id] = (needsYouByHost[host.id] ?? 0) + 1
      const execId = row.entry.executionHost?.id
      if (execId) {
        const key = `${host.id}:${execId}`
        needsYouByRelayedHost[key] = (needsYouByRelayedHost[key] ?? 0) + 1
      }
    }
  }
  return { totalNeedsYou, needsYouByHost, needsYouByRelayedHost }
}
