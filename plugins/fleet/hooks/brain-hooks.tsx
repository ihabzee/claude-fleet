// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { PaneRow } from '../types'
import { clip } from './card'
import {
  collectGarbage,
  detectBrain,
  digestText,
  fleetRows,
  handoffDeliver,
  handoffRequest,
  list,
  migrateList,
  migrateRun,
  rename,
  send,
  start,
  stop,
  type Brain,
} from './brain'
import { paneHeader, paneRows } from './fleet'

export const PANE = 'fleet'
const rowsRef = { plugin: 'fleet', key: 'rows' } as const
const headerRef = { plugin: 'fleet', key: 'header' } as const
const groupRef = { plugin: 'fleet', key: 'group' } as const

const DIGEST_AGAIN_MS = 10 * 60 * 1000
const GC_EVERY_MS = 10 * 60 * 1000

type ToolDef = { name: string; description: string; inputSchema: Record<string, unknown> }

const str = (description: string) => ({ type: 'string', description })

export const TOOLS: ToolDef[] = [
  {
    name: 'fleet_list',
    description: 'List every live Claude session with its card: the digest (who needs the person, who works, who idles) and a table of names, ids, kinds and folders. Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'fleet_send',
    description: 'Send a message or task to another session (exact name or id from fleet_list). The person confirms each send.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id'), text: str('The message') }, required: ['target', 'text'] },
  },
  {
    name: 'fleet_start',
    description:
      'Start a background session in a folder with a short title (its name) and a first prompt. If the folder already has a live session and is a git repo, it tells you to ask the person: share the folder, or a new worktree; call again with place. The person confirms.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: str('Absolute path or ~/…'),
        title: str('Session name, max 40 chars'),
        prompt: str('First prompt for the new session'),
        place: { type: 'string', enum: ['share', 'worktree'] },
      },
      required: ['folder', 'title', 'prompt'],
    },
  },
  {
    name: 'fleet_stop',
    description: 'Stop and remove a background session (its conversation stays on disk). Refuses when its worktree has work that would be lost. Always confirmed.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id') }, required: ['target'] },
  },
  {
    name: 'fleet_rename',
    description: 'Change the name the fleet shows for a session (its own name changes only if the person /renames inside it). Confirmed.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id'), name: str('New name, max 40 chars') }, required: ['target', 'name'] },
  },
  {
    name: 'fleet_handoff',
    description:
      'Hand work from one session to another. action "request": ask the source session for a brief (it arrives here as a message). Show the brief to the person, let them edit and approve it, then action "deliver" with the brief and either target (a live session) or folder + title (a new one). Confirmed; saved to handoffs/.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['request', 'deliver'] },
        source: str('request: exact session name or id'),
        brief: str('deliver: the approved brief'),
        target: str('deliver: exact name or id of a live session'),
        folder: str('deliver: folder for a new session'),
        title: str('deliver: name for a new session'),
      },
      required: ['action'],
    },
  },
  {
    name: 'fleet_migrate',
    description:
      'Move interactive sessions (Terminal windows) to background sessions, history kept. action "list": each session with a proposed name, plus stale background sessions. Then per session: agree the name, the person closes its window, action "run" with sessionId and name. Confirmed.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['list', 'run'] }, sessionId: str('run: full session id from list'), name: str('run: the agreed name') },
      required: ['action'],
    },
  },
]

const toolName = (name: string): string => `mcp__fleet__${name}`
const TOOL_NAMES = new Set(TOOLS.map(t => toolName(t.name)))

/** Bash lines that would start, stop or remove sessions behind the policy layer's back. */
export const SESSION_CONTROL = /(^|[\s;&|(`$/])claude(?![\w.-])[^\n;&|]*?(\s--bg\b|\s--background\b|\s(stop|rm|respawn|kill)\b)/

let brain: Brain | null = null
let lastDigestAt = 0
let lastGcAt = 0

export const isBrain = (): boolean => brain !== null

async function refresh($: EngineInterface): Promise<void> {
  if (brain === null) return
  const rows = await fleetRows($, brain)
  const group = await read($, groupRef)
  const nowMs = await $.clock.now()
  await update($, rowsRef, () => paneRows(rows, group ?? 'status', nowMs))
  await update($, headerRef, () => paneHeader(rows))
  if (nowMs - lastGcAt > GC_EVERY_MS) {
    lastGcAt = nowMs
    await collectGarbage($).catch(() => 0)
  }
}

async function runTool($: EngineInterface, b: Brain, tool: string, input: Record<string, unknown>): Promise<string> {
  const s = (key: string): string => (typeof input[key] === 'string' ? (input[key] as string) : '')
  switch (tool) {
    case 'fleet_list':
      return list($, b)
    case 'fleet_send':
      return send($, b, s('target'), s('text'))
    case 'fleet_start': {
      const place = s('place')
      return start($, b, {
        folder: s('folder'),
        title: s('title'),
        prompt: s('prompt'),
        ...(place === 'share' || place === 'worktree' ? { place } : {}),
      })
    }
    case 'fleet_stop':
      return stop($, b, s('target'))
    case 'fleet_rename':
      return rename($, b, s('target'), s('name'))
    case 'fleet_handoff':
      if (s('action') === 'request') return handoffRequest($, b, s('source'))
      return handoffDeliver($, b, {
        brief: s('brief'),
        ...(s('target') === '' ? {} : { target: s('target') }),
        ...(s('folder') === '' ? {} : { folder: s('folder') }),
        ...(s('title') === '' ? {} : { title: s('title') }),
      })
    case 'fleet_migrate':
      return s('action') === 'run' ? migrateRun($, b, s('sessionId'), s('name')) : migrateList($, b)
    default:
      return `unknown fleet tool ${tool}`
  }
}

async function openSession($: EngineInterface, row: PaneRow): Promise<void> {
  if (row.kind === 'interactive') {
    $.ui.toast(`"${row.name}" runs in its own Terminal window: switch to that window.`)
    return
  }
  try {
    // Hands the terminal to `claude attach` (DECISIONS S5); back here when it detaches.
    const r = await $.process.run(['claude', 'attach', row.shortId], { terminal: true })
    if (r.exitCode === 0) return
  } catch {
    // no terminal to hand over (an attached background brain, a remote surface): copy instead
  }
  const copied = await $.ui.copy({ text: `claude attach ${row.shortId}` })
  $.ui.toast(
    copied.isCopied
      ? `Copied "claude attach ${row.shortId}". Press ← and pick "${row.name}", or paste it in a shell.`
      : `Run: claude attach ${row.shortId} (or press ← and pick "${row.name}")`,
    { timeoutMs: 8000 },
  )
}

async function fill($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

/** Brain mode on or off for this session; in brain mode, its tools, command, pane and refresh timer. */
export async function brainStart($: EngineInterface): Promise<void> {
  brain = await detectBrain($).catch(() => null)
  if (brain === null) return
  for (const t of TOOLS) await $.tool.register({ ...t, isDeferred: false })
  await $.command.register({ name: 'fleet', description: 'The fleet pane (args: digest | gc)', argumentHint: '[digest | gc]' })
  await refresh($).catch(() => undefined)
  // Every 5 s, only while the pane is open: each refresh runs `claude agents --json`.
  $.clock.every(5000, async () => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) await refresh($).catch(() => undefined)
  })
  // Opened unasked only where the window is wide enough; /fleet opens it at any width.
  void $.ui.open({ id: PANE, title: 'Fleet' })
}

export type ToolAnswer = { result: string } | { deny: string }

/**
 * In the brain: serves the fleet_* tools, and refuses the model's direct session control (SPEC §6.2): SendMessage
 * and `claude --bg/stop/rm/…` on the shell. fleet's own sends (origin `fleet`) pass. Undefined: not the brain's.
 */
export async function brainToolCall(
  $: EngineInterface,
  e: { tool: string; command?: unknown },
  input: Record<string, unknown>,
  origin: string,
): Promise<ToolAnswer | undefined> {
  if (brain === null) return undefined
  if (TOOL_NAMES.has(e.tool)) {
    const result = await runTool($, brain, e.tool.replace('mcp__fleet__', ''), input)
    void refresh($).catch(() => undefined)
    return { result }
  }
  if (origin !== 'engine') return undefined
  if (e.tool === 'SendMessage') return { deny: 'In the brain, send with fleet_send (it confirms and logs each message).' }
  if (e.tool === 'Bash' && typeof e.command === 'string' && SESSION_CONTROL.test(e.command)) {
    return { deny: 'In the brain, start and stop sessions with fleet_start / fleet_stop (confirmed and logged), not claude on the shell.' }
  }
  return undefined
}

/** In the brain, the digest rides on the first prompt after 10 minutes away. */
export async function brainContext($: EngineInterface): Promise<string | null> {
  const nowMs = await $.clock.now()
  if (brain === null || nowMs - lastDigestAt < DIGEST_AGAIN_MS) return null
  lastDigestAt = nowMs
  return `[fleet] Current fleet digest. Show it to the person first if they just came back:\n${await digestText($, brain)}`
}

/** The brain's hooks on events nothing else in fleet hooks: attach, /fleet, the pane. */
export function registerBrain(on: On): void {
  // The digest (SPEC flow 1): when a client attaches, and with the first prompt after 10 minutes away.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    if (brain !== null) {
      $.ui.log(await digestText($, brain))
      lastDigestAt = await $.clock.now()
    }
    return r
  })

  on('command.run', { command: 'fleet' }, async ($, e) => {
    if (brain === null) return { text: 'fleet: this is not the brain session (no .fleet-brain in this folder).' }
    const arg = e.args.trim()
    if (arg === 'gc') return { text: `Removed ${await collectGarbage($)} stale card(s).` }
    const text = await digestText($, brain)
    lastDigestAt = await $.clock.now()
    if (arg !== 'digest') {
      await refresh($).catch(() => undefined)
      await $.ui.open({ id: PANE, title: 'Fleet', focus: true })
    }
    return { text }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const rows = (await read($, rowsRef)) ?? []
    const header = (await read($, headerRef)) ?? 'Fleet'
    const group = (await read($, groupRef)) ?? 'status'
    const width = Math.max(40, (e.props.bodyColumns ?? 80) - 2)
    const groups = [...new Set(rows.map(r => r.group))]

    return (
      <Box flexDirection="column">
        <Box>
          <Text bold>{clip(header, width - 34)}</Text>
          <Button key="new" label="New" onPress={() => fill($, 'Start a session in ~/ about ')} />
          <Button
            key="group"
            label={`Group: ${group}`}
            onPress={async () => {
              await update($, groupRef, g => (g === 'project' ? 'status' : 'project'))
              await refresh($)
            }}
          />
        </Box>
        {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
        {groups.map(label => (
          <Box key={`group-${label}`} flexDirection="column" marginTop={1}>
            <Text bold dimColor>
              {clip(label, width)}
            </Text>
            {rows
              .filter(r => r.group === label)
              .map(r => (
                <Box key={`row-${r.sessionId}`} flexDirection="column">
                  <Text>
                    <Text color={r.needsReason === 'permission' || r.needsReason === 'error' ? 'red' : r.needsReason !== null ? 'yellow' : undefined} bold>
                      {clip(r.name, Math.max(10, width - r.status.length - 3))}
                    </Text>
                    <Text dimColor> {r.status}</Text>
                  </Text>
                  <Text dimColor>  {clip(r.line, width - 2)}</Text>
                  <Box>
                    <Button key={`open-${r.sessionId}`} label="Open" variant="primary" onPress={() => openSession($, r)} />
                    <Button key={`msg-${r.sessionId}`} label="Message" onPress={() => fill($, `Tell "${r.name}": `)} />
                    <Button key={`hand-${r.sessionId}`} label="Hand off" onPress={() => fill($, `Hand off from "${r.name}" to `)} />
                    <Button key={`ren-${r.sessionId}`} label="Rename" onPress={() => fill($, `Rename "${r.name}" to `)} />
                    <Button key={`stop-${r.sessionId}`} label="Stop" onPress={() => fill($, `Stop "${r.name}"`)} />
                  </Box>
                </Box>
              ))}
          </Box>
        ))}
      </Box>
    )
  })
}
