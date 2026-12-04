import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX } from '../../../../shared/orchestration/workers/orca-dispatch-status-prompt'
import { AI_VAULT_AGENT_SOURCES } from '../../discovery/session-scanner-agent-sources'
import { isDiscoverableSessionFile } from '../../discovery/session-file-discovery'
import { resetSessionParseCacheForTests } from '../../parse-cache/session-parse-cache-store'
import { scanAiVaultSessions } from '../../session-scanner'
import { listClaudeSubagentSessions } from '../claude/session-scanner-claude-subagents'
import { parseClaudeSessionFile } from '../claude/session-scanner-primary-parsers'
import { parseOpenCodeSessionFile } from '../opencode/session-scanner-opencode-parser'
import { createAntigravityWorkspaceResolver } from './session-scanner-antigravity-history'
import { antigravityMetadataInternalIds } from './session-scanner-antigravity-metadata'
import { parseAntigravitySessionFile } from './session-scanner-antigravity-parser'

let tempDirs: string[] = []

afterEach(async () => {
  resetSessionParseCacheForTests()
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  tempDirs = []
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('Antigravity and provider subagent / worker filtering', () => {
  it('extracts internal Antigravity IDs from both is_internal and summary.Internal', () => {
    const metadata = JSON.stringify({
      conversations: {
        'internal-top': { is_internal: true, last_modified_time: '2026-12-01T00:00:00Z' },
        'internal-summary': { is_internal: false, summary: { Internal: true, Title: 'Internal' } },
        'user-chat': { is_internal: false, summary: { Internal: false, Title: 'User Chat' } }
      }
    })
    expect([...antigravityMetadataInternalIds(metadata)].sort()).toEqual([
      'internal-summary',
      'internal-top'
    ])
  })

  it('skips is_internal Antigravity directories during discovery so they never consume the scan limit', async () => {
    const root = await makeTempDir('orca-agy-internal-scan-')
    const agyHome = join(root, '.gemini', 'antigravity-cli')
    const brainDir = join(agyHome, 'brain')
    const cacheDir = join(agyHome, 'cache')
    const userId = '11111111-1111-4111-8111-111111111111'
    const internalId = '22222222-2222-4222-8222-222222222222'

    await mkdir(join(brainDir, userId, '.system_generated', 'logs'), { recursive: true })
    await mkdir(join(brainDir, internalId, '.system_generated', 'logs'), { recursive: true })
    await mkdir(cacheDir, { recursive: true })

    await writeFile(
      join(brainDir, userId, '.system_generated', 'logs', 'transcript.jsonl'),
      `${JSON.stringify({
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Build the feature</USER_REQUEST>',
        created_at: '2026-12-01T09:00:00.000Z'
      })}\n`
    )
    await writeFile(
      join(brainDir, internalId, '.system_generated', 'logs', 'transcript.jsonl'),
      `${JSON.stringify({
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        content: 'Subagent system prompt',
        created_at: '2026-12-01T10:00:00.000Z'
      })}\n${JSON.stringify({
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Subagent output',
        created_at: '2026-12-01T10:00:05.000Z'
      })}\n`
    )
    await writeFile(
      join(cacheDir, 'conversation_metadata.json'),
      JSON.stringify({
        conversations: {
          [internalId]: { is_internal: true },
          [userId]: { is_internal: false, summary: { Title: 'Feature work' } }
        }
      })
    )

    const result = await scanAiVaultSessions({
      antigravityBrainDir: brainDir,
      claudeProjectsDir: join(root, 'empty-claude'),
      codebuddyProjectsDir: join(root, 'empty-codebuddy'),
      qoderProjectsDir: join(root, 'empty-qoder'),
      codexSessionsDir: join(root, 'empty-codex'),
      copilotSessionsDir: join(root, 'empty-copilot'),
      cursorProjectsDir: join(root, 'empty-cursor'),
      opencodeStorageDir: join(root, 'empty-opencode'),
      opencodeDbPaths: [],
      zcodeDbPath: join(root, 'empty-zcode.db'),
      grokSessionsDir: join(root, 'empty-grok'),
      devinTranscriptsDir: join(root, 'empty-devin'),
      hermesHome: join(root, 'empty-hermes'),
      rovoSessionsDir: join(root, 'empty-rovo'),
      openclawStateDir: join(root, 'empty-openclaw'),
      openclawLegacyStateDir: join(root, 'empty-openclaw-legacy'),
      piSessionsDir: join(root, 'empty-pi'),
      ompSessionsDir: join(root, 'empty-omp'),
      primeAgentSessionsDir: join(root, 'empty-prime'),
      droidSessionsDir: join(root, 'empty-droid'),
      droidProjectsDir: join(root, 'empty-droid-projects'),
      clineSessionsDir: join(root, 'empty-cline'),
      kimiSessionsDir: join(root, 'empty-kimi'),
      museSessionsDir: join(root, 'empty-muse'),
      jcodeSessionsDir: join(root, 'empty-jcode'),
      kiroSessionsDir: join(root, 'empty-kiro'),
      kiroV3SessionsDir: join(root, 'empty-kiro-v3'),
      dshSessionsDir: join(root, 'empty-dsh'),
      limit: 1
    })

    expect(result.sessions.map((row) => row.sessionId)).toEqual([userId])
  })

  it('tags model-only Antigravity transcripts as subagent and clears tentative tag when non-internal workspace exists', async () => {
    const root = await makeTempDir('orca-agy-model-only-')
    const id = '33333333-3333-4333-8333-333333333333'
    const transcriptPath = join(root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
    await mkdir(join(root, 'brain', id, '.system_generated', 'logs'), { recursive: true })
    await writeFile(
      transcriptPath,
      `${JSON.stringify({
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        content: 'Internal instructions',
        created_at: '2026-12-01T10:00:00.000Z'
      })}\n${JSON.stringify({
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        content: 'Internal reply',
        created_at: '2026-12-01T10:00:05.000Z'
      })}\n`
    )

    const parsed = await parseAntigravitySessionFile({
      path: transcriptPath,
      mtimeMs: 1_764_583_205_000,
      modifiedAt: '2026-12-01T10:00:05.000Z'
    })
    expect(parsed?.automationKind).toBe('subagent')
    expect(parsed?.cwd).toBeNull()

    const resolver = createAntigravityWorkspaceResolver(async (path) => {
      if (path.endsWith('history.jsonl')) {
        return `${JSON.stringify({ conversationId: id, workspace: '/repo/project', timestamp: '2026-12-01T10:00:00.000Z' })}\n`
      }
      return null
    })
    const enriched = await resolver.enrich(parsed!, join(root, 'history.jsonl'))
    expect(enriched.cwd).toBe('/repo/project')
    expect(enriched.automationKind).toBeUndefined()
  })

  it('filters Claude legacy flat agent-*.jsonl and sidechain-only transcripts while keeping on-demand subagents and tagging workers', async () => {
    const root = await makeTempDir('orca-claude-subagent-edge-')
    const projectsDir = join(root, 'projects')
    const bucketDir = join(projectsDir, '-repo-orca')
    const parentId = '44444444-4444-4444-8444-444444444444'
    const sidechainId = '55555555-5555-4555-8555-555555555555'
    const workerId = '66666666-6666-4666-8666-666666666666'
    await mkdir(join(bucketDir, parentId, 'subagents'), { recursive: true })

    const legacyFlatPath = join(bucketDir, 'agent-legacy123.jsonl')
    const sidechainPath = join(bucketDir, `${sidechainId}.jsonl`)
    const parentPath = join(bucketDir, `${parentId}.jsonl`)
    const nestedSubagentPath = join(bucketDir, parentId, 'subagents', 'agent-child1.jsonl')
    const workerPath = join(bucketDir, `${workerId}.jsonl`)

    expect(
      isDiscoverableSessionFile(AI_VAULT_AGENT_SOURCES.claude, projectsDir, legacyFlatPath)
    ).toBe(false)
    expect(isDiscoverableSessionFile(AI_VAULT_AGENT_SOURCES.claude, projectsDir, parentPath)).toBe(
      true
    )

    const sidechainLines = [
      JSON.stringify({
        type: 'user',
        sessionId: sidechainId,
        isSidechain: true,
        timestamp: '2026-12-01T10:00:00.000Z',
        message: { role: 'user', content: 'Sidechain task' }
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: sidechainId,
        isSidechain: true,
        timestamp: '2026-12-01T10:00:05.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Sidechain answer' }] }
      })
    ].join('\n')
    await writeFile(sidechainPath, `${sidechainLines}\n`)
    await writeFile(nestedSubagentPath, `${sidechainLines}\n`)
    await writeFile(
      parentPath,
      `${JSON.stringify({
        type: 'user',
        sessionId: parentId,
        isSidechain: false,
        timestamp: '2026-12-01T10:00:00.000Z',
        message: { role: 'user', content: 'Normal main conversation' }
      })}\n`
    )

    // Worker with > 5 follow-up turns so previewMessages is truncated past turn 1.
    const workerLines = [
      JSON.stringify({
        type: 'user',
        sessionId: workerId,
        isSidechain: false,
        timestamp: '2026-12-01T10:00:00.000Z',
        message: {
          role: 'user',
          content: `${ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX}\nYour task ID is: task_99\n=== TASK ===\nDo work`
        }
      }),
      JSON.stringify({
        type: 'custom-title',
        sessionId: workerId,
        customTitle: 'Worker renamed',
        timestamp: '2026-12-01T10:00:01.000Z'
      }),
      ...Array.from({ length: 8 }, (_, index) =>
        JSON.stringify({
          type: index % 2 === 0 ? 'assistant' : 'user',
          sessionId: workerId,
          isSidechain: false,
          timestamp: `2026-12-01T10:0${index + 1}:00.000Z`,
          message: { role: index % 2 === 0 ? 'assistant' : 'user', content: `Turn ${index + 1}` }
        })
      )
    ].join('\n')
    await writeFile(workerPath, `${workerLines}\n`)

    const fileMeta = (path: string) => ({
      path,
      mtimeMs: 1_764_583_205_000,
      modifiedAt: '2026-12-01T10:00:05.000Z'
    })
    expect(await parseClaudeSessionFile(fileMeta(sidechainPath))).toBeNull()
    expect((await parseClaudeSessionFile(fileMeta(parentPath)))?.automationKind).toBeUndefined()

    const workerParsed = await parseClaudeSessionFile(fileMeta(workerPath))
    expect(workerParsed?.previewMessagesTruncated).toBe(true)
    expect(workerParsed?.title).toBe('Worker renamed')
    expect(workerParsed?.automationKind).toBe('worker')

    // On-demand subagent expansion must continue reading nested sidechain files.
    const subagents = await listClaudeSubagentSessions({ parentFilePath: parentPath })
    expect(subagents.sessions).toHaveLength(1)
    expect(subagents.sessions[0]?.subagent?.parentSessionId).toBe(parentId)
  })

  it('skips OpenCode legacy JSON sessions with parentID and Cursor subagents/ transcripts', async () => {
    const root = await makeTempDir('orca-opencode-cursor-subagents-')
    const sessionDir = join(root, 'storage', 'session', 'proj-1')
    await mkdir(sessionDir, { recursive: true })
    const childPath = join(sessionDir, 'ses_child.json')
    const rootPath = join(sessionDir, 'ses_root.json')
    await writeFile(
      childPath,
      JSON.stringify({
        id: 'ses_child',
        parentID: 'ses_root',
        title: 'Child subagent',
        directory: '/repo/orca',
        time: { created: 1_764_583_200_000, updated: 1_764_583_205_000 }
      })
    )
    await writeFile(
      rootPath,
      JSON.stringify({
        id: 'ses_root',
        title: 'Root session',
        directory: '/repo/orca',
        time: { created: 1_764_583_200_000, updated: 1_764_583_205_000 }
      })
    )

    const meta = (path: string) => ({
      path,
      mtimeMs: 1_764_583_205_000,
      modifiedAt: '2026-12-01T10:00:05.000Z'
    })
    expect(await parseOpenCodeSessionFile(meta(childPath))).toBeNull()
    expect((await parseOpenCodeSessionFile(meta(rootPath)))?.sessionId).toBe('ses_root')

    const cursorRoot = join(root, '.cursor', 'projects')
    const mainCursorPath = join(
      cursorRoot,
      'repo-orca',
      'agent-transcripts',
      'conv-1',
      'conv-1.jsonl'
    )
    const subagentCursorPath = join(
      cursorRoot,
      'repo-orca',
      'agent-transcripts',
      'conv-1',
      'subagents',
      'sub-1.jsonl'
    )
    expect(
      isDiscoverableSessionFile(AI_VAULT_AGENT_SOURCES.cursor, cursorRoot, mainCursorPath)
    ).toBe(true)
    expect(
      isDiscoverableSessionFile(AI_VAULT_AGENT_SOURCES.cursor, cursorRoot, subagentCursorPath)
    ).toBe(false)
  })
})
