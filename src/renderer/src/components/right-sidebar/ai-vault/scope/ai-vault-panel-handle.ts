import { useImperativeHandle, type ReactNode, type Ref, type RefObject } from 'react'
import type {
  AiVaultAgent,
  AiVaultGroup,
  AiVaultScope
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultPanelWorkspace } from './ai-vault-panel-workspace'
import type { AiVaultResumeHere } from '../session-actions/ai-vault-session-resume-here'

export type AiVaultPanelFocusOptions = {
  scope?: AiVaultScope
  group?: AiVaultGroup
}

export type AiVaultPanelHandle = {
  /** Focuses the search box, first applying any requested scope or grouping override. */
  focusSearch: (options?: AiVaultPanelFocusOptions) => void
  /** Clears a non-empty search; false when there was nothing to clear. */
  clearSearch: () => boolean
}

export type AiVaultPanelProps = {
  ref?: Ref<AiVaultPanelHandle>
  /** Absent means the active workspace. */
  workspace?: AiVaultPanelWorkspace
  /** Read once, at mount. */
  initialQuery?: string
  /** Read once, at mount; set, the panel filters agents on its own and never saves the filter. */
  initialAgents?: readonly AiVaultAgent[]
  headerAction?: ReactNode
  /** Success may leave the tab unchanged; providing this callback also enables arrow/Enter row keys. */
  onSessionOpened?: () => void
  /** Set in `/resume`: picking a row resumes it in that chat, and rows offer no other action. */
  resumeHere?: AiVaultResumeHere
}

export function useAiVaultPanelHandle(
  ref: Ref<AiVaultPanelHandle> | undefined,
  panel: {
    query: string
    setQuery: (query: string) => void
    changeScope: (scope: AiVaultScope) => void
    changeGroup: (group: AiVaultGroup) => void
    searchInputRef: RefObject<HTMLInputElement | null>
  }
): void {
  const { query, setQuery, changeScope, changeGroup, searchInputRef } = panel
  useImperativeHandle(
    ref,
    () => ({
      focusSearch: (options) => {
        if (options?.scope) {
          changeScope(options.scope)
        }
        if (options?.group) {
          changeGroup(options.group)
        }
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      },
      clearSearch: () => {
        setQuery('')
        return query !== ''
      }
    }),
    [changeGroup, changeScope, query, searchInputRef, setQuery]
  )
}
