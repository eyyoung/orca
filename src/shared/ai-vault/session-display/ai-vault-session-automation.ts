// Keep in shared for mobile and desktop: never import renderer or main modules.
import { LOOK_AROUND_PROMPT_OPENING } from '../../bots/bot-look-around'
import { TIDY_UP_PROMPT_OPENING } from '../../bots/bot-tidy-up'
import {
  findOrcaDispatchPreambleStart,
  ORCA_DISPATCH_PROMPT_LEAD_LINE
} from '../../orchestration/workers/orca-dispatch-status-prompt'
import type { AiVaultSession, AiVaultSessionAutomationKind } from '../contracts/ai-vault-types'

const ANTIGRAVITY_GENERATED_TITLE_RE = /^Antigravity [0-9a-f]{8}$/i

export type AiVaultSessionAutomationSubject = Pick<
  AiVaultSession,
  'agent' | 'title' | 'cwd' | 'messageCount' | 'previewMessages' | 'subagent'
> &
  Partial<Pick<AiVaultSession, 'automationKind' | 'firstUserPrompt' | 'lastUserPrompt'>>

/** Match full dispatch preambles and 96-character titles truncated right after the typed Claude lead line. */
export function isOrcaWorkerPromptText(text: string): boolean {
  if (findOrcaDispatchPreambleStart(text) !== -1) {
    return true
  }
  return text.trimStart().startsWith(ORCA_DISPATCH_PROMPT_LEAD_LINE)
}

function isBotBackgroundPromptText(text: string, title?: string | null): boolean {
  const trimmed = text.trimStart()
  if (
    trimmed.startsWith(LOOK_AROUND_PROMPT_OPENING) ||
    trimmed.startsWith(TIDY_UP_PROMPT_OPENING)
  ) {
    return true
  }
  return (
    (title === 'Look around' && text.includes(LOOK_AROUND_PROMPT_OPENING)) ||
    (title === 'Tidy-up' && text.includes(TIDY_UP_PROMPT_OPENING))
  )
}

export function classifyAiVaultOpeningPromptAutomation(
  text: string,
  title?: string | null
): Exclude<AiVaultSessionAutomationKind, 'subagent'> | null {
  if (!text) {
    return null
  }
  if (isOrcaWorkerPromptText(text)) {
    return 'worker'
  }
  if (isBotBackgroundPromptText(text, title)) {
    return 'bot_background'
  }
  return null
}

/** Explicit backend tags win; heuristics cover older runtime hosts that predate `automationKind`. */
export function aiVaultSessionAutomationKind(
  session: AiVaultSessionAutomationSubject
): AiVaultSessionAutomationKind | null {
  if (session.automationKind) {
    return session.automationKind
  }
  if (session.subagent !== null) {
    return 'subagent'
  }
  if (
    session.agent === 'antigravity' &&
    session.cwd === null &&
    session.messageCount > 0 &&
    ANTIGRAVITY_GENERATED_TITLE_RE.test(session.title) &&
    !session.previewMessages.some((message) => message.role === 'user')
  ) {
    return 'subagent'
  }
  const fromTitle = classifyAiVaultOpeningPromptAutomation(session.title)
  if (fromTitle) {
    return fromTitle
  }
  if (session.firstUserPrompt) {
    const fromFirst = classifyAiVaultOpeningPromptAutomation(session.firstUserPrompt, session.title)
    if (fromFirst) {
      return fromFirst
    }
  }
  for (const message of session.previewMessages) {
    if (message.role !== 'user') {
      continue
    }
    const fromPreview = classifyAiVaultOpeningPromptAutomation(message.text, session.title)
    if (fromPreview) {
      return fromPreview
    }
  }
  if (
    session.lastUserPrompt &&
    (session.title === 'Look around' || session.title === 'Tidy-up') &&
    isBotBackgroundPromptText(session.lastUserPrompt, session.title)
  ) {
    return 'bot_background'
  }
  return null
}

export function isAutomatedAiVaultSession(session: AiVaultSessionAutomationSubject): boolean {
  return aiVaultSessionAutomationKind(session) !== null
}
