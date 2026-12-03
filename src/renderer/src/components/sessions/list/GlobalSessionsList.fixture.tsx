import React, { useState } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { AppRail } from '@/components/app-rail/AppRail'
import SidebarHeader from '@/components/sidebar/chrome/SidebarHeader'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import GlobalSessionsList from './GlobalSessionsList'

const NOW = Date.now()

const REPO_ORCA: Repo = {
  id: 'repo-orca',
  displayName: 'orca-desktop',
  kind: 'git',
  path: '/repos/orca-desktop',
  badgeColor: '#3b82f6',
  addedAt: 1
}

const REPO_LONG: Repo = {
  id: 'repo-platform',
  displayName: 'platform-observability-service',
  kind: 'git',
  path: '/repos/platform-observability-service',
  badgeColor: '#10b981',
  addedAt: 2
}

function makeWorktree(
  overrides: Pick<Worktree, 'id' | 'repoId' | 'path' | 'branch' | 'displayName' | 'isMainWorktree'>
): Worktree {
  return {
    ...overrides,
    head: 'abc123',
    isBare: false,
    comment: '',
    linkedIssue: null,
    linkedLinearIssue: null,
    linkedPR: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: NOW
  }
}

const WT_ORCA_MAIN = makeWorktree({
  id: 'wt-orca-main',
  repoId: REPO_ORCA.id,
  path: '/repos/orca-desktop',
  branch: 'main',
  displayName: 'orca-desktop',
  isMainWorktree: true
})

const WT_ORCA_FEAT = makeWorktree({
  id: 'wt-orca-feat',
  repoId: REPO_ORCA.id,
  path: '/repos/orca-desktop/.worktrees/global-sessions',
  branch: 'feat/global-sessions-mode',
  displayName: 'global-sessions',
  isMainWorktree: false
})

const WT_PLATFORM_MAIN = makeWorktree({
  id: 'wt-platform-main',
  repoId: REPO_LONG.id,
  path: '/repos/platform-observability-service',
  branch: 'main',
  displayName: 'platform-observability-service',
  isMainWorktree: true
})

function makeChatTab(
  id: string,
  entityId: string,
  worktreeId: string,
  label: string,
  createdAt: number
): Tab {
  return {
    id,
    groupId: 'g-1',
    entityId,
    contentType: 'agent-session',
    worktreeId,
    label,
    customLabel: null,
    color: null,
    sortOrder: 0,
    agentSessionAgent: 'claude',
    createdAt
  }
}

function makeStatus(
  paneKey: string,
  state: AgentStatusEntry['state'],
  agentType: AgentStatusEntry['agentType'],
  lastAssistantMessage: string,
  offsetMs: number
): AgentStatusEntry {
  return {
    paneKey,
    agentType,
    state,
    prompt: '',
    stateHistory: [],
    stateStartedAt: NOW - offsetMs,
    updatedAt: NOW - offsetMs,
    lastAssistantMessage,
    turnEndedAt: state === 'done' ? NOW - offsetMs : undefined
  }
}

const S1 = 'sess-working'
const S2 = 'sess-waiting'
const S3 = 'sess-done-active'
const S4 = 'sess-completed-1'
const S5 = 'sess-completed-2'

const P1 = chatPaneKey(S1)
const P2 = chatPaneKey(S2)
const P3 = chatPaneKey(S3)
const P4 = chatPaneKey(S4)
const P5 = chatPaneKey(S5)

const POPULATED_STORE = {
  repos: [REPO_ORCA, REPO_LONG],
  worktreesByRepo: {
    [REPO_ORCA.id]: [WT_ORCA_MAIN, WT_ORCA_FEAT],
    [REPO_LONG.id]: [WT_PLATFORM_MAIN]
  },
  activeView: 'terminal' as const,
  activeWorktreeId: WT_ORCA_FEAT.id,
  activeTabType: 'agent-session' as const,
  activeTabId: 'tab-1',
  sidebarBody: 'sessions' as const,
  preferredSidebarBody: 'sessions' as const,
  unifiedTabsByWorktree: {
    [WT_ORCA_FEAT.id]: [
      makeChatTab('tab-1', S1, WT_ORCA_FEAT.id, 'Implement global sessions sidebar', NOW - 60_000),
      makeChatTab(
        'tab-4',
        S4,
        WT_ORCA_FEAT.id,
        'Audit persisted UI write baseline',
        NOW - 3_600_000
      )
    ],
    [WT_PLATFORM_MAIN.id]: [
      makeChatTab(
        'tab-2',
        S2,
        WT_PLATFORM_MAIN.id,
        'Investigate OTLP exporter retry spikes',
        NOW - 300_000
      ),
      makeChatTab(
        'tab-5',
        S5,
        WT_PLATFORM_MAIN.id,
        'Rotate staging webhook secret',
        NOW - 7_200_000
      )
    ],
    [WT_ORCA_MAIN.id]: [
      makeChatTab(
        'tab-3',
        S3,
        WT_ORCA_MAIN.id,
        'Review keybinding penetration policy',
        NOW - 900_000
      )
    ]
  },
  agentStatusByPaneKey: acceptedAgentStatuses([
    [
      P1,
      makeStatus(
        P1,
        'working',
        'claude',
        'Running vitest on global-session-list-logic.test.ts',
        45_000
      )
    ],
    [P2, makeStatus(P2, 'waiting', 'codex', 'Should we cap retry backoff at 30 seconds?', 180_000)],
    [
      P3,
      makeStatus(
        P3,
        'done',
        'gemini',
        'Verified Mod+Shift+K penetrates chat prompt and terminal.',
        600_000
      )
    ],
    [
      P4,
      makeStatus(
        P4,
        'done',
        'claude',
        'All persistence fields registered in wsl-move dispositions.',
        3_500_000
      )
    ],
    [
      P5,
      makeStatus(
        P5,
        'done',
        'codex',
        'Updated staging secret and confirmed webhook delivery.',
        7_000_000
      )
    ]
  ]),
  sessionCompletedAtByPaneKey: {
    [P4]: NOW - 3_000_000,
    [P5]: NOW - 6_500_000
  }
}

function SessionsSidebarFrame({ withRail = false }: { withRail?: boolean }): React.JSX.Element {
  const [optionsTarget, setOptionsTarget] = useState<HTMLDivElement | null>(null)
  return (
    <div className="flex h-[480px] bg-background">
      {withRail ? <AppRail listVisible /> : null}
      <div className="flex h-full w-[260px] flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar">
        <SidebarHeader
          onWorkspaceBoardMenuOpenChange={() => {}}
          sessionOptionsTarget={setOptionsTarget}
        />
        <GlobalSessionsList optionsTarget={optionsTarget} />
      </div>
    </div>
  )
}

export const defaultCollapsed = defineFixture({
  width: 280,
  store: {
    ...POPULATED_STORE,
    sessionsCompletedSectionCollapsed: true,
    settings: { ...getDefaultSettings('/fixture-home'), experimentalAppRail: false }
  },
  render: () => <SessionsSidebarFrame />
})

export const completedExpandedWithRail = defineFixture({
  width: 320,
  store: {
    ...POPULATED_STORE,
    sessionsCompletedSectionCollapsed: false,
    settings: {
      ...getDefaultSettings('/fixture-home'),
      experimentalAppRail: true,
      experimentalActivityCenter: true
    }
  },
  render: () => <SessionsSidebarFrame withRail />
})

export const empty = defineFixture({
  width: 280,
  store: {
    activeView: 'terminal',
    sidebarBody: 'sessions',
    sessionsCompletedSectionCollapsed: true,
    settings: { ...getDefaultSettings('/fixture-home'), experimentalAppRail: false }
  },
  render: () => <SessionsSidebarFrame />
})
