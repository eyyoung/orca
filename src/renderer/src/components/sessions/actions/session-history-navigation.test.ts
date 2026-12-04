// @vitest-environment happy-dom
import { createRef } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import {
  useAiVaultPanelHandle,
  type AiVaultPanelHandle
} from '@/components/right-sidebar/ai-vault/scope/ai-vault-panel-handle'
import { useAiVaultSearchFocusRequest } from '@/components/right-sidebar/ai-vault/search/use-ai-vault-search-focus-request'
import type {
  AiVaultGroup,
  AiVaultScope
} from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { openGlobalSessionHistory } from './session-navigation-actions'

const initial = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initial, true)
})

afterEach(() => {
  useAppStore.setState(initial, true)
})

describe('openGlobalSessionHistory', () => {
  it('opens AI Vault in the right sidebar with scope all and group none, applying and clearing the focus request', () => {
    let scope: AiVaultScope = 'workspace'
    let group: AiVaultGroup = 'project'
    let query = ''
    const input = document.createElement('input')
    document.body.appendChild(input)
    const panelRef = createRef<AiVaultPanelHandle>()

    renderHook(() => {
      useAiVaultPanelHandle(panelRef, {
        query,
        setQuery: (next) => {
          query = next
        },
        changeScope: (next) => {
          scope = next
        },
        changeGroup: (next) => {
          group = next
        },
        searchInputRef: { current: input }
      })
      useAiVaultSearchFocusRequest((options) =>
        panelRef.current?.focusSearch({
          scope: options?.scope ?? 'all',
          ...(options?.group ? { group: options.group } : {})
        })
      )
    })

    act(() => {
      openGlobalSessionHistory()
    })

    const state = useAppStore.getState()
    expect(state.rightSidebarOpen).toBe(true)
    expect(state.rightSidebarTab).toBe('vault')
    expect(state.aiVaultSearchFocusRequested).toBe(false)
    expect(state.aiVaultSearchFocusOptions).toBeNull()
    expect(scope).toBe('all')
    expect(group).toBe('none')
    expect(document.activeElement).toBe(input)

    // Calling showAiVaultSearch() without a group override widens scope without changing user grouping.
    scope = 'workspace'
    group = 'folder'
    act(() => {
      useAppStore.getState().showAiVaultSearch()
    })
    expect(scope).toBe('all')
    expect(group).toBe('folder')

    input.remove()
  })
})
