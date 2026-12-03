import { expect, it } from 'vitest'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { projectWslMoveUi } from './wsl-move-session-projection'

const LEAF_IN = '11111111-1111-4111-8111-111111111111'
const LEAF_OUT = '22222222-2222-4222-8222-222222222222'

it('projects sessionCompletedAtByPaneKey only for moved panes and omits global/non-moved session UI fields', () => {
  const movedPane = makePaneKey('tab-in', LEAF_IN)
  const keptLocalPane = makePaneKey('tab-out', LEAF_OUT)
  const projected = projectWslMoveUi(
    {
      sidebarBody: 'sessions',
      preferredSidebarBody: 'sessions',
      sessionsShowChildAgents: true,
      sessionsShowBotSessions: true,
      sessionsCompactMode: true,
      lastQuickSessionProjectId: 'repo-1',
      sessionCompletedAtByPaneKey: {
        [movedPane]: 1_200,
        [keptLocalPane]: 1_500
      }
    },
    {
      tabsByWorktree: {
        'repo-1::/moved': [
          {
            id: 'tab-in',
            ptyId: null,
            worktreeId: 'repo-1::/moved',
            title: 'Claude',
            customTitle: null,
            color: null,
            sortOrder: 0,
            createdAt: 1
          }
        ],
        'repo-2::/other': [
          {
            id: 'tab-out',
            ptyId: null,
            worktreeId: 'repo-2::/other',
            title: 'Claude',
            customTitle: null,
            color: null,
            sortOrder: 0,
            createdAt: 1
          }
        ]
      }
    },
    (owner) => owner === 'repo-1::/moved',
    (repoId) => repoId === 'repo-1'
  )

  expect(projected).toEqual({
    sessionCompletedAtByPaneKey: { [movedPane]: 1_200 }
  })
})
