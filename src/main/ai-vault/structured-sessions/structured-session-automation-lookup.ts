// One-shot read-only host ownership lookup for Orca orchestration workers and bot background runs.
import { existsSync, readFileSync } from 'node:fs'
import type { AiVaultSessionAutomationKind } from '../../../shared/ai-vault/contracts/ai-vault-types'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isBotBackgroundRun, type BotBackgroundRuns } from '../../bots/bot-background-run-records'
import { lookAroundStoreFile } from '../../bots/bot-look-around-store'
import { columnExists, tableExists } from '../../opencode-usage/schema-helpers'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createChatOrcaSessionIdResolver } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { orchestrationDbFile } from '../../runtime/orchestration/db/orchestration-db-file'
import { readOpenCodeDatabase } from '../scanners/opencode/sqlite/session-scanner-opencode-sqlite-open'

export type StructuredSessionAutomationLookupOptions = {
  userDataPath?: string | null
  orchestrationDbPath?: string | null
  lookAroundStorePath?: string | null
}

/** Build a per-projection classifier without per-row database queries; missing/unreadable stores degrade to empty sets. */
export function createStructuredSessionAutomationLookup(
  options?: StructuredSessionAutomationLookupOptions
): (orcaSessionId: string) => Exclude<AiVaultSessionAutomationKind, 'subagent'> | null {
  const userDataPath =
    options?.userDataPath !== undefined
      ? options.userDataPath
      : hasAppEnvironment()
        ? getProfileUserDataPath()
        : null
  const orchestrationPath =
    options?.orchestrationDbPath !== undefined
      ? options.orchestrationDbPath
      : userDataPath
        ? orchestrationDbFile(userDataPath)
        : null
  const lookAroundPath =
    options?.lookAroundStorePath !== undefined
      ? options.lookAroundStorePath
      : userDataPath
        ? lookAroundStoreFile(userDataPath)
        : null

  const workerIds = readWorkerOrcaSessionIds(orchestrationPath)
  const botRuns = readBotBackgroundRunSessionIds(lookAroundPath)
  const backgroundRuns: BotBackgroundRuns = {
    botOfLook: (sessionId) => (botRuns.look.has(sessionId) ? 'bot' : null),
    botOfTidyUp: (sessionId) => (botRuns.tidyUp.has(sessionId) ? 'bot' : null)
  }
  const store = getStructuredAgentSessionHost()?.deps.store ?? null
  const resolveRootId =
    store &&
    (typeof store.latestClearedFrom === 'function' ||
      typeof store.listClearedFrom === 'function' ||
      typeof store.listConversations === 'function')
      ? createChatOrcaSessionIdResolver({
          listRecords: () => store.listConversations(),
          lineageRevision: store.lineageRevision,
          listClearedFrom: store.listClearedFrom,
          latestClearedFrom: store.latestClearedFrom
        })
      : (id: string) => id

  return (orcaSessionId) => {
    const rootId = resolveRootId(orcaSessionId)
    if (
      botRuns.look.has(orcaSessionId) ||
      botRuns.tidyUp.has(orcaSessionId) ||
      (rootId !== orcaSessionId && (botRuns.look.has(rootId) || botRuns.tidyUp.has(rootId)))
    ) {
      return 'bot_background'
    }
    const record = store?.getRecord(orcaSessionId) ?? null
    if (record && isBotBackgroundRun(backgroundRuns, record)) {
      return 'bot_background'
    }
    if (workerIds.has(orcaSessionId) || workerIds.has(rootId)) {
      return 'worker'
    }
    return null
  }
}

function readWorkerOrcaSessionIds(dbPath: string | null): Set<string> {
  const ids = new Set<string>()
  if (!dbPath || !existsSync(dbPath)) {
    return ids
  }
  try {
    return readOpenCodeDatabase({
      dbPath,
      read: (db) => {
        if (
          !tableExists(db, 'dispatch_contexts') ||
          !columnExists(db, 'dispatch_contexts', 'assignee_orca_session_id')
        ) {
          return ids
        }
        // Exclude self-assigned bookkeeping rows so coordinators are never tagged as workers.
        const creatorPredicate = columnExists(db, 'dispatch_contexts', 'creator_orca_session_id')
          ? 'AND (creator_orca_session_id IS NULL OR creator_orca_session_id != assignee_orca_session_id)'
          : ''
        const rows = db
          .prepare(
            `SELECT DISTINCT assignee_orca_session_id
             FROM dispatch_contexts
             WHERE assignee_orca_session_id IS NOT NULL
               AND assignee_orca_session_id != ''
               ${creatorPredicate}`
          )
          .all()
        for (const row of rows) {
          if (
            typeof row === 'object' &&
            row !== null &&
            'assignee_orca_session_id' in row &&
            typeof row.assignee_orca_session_id === 'string' &&
            row.assignee_orca_session_id.length > 0
          ) {
            ids.add(row.assignee_orca_session_id)
          }
        }
        return ids
      }
    })
  } catch {
    return ids
  }
}

function readBotBackgroundRunSessionIds(filePath: string | null): {
  look: Set<string>
  tidyUp: Set<string>
} {
  const look = new Set<string>()
  const tidyUp = new Set<string>()
  if (!filePath || !existsSync(filePath)) {
    return { look, tidyUp }
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    const bots = isRecord(parsed) && isRecord(parsed.bots) ? parsed.bots : null
    if (!bots) {
      return { look, tidyUp }
    }
    for (const botState of Object.values(bots)) {
      if (!isRecord(botState)) {
        continue
      }
      collectRunSessionIds(botState, look)
      if (isRecord(botState.tidyUp)) {
        collectRunSessionIds(botState.tidyUp, tidyUp)
      }
    }
  } catch {
    // Missing or unreadable look-around file leaves bot run lookup empty; prompt checks still cover legacy runs.
  }
  return { look, tidyUp }
}

function collectRunSessionIds(container: Record<string, unknown>, target: Set<string>): void {
  if (Array.isArray(container.pastSessionIds)) {
    for (const id of container.pastSessionIds) {
      if (typeof id === 'string' && id.length > 0) {
        target.add(id)
      }
    }
  }
  if (Array.isArray(container.runs)) {
    for (const run of container.runs) {
      if (isRecord(run) && typeof run.sessionId === 'string' && run.sessionId.length > 0) {
        target.add(run.sessionId)
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
