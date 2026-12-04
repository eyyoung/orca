import { existsSync } from 'node:fs'
import {
  isAiVaultAgent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { buildOrcaJournalSessionPath } from '../../../../shared/ai-vault/session-display/orca-journal-session-path'
import { classifyAiVaultOpeningPromptAutomation } from '../../../../shared/ai-vault/session-display/ai-vault-session-automation'
import { extractString } from '../../../../shared/text/trimmed-string'
import { tableExists } from '../../../opencode-usage/schema-helpers'
import { asRecord } from '../../parsing/session-record-fields'
import {
  createAccumulator,
  finalizeSession,
  timestampIso,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addDecodedSessionMessage } from '../../parsing/session-scanner-messages'
import { normalizeTitleText } from '../../parsing/session-scanner-text-normalization'
import { extractFullFirstUserPromptText } from '../../prompts/session-scanner-first-user-prompt'
import {
  captureWithTextBudget,
  OPENCODE_CAPTURE_RECORD_LIMIT
} from '../opencode/sqlite/opencode-transcript-capture-limits'
import { readOpenCodeDatabase } from '../opencode/sqlite/session-scanner-opencode-sqlite-open'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  decodedTextParts,
  decodeStoredJournalMessage,
  type DecodedOrcaJournalRow
} from './orca-journal-message-decode'
import {
  resolveOrcaJournalRecordCwd,
  type OrcaJournalCaptureValue
} from './orca-journal-sqlite-protocol'

const PREVIEW_TURNS = 12
const VISIBLE_MESSAGE_WHERE =
  "session_id = ? AND epoch = ? AND hidden = 0 AND root = 1 AND kind = 'message' AND message_role IN ('user', 'assistant')"

function readOrcaJournalSessionSync(args: {
  dbPath: string
  orcaSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  messages?: TranscriptMessageSink
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}): AiVaultSession | null {
  if (!existsSync(args.dbPath)) {
    return null
  }
  return readOpenCodeDatabase({
    dbPath: args.dbPath,
    read: (db) => {
      if (
        !tableExists(db, 'agent_session_records') ||
        !tableExists(db, 'journal_chat_state') ||
        !tableExists(db, 'journal_items')
      ) {
        return null
      }
      const hasMeta = tableExists(db, 'agent_session_store_meta')
      const forgottenFilter = hasMeta
        ? "AND NOT EXISTS (SELECT 1 FROM agent_session_store_meta AS m WHERE m.key = 'journal.forgotten-chat:' || r.session_id)"
        : ''
      const header = asRecord(
        db
          .prepare(
            `SELECT r.record_json, r.adopted_native_id, c.epoch, c.last_sequence, c.last_activity_at
             FROM agent_session_records AS r
             JOIN journal_chat_state AS c ON c.session_id = r.session_id
             WHERE r.session_id = ? AND c.epoch IS NOT NULL ${forgottenFilter}`
          )
          .get(args.orcaSessionId)
      )
      const recordJson = header ? extractString(header.record_json) : null
      const epoch = header ? extractString(header.epoch) : null
      if (!header || !recordJson || !epoch) {
        return null
      }
      let parsedRecord: Record<string, unknown> | null = null
      try {
        parsedRecord = asRecord(JSON.parse(recordJson))
      } catch {
        return null
      }
      const provider = parsedRecord ? extractString(parsedRecord.provider) : null
      if (!parsedRecord || !provider || !isAiVaultAgent(provider)) {
        return null
      }
      const countRow = asRecord(
        db
          .prepare(`SELECT COUNT(*) AS n FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}`)
          .get(args.orcaSessionId, epoch)
      )
      const messageCount = Number(countRow?.n ?? 0)
      if (messageCount <= 0) {
        return null
      }
      const location = asRecord(parsedRecord.location)
      const cwd = resolveOrcaJournalRecordCwd(
        extractString(parsedRecord.launchDirectory),
        location ? extractString(location.workspaceId) : null,
        location ? extractString(location.workspaceKind) : null,
        args.folderWorkspacePathsById
      )
      const options = asRecord(parsedRecord.options)
      const createdAt = Number(parsedRecord.createdAt ?? 0)
      const updatedAt = Number(parsedRecord.updatedAt ?? 0)
      const lastActivity = Number(header.last_activity_at ?? 0)
      const mtimeMs = Math.max(
        Number.isFinite(lastActivity) ? lastActivity : 0,
        Number.isFinite(updatedAt) ? updatedAt : 0,
        Number.isFinite(createdAt) ? createdAt : 0
      )
      const nativeId = extractString(header.adopted_native_id) ?? args.orcaSessionId
      const includeAll = args.messages?.active === true
      const accumulator = createAccumulator({
        agent: provider,
        file: {
          path: buildOrcaJournalSessionPath(args.dbPath, args.orcaSessionId),
          mtimeMs,
          modifiedAt: new Date(mtimeMs).toISOString(),
          sizeBytes: Math.max(0, Number(header.last_sequence ?? 0))
        },
        sessionId: nativeId,
        messages: args.messages
      })
      accumulator.cwd = cwd
      accumulator.model = options ? extractString(options.model) : null
      const conversationName = extractString(parsedRecord.conversationName)
      accumulator.title = conversationName ? normalizeTitleText(conversationName) : null
      updateTimeline(accumulator, timestampIso(createdAt))
      updateTimeline(accumulator, timestampIso(mtimeMs))
      accumulator.messageCount = includeAll ? 0 : messageCount

      const hasTailTable = tableExists(db, 'journal_text_tail')
      const decodeRow = (payloadJson: unknown): DecodedOrcaJournalRow | null =>
        decodeStoredJournalMessage(db, hasTailTable, args.orcaSessionId, epoch, payloadJson)

      if (includeAll) {
        const rows = db
          .prepare(
            `SELECT payload_json FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}
             ORDER BY sequence ASC, sequence_index ASC, ordinal ASC LIMIT ?`
          )
          .all(args.orcaSessionId, epoch, OPENCODE_CAPTURE_RECORD_LIMIT + 1)
        if (rows.length > OPENCODE_CAPTURE_RECORD_LIMIT) {
          throw new Error(
            `Orca journal capture exceeded ${OPENCODE_CAPTURE_RECORD_LIMIT} messages; no partial read was published.`
          )
        }
        for (const row of rows) {
          const decoded = decodeRow(asRecord(row)?.payload_json)
          if (!decoded) {
            continue
          }
          accumulator.messageCount += 1
          if (decoded.message.role === 'user') {
            if (!accumulator.openingUserMessageChecked && decoded.isOrchestrationTask) {
              accumulator.automationKind = 'worker'
            }
            if (!accumulator.title) {
              accumulator.title = normalizeTitleText(decodedTextParts(decoded.message).join('\n'))
            }
          }
          addDecodedSessionMessage(accumulator, decoded.message)
        }
      } else {
        const fullPrompt = args.fullFirstUserPrompt === true
        const userRows = db
          .prepare(
            `SELECT payload_json FROM journal_items
             WHERE session_id = ? AND epoch = ? AND hidden = 0 AND root = 1
               AND kind = 'message' AND message_role = 'user'
             ORDER BY sequence ASC, sequence_index ASC, ordinal ASC LIMIT 5`
          )
          .all(args.orcaSessionId, epoch)
        for (const row of userRows) {
          const decoded = decodeRow(asRecord(row)?.payload_json)
          if (!decoded) {
            continue
          }
          if (decoded.isOrchestrationTask) {
            accumulator.automationKind = 'worker'
          }
          const parts = decodedTextParts(decoded.message)
          if (parts.some((part) => part.trim())) {
            const joined = parts.join('\n')
            accumulator.automationKind ??= classifyAiVaultOpeningPromptAutomation(
              joined,
              accumulator.title
            )
            accumulator.title ??= normalizeTitleText(joined)
            if (fullPrompt) {
              accumulator.firstUserPrompt = extractFullFirstUserPromptText(joined)
            }
            break
          }
        }
        const tailRows = db
          .prepare(
            `SELECT payload_json FROM journal_items WHERE ${VISIBLE_MESSAGE_WHERE}
             ORDER BY sequence DESC, sequence_index DESC, ordinal DESC LIMIT ?`
          )
          .all(args.orcaSessionId, epoch, PREVIEW_TURNS)
        if (messageCount > tailRows.length) {
          accumulator.previewMessagesTruncated = true
        }
        for (const row of tailRows.toReversed()) {
          const decoded = decodeRow(asRecord(row)?.payload_json)
          if (decoded) {
            addDecodedSessionMessage(accumulator, decoded.message, { seedFirstUserPrompt: false })
          }
        }
      }
      const session = finalizeSession(accumulator, args.platform)
      return session && { ...session, resumeCommand: '' }
    }
  })
}

export function parseOrcaJournalSqliteSession(args: {
  dbPath: string
  orcaSessionId: string
  platform: NodeJS.Platform
  fullFirstUserPrompt?: boolean
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}): AiVaultSession | null {
  return readOrcaJournalSessionSync(args)
}

export function captureOrcaJournalSqliteSession(args: {
  dbPath: string
  orcaSessionId: string
  platform: NodeJS.Platform
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}): OrcaJournalCaptureValue {
  const { result, messages } = captureWithTextBudget('Orca journal', (sink) =>
    readOrcaJournalSessionSync({ ...args, messages: sink })
  )
  return { session: result, messages }
}
