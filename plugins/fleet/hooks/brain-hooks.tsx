// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Card, PaneRow } from '../types'
import { clip } from './card'
import {
  collectGarbage,
  detectBrain,
  digestView,
  fleetRows,
  handoffDeliver,
  handoffRequest,
  listView,
  markSeen,
  migrateList,
  migrateRun,
  newSessionPrompt,
  removeStopped,
  rename,
  send,
  start,
  stop,
  type Brain,
} from './brain'
import { paneHeader, paneRows, selfLine } from './fleet'
import {
  ACTION_PENDING, BAR_BORDER, BAR_CHROME, BUTTON_GAP, DISMISS, REACH_NOTE_MS, REMOVE, REVIEW_HINT, SCROLL_MARKS,
  STOP_GAP, STOPPED_STYLE, WANTED_COLUMNS, WINDOW_NOTE, actionNote, actionsFor, barHeight, barLayout, barTail,
  barText, barTitle, contentWidth, disabledActions, ensureVisible, headerLayout, headerRows, itemHeight, listItems,
  maxOffset, nextSelection, openHint, primaryAction, reachNote, removeLabel, removeStoppedLabel, resultLabel, rowHead,
  scrollStep, selectedRow, wantedRows, windowCount, wrapText,
} from './pane'

export const PANE = 'fleet'
const rowsRef = { plugin: 'fleet', key: 'rows' } as const
const headerRef = { plugin: 'fleet', key: 'header' } as const
const groupRef = { plugin: 'fleet', key: 'group' } as const
const selectedRef = { plugin: 'fleet', key: 'selected' } as const
const selfRef = { plugin: 'fleet', key: 'self' } as const
const listOffsetRef = { plugin: 'fleet', key: 'listOffset' } as const
const reachRef = { plugin: 'fleet', key: 'reach' } as const
const canSwitchRef = { plugin: 'fleet', key: 'canSwitch' } as const
const actionRef = { plugin: 'fleet', key: 'action' } as const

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
        folder: str('Absolute path, ~/… or an @ mention as the person typed it (@/Users/me/php/redcap)'),
        title: str('Session name, max 40 chars'),
        prompt: str('First prompt for the new session'),
        place: { type: 'string', enum: ['share', 'worktree'] },
      },
      required: ['folder', 'title', 'prompt'],
    },
  },
  {
    name: 'fleet_stop',
    description:
      'Remove a background session from the fleet: stops it if it runs, then removes it (its conversation stays on disk). Works on stopped sessions too. (The pane\'s Remove button runs this itself, with its own confirmation.) Refuses when its worktree has work that would be lost. Always confirmed.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id') }, required: ['target'] },
  },
  {
    name: 'fleet_remove_stopped',
    description:
      'Remove every stopped or finished background session from the fleet in one go, after ONE confirmation that names them all. Never touches working, waiting (needs-you) or interactive sessions; skips any whose worktree has unsaved work and names it. Call it only when the person asks in words; the pane\'s "Remove stopped (N)" button runs it itself. Each removal is logged.',
    inputSchema: { type: 'object', properties: {} },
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
/**
 * The list window as last drawn (item heights, rows it has, the session id of each row item, where it starts), for
 * `ui.scroll`, `ui.focus` and a row's press to move it; null before the first draw.
 */
let listWin: { heights: number[]; avail: number; ids: (string | null)[]; offset: number } | null = null
/**
 * Whether the list window keeps the selected row in view as it draws: from a pick until the person
 * scrolls by hand (so a resize or a re-sort can't leave the selection out of sight, and a scroll isn't undone).
 */
let followSelection = true
let lastDigestAt = 0
/** What the last digest the brain saw was made of (digestFingerprint): an equal one is not sent again on a prompt. */
let lastDigestSeen: string | null = null
let lastGcAt = 0

export const isBrain = (): boolean => brain !== null

async function refresh($: EngineInterface): Promise<void> {
  if (brain === null) return
  const rows = await fleetRows($, brain)
  const group = await read($, groupRef)
  const nowMs = await $.clock.now()
  const drawn = paneRows(rows, group ?? 'status', nowMs)
  await update($, rowsRef, () => drawn)
  await update($, headerRef, () => paneHeader(rows))
  const own = (await $.store.get(`card:${brain.selfId}`).catch(() => undefined)) as Card | undefined
  const self = selfLine(own?.v === 1 ? own : null, nowMs)
  if ((await read($, selfRef)) !== self) await update($, selfRef, () => self)
  const selected = await read($, selectedRef)
  const next = nextSelection(drawn, selected)
  if (next !== undefined && next !== selected) await update($, selectedRef, () => next)
  if (nowMs - lastGcAt > GC_EVERY_MS) {
    lastGcAt = nowMs
    await collectGarbage($).catch(() => 0)
  }
}

async function runTool($: EngineInterface, b: Brain, tool: string, input: Record<string, unknown>): Promise<string> {
  const s = (key: string): string => (typeof input[key] === 'string' ? (input[key] as string) : '')
  switch (tool) {
    case 'fleet_list': {
      const v = await listView($, b)
      lastDigestSeen = v.fingerprint
      return v.text
    }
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
    case 'fleet_remove_stopped':
      return removeStopped($, b)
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

/**
 * Switches this terminal to a session (DECISIONS S5): `claude attach` gets the terminal, and the call returns when the
 * person comes back (← then Esc). `attached` only when that ran and exited 0; otherwise the command is copied and the
 * bar says so (reachNote), once: no toast.
 */
async function reachSession($: EngineInterface, row: PaneRow, stays = false): Promise<'attached' | 'window' | 'not-attached'> {
  // What the bar says instead, when this terminal can't switch.
  const note = async (kind: 'copied' | 'run' | 'window') => {
    const at = await $.clock.now()
    await update($, reachRef, () => ({ sessionId: row.sessionId, text: reachNote({ kind, shortId: row.shortId, stays }), at }))
  }
  await update($, reachRef, () => null)
  // No toast: the bar says it, once, where the person is looking.
  if (row.kind === 'interactive') {
    await note('window')
    return 'window'
  }
  try {
    // The host hands over the terminal only in an interactive session on this machine; an attached background brain
    // (the person's) has none, and no other way to switch exists, so it copies the command instead.
    const r = await $.process.run(['claude', 'attach', row.shortId], { terminal: true })
    if (r.exitCode === 0) {
      await update($, canSwitchRef, () => true)
      return 'attached'
    }
  } catch {
    // no terminal to hand over (an attached background brain, a remote surface): copy instead, and say so from now on
    await update($, canSwitchRef, () => false)
  }
  const copied = await $.ui.copy({ text: `claude attach ${row.shortId}` }).catch(() => ({ isCopied: false }))
  await note(copied.isCopied ? 'copied' : 'run')
  return 'not-attached'
}

/** A click's removal in flight: a second click while its dialog is open does nothing (one dialog at a time). */
let paneActing = false

/**
 * A click on Remove or Remove stopped (DECISIONS "Remove on click"): runs the removal at once, through the policy and
 * its own confirmation, never just filling the prompt. Not awaited by the press: the dialog waits on the person, and a
 * press has 10 s. The pane says a dialog is open, then what it came to; the transcript gets the same line (not sent to
 * the model). The audit log has it from `act` / `removeStopped`, as for the tools.
 */
function paneAct($: EngineInterface, run: (b: Brain) => Promise<string>): void {
  if (brain === null || paneActing) return
  const b = brain
  paneActing = true
  void (async () => {
    let text: string
    try {
      const at = await $.clock.now()
      await update($, actionRef, () => ({ text: ACTION_PENDING, at, pending: true }))
      text = actionNote(await run(b))
    } catch (err) {
      text = `Failed: ${err instanceof Error ? err.message : String(err)}`
    }
    try {
      const at = await $.clock.now()
      await update($, actionRef, () => ({ text, at, pending: false }))
      $.ui.log(text) // the host already starts the line with "fleet:"
      await refresh($)
    } finally {
      paneActing = false
    }
  })().catch(() => {
    paneActing = false
  })
}

async function openSession($: EngineInterface, row: PaneRow): Promise<void> {
  await reachSession($, row)
}

/**
 * Read, on a finished session: open it here so its whole last reply is on screen, and mark it seen once the person is
 * back. Only after a real attach: one that failed leaves it in Review, and says so.
 */
async function readSession($: EngineInterface, row: PaneRow): Promise<void> {
  const reached = await reachSession($, row, true)
  if (reached !== 'attached' || brain === null) return
  await markSeen($, brain, row.sessionId)
  await refresh($)
}

async function dismissSession($: EngineInterface, row: PaneRow): Promise<void> {
  if (brain !== null) await markSeen($, brain, row.sessionId)
  await refresh($)
}

/** A row picked: select it, and move the list window as little as it takes to show it. */
async function selectRow($: EngineInterface, sessionId: string): Promise<void> {
  await update($, selectedRef, () => sessionId)
  followSelection = true
  const win = listWin
  if (win === null) return
  const o = ensureVisible(win.heights, win.offset, win.ids.indexOf(sessionId), win.avail)
  if (o !== win.offset) await update($, listOffsetRef, () => o)
}

async function fill($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

/** Brain mode on or off for this session; in brain mode, its tools, command, pane and refresh timer. */
export async function brainStart($: EngineInterface): Promise<void> {
  brain = await detectBrain($).catch(() => null)
  if (brain === null) return
  await update($, reachRef, () => null)
  // A background brain (the person's, viewed with `claude attach`) can't hand its terminal to another session: the
  // host does that only in an interactive session on this machine. Its bar says Open copies the command instead.
  const isBackground = (await $.env.get('CLAUDE_CODE_SESSION_KIND').catch(() => undefined)) === 'bg'
  await update($, canSwitchRef, () => !isBackground)
  for (const t of TOOLS) await $.tool.register({ ...t, isDeferred: false })
  await $.command.register({ name: 'fleet', description: 'The fleet pane (args: digest | gc)', argumentHint: '[digest | gc]' })
  await refresh($).catch(() => undefined)
  // Every 5 s, only while the pane is open: each refresh runs `claude agents --json`.
  $.clock.every(5000, async () => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) await refresh($).catch(() => undefined)
  })
  // Opened unasked only where the window is wide enough; /fleet opens it at any width.
  void openPane($, false)
}

/** Opens the pane as tall as its rows want inline, and wide enough docked for the bar on one line (the surface caps both). */
async function openPane($: EngineInterface, focus: boolean) {
  const rows = (await read($, rowsRef)) ?? []
  return $.ui.open({ id: PANE, title: 'Fleet', rows: wantedRows(rows, 80), columns: WANTED_COLUMNS, ...(focus ? { focus: true as const } : {}) })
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

/**
 * In the brain, the digest rides on the first prompt after 10 minutes away, compact (idle sessions as counts), and
 * only when something changed since the last digest the brain saw: a session came or went, or its activity or what it
 * needs of the person changed. Otherwise it would repeat what is already in the conversation.
 */
export async function brainContext($: EngineInterface): Promise<string | null> {
  const nowMs = await $.clock.now()
  if (brain === null || nowMs - lastDigestAt < DIGEST_AGAIN_MS) return null
  lastDigestAt = nowMs
  const v = await digestView($, brain, true)
  if (v.fingerprint === lastDigestSeen) return null
  lastDigestSeen = v.fingerprint
  return `[fleet] Current fleet digest. Show it to the person first if they just came back:\n${v.text}`
}

/** The brain's hooks on events nothing else in fleet hooks: attach, /fleet, the pane. */
export function registerBrain(on: On): void {
  // The digest (SPEC flow 1): when a client attaches, and with the first prompt after 10 minutes away.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    if (brain !== null) {
      const v = await digestView($, brain, true)
      $.ui.log(v.text)
      lastDigestSeen = v.fingerprint
      lastDigestAt = await $.clock.now()
    }
    return r
  })

  on('command.run', { command: 'fleet' }, async ($, e) => {
    if (brain === null) return { text: 'fleet: this is not the brain session (no .fleet-brain in this folder).' }
    const arg = e.args.trim()
    if (arg === 'gc') return { text: `Removed ${await collectGarbage($)} stale card(s).` }
    // The person asked: the whole digest, idle names and all.
    const v = await digestView($, brain)
    const text = v.text
    lastDigestSeen = v.fingerprint
    lastDigestAt = await $.clock.now()
    if (arg !== 'digest') {
      await refresh($).catch(() => undefined)
      await openPane($, true)
    }
    return { text }
  })

  // The pane (SPEC §4, DECISIONS "pane rows"): a list of sessions, and one action bar under it for the selected
  // session, bound to its id. A row's press selects it; never acts.
  // The keyboard ring on a row: keep it and its neighbours in the list window, so the arrows reach every session
  // (a row outside the window isn't drawn, so the ring could not land on it).
  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const answer = await next(e)
    const win = listWin
    const key = e.element ?? ''
    if (win === null || !key.startsWith('row-')) return answer
    const idx = win.ids.indexOf(key.slice('row-'.length))
    if (idx < 0) return answer
    followSelection = false
    let o = win.offset
    for (const i of [idx + 1, idx - 1, idx]) if (i >= 0 && i < win.ids.length) o = ensureVisible(win.heights, o, i, win.avail)
    if (o !== win.offset) await update($, listOffsetRef, () => o)
    return answer
  })

  // The pane keeps its window still and moves its own list window instead, so the header and the bar stay: a wheel tick
  // one item, a page key about a page. Its marks then count sessions, not lines.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const win = listWin
    if (win === null) return next(e)
    followSelection = false
    const o = Math.min(Math.max(0, win.offset + scrollStep(e.by)), maxOffset(win.heights, win.avail))
    if (o !== win.offset) await update($, listOffsetRef, () => o)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const rows = (await read($, rowsRef)) ?? []
    const header = (await read($, headerRef)) ?? 'Fleet'
    const group = (await read($, groupRef)) ?? 'status'
    const self = (await read($, selfRef)) ?? ''
    const target = selectedRow(rows, nextSelection(rows, await read($, selectedRef)))
    const width = contentWidth(e.props.bodyColumns ?? 80)
    const reach = await read($, reachRef)
    const action = await read($, actionRef)
    const canSwitch = (await read($, canSwitchRef)) ?? true
    const nowMs = await $.clock.now()
    // What Open or Read just did instead of switching, for the selected session: shown in its bar, in place of the hint.
    const noteFor = (r: PaneRow) => (reach != null && reach.sessionId === r.sessionId && nowMs - reach.at < REACH_NOTE_MS ? reach.text : '')

    // A card Button keeps its left column for the hover/focus bar, so a row has width - 1 to draw in.
    const rowView = (r: PaneRow, width: number) => {
      const isSelected = target?.sessionId === r.sessionId
      const inner = width - 1
      const head = rowHead(r.name, r.status, inner)
      const detail = head.statusBelow ? `${r.status} · ${r.line}` : r.line
      return (
        <Button
          key={`row-${r.sessionId}`}
          label={`${r.name}: ${r.status}`}
          onPress={() => selectRow($, r.sessionId)}
        >
          <Box flexDirection="column" width={inner}>
            <Box justifyContent="space-between" columnGap={2}>
              <Text bold color={needsColor(r)}>
                {isSelected ? '▶ ' : '  '}
                {head.name}
              </Text>
              {!head.statusBelow &&
                (r.isStopped ? (
                  <Text {...STOPPED_STYLE}>{head.status}</Text>
                ) : (
                  <Text dimColor={!isSelected}>{head.status}</Text>
                ))}
            </Box>
            <Text dimColor={!isSelected}>
              {'    '}
              {clip(detail, inner - 4)}
            </Text>
          </Box>
        </Button>
      )
    }

    const bar = (r: PaneRow | null, width: number) => {
      if (r === null) {
        return (
          <Box key="bar" flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
            <Text dimColor>{clip('No session picked. Click one above, or Tab to it and press Enter.', width - 4)}</Text>
          </Box>
        )
      }
      const isWindow = r.kind === 'interactive'
      const actions = actionsFor(r)
      const layout = barLayout(width, barTail(r, width), actions)
      const press: Record<string, () => Promise<unknown>> = {
        // Not awaited: the attach lasts as long as the person stays there, and the engine gives a press 10 s
        // ("ui.press: fleet did not answer within 10000ms", seen in the rig). The work goes on after the press.
        read: async () => void readSession($, r).catch(() => undefined),
        open: async () => void openSession($, r).catch(() => undefined),
        msg: () => fill($, `Tell "${r.name}": `),
        hand: () => fill($, `Hand off from "${r.name}" to `),
        ren: () => fill($, `Rename "${r.name}" to `),
      }
      const disabled = disabledActions(r)
      const button = (id: string) => {
        const label = actions.find(a => a.id === id)?.label ?? id
        // Same width as the Button it stands for, so the row keeps its layout; nothing to press.
        if (disabled.has(id)) {
          return (
            <Text key={`${id}-${r.sessionId}-off`} dimColor>
              [ {label} ]
            </Text>
          )
        }
        return (
          <Button
            key={`${id}-${r.sessionId}`}
            label={label}
            {...(id === primaryAction(r) ? { variant: 'primary' as const } : {})}
            onPress={press[id] ?? (() => undefined)}
          />
        )
      }
      const tail = isWindow ? (
        <Text key="window-note" dimColor>
          {clip(WINDOW_NOTE, width - BAR_CHROME)}
        </Text>
      ) : (
        <Button
          key={`${REMOVE.id}-${r.sessionId}`}
          label={removeLabel(r, width)}
          onPress={() => paneAct($, b => stop($, b, r.sessionId, { alwaysAsk: true }))}
        >
          <Text color="error">{removeLabel(r, width)}</Text>
        </Button>
      )
      const isReview = r.needsReason === 'finished'
      const title = barTitle(r, isReview ? width - DISMISS.label.length - 2 : width)
      const titleLine = (
        <Text>
          <Text bold color={needsColor(r)}>
            ▶ {title.name}
          </Text>
          {title.suffix !== '' && <Text dimColor> {title.suffix}</Text>}
        </Text>
      )
      return (
        <Box key="bar" flexDirection="column" borderStyle="round" borderColor={BAR_BORDER} paddingX={1}>
          {isReview ? (
            <Box key="bar-title" justifyContent="space-between" columnGap={2}>
              {titleLine}
              <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={() => dismissSession($, r)} />
            </Box>
          ) : (
            titleLine
          )}
          {barText(r) !== '' && (
            <Box key="result" flexDirection="column">
              {wrapText(barText(r), width - BAR_CHROME).map((line, i) => (
                <Text key={`result-${i}`}>{line}</Text>
              ))}
            </Box>
          )}
          {noteFor(r) === '' ? (
            <Text dimColor>{openHint(r, width - BAR_CHROME, canSwitch)}</Text>
          ) : (
            <Box key="reach" flexDirection="column">
              {wrapText(noteFor(r), width - BAR_CHROME, 2).map((line, i) => (
                <Text key={`reach-${i}`} color="warning">
                  {line}
                </Text>
              ))}
            </Box>
          )}
          {layout.lines.map((ids, i) => {
            const line = (
              <Box key={`bar-line-${i}`} columnGap={layout.gap}>
                {ids.map(button)}
              </Box>
            )
            if (i < layout.lines.length - 1 || layout.stopOwnLine) return line
            return (
              <Box key={`bar-last-${i}`} justifyContent="space-between" columnGap={STOP_GAP}>
                {line}
                {tail}
              </Box>
            )
          })}
          {layout.stopOwnLine && (
            <Box key="bar-stop" justifyContent="flex-end">
              {tail}
            </Box>
          )}
        </Box>
      )
    }

    // "Remove stopped (N)": red, set apart after the others, on its own line when the pane is too narrow for both.
    const removable = rows.filter(r => r.isRemovable === true).length
    const headerView = (width: number) => {
      const hl = headerLayout(header.length, width, removable)
      const stoppedLabel = removeStoppedLabel(removable, width)
      const removeButton =
        removable === 0 ? null : (
          <Button key="remove-stopped" label={stoppedLabel} onPress={() => paneAct($, b => removeStopped($, b))}>
            <Text color="error">{stoppedLabel}</Text>
          </Button>
        )
      return (
        <Box key="header" flexDirection={hl.inline ? 'row' : 'column'} justifyContent="space-between" columnGap={2}>
          <Text bold>{clip(header, width)}</Text>
          <Box flexDirection={hl.removeOwnLine ? 'column' : 'row'} columnGap={STOP_GAP}>
            <Box columnGap={BUTTON_GAP}>
              <Button key="new" label="New" onPress={() => fill($, newSessionPrompt(brain?.newFolder ?? '~'))} />
              <Button
                key="group"
                label={`Group: ${group}`}
                onPress={async () => {
                  await update($, groupRef, g => (g === 'project' ? 'status' : 'project'))
                  await refresh($)
                }}
              />
            </Box>
            {removeButton}
          </Box>
        </Box>
      )
    }
    // What a click on Remove or Remove stopped came to, under the header: open dialog (yellow), removed (green), or
    // cancelled / refused / failed (yellow), for a few minutes.
    const actionLines = (width: number): string[] =>
      action != null && (action.pending || nowMs - action.at < REACH_NOTE_MS) ? wrapText(action.text, width, 3) : []
    const actionView = (width: number) => {
      const lines = actionLines(width)
      if (lines.length === 0 || action == null) return null
      const color = !action.pending && action.text.startsWith('Removed') ? 'success' : 'warning'
      return (
        <Box key="action" flexDirection="column">
          {lines.map((line, i) => (
            <Text key={`action-${i}`} color={color}>
              {line}
            </Text>
          ))}
        </Box>
      )
    }
    const selfView = (width: number) =>
      self !== '' && (
        <Box key="self" borderStyle="round" borderColor="warning" paddingX={1}>
          <Text bold color="warning">
            {clip(self, width - 4)}
          </Text>
        </Box>
      )
    // A window of the list, moved by ui.scroll and by picking a row, so the header and the bar never move.
    const listWindow = async (width: number, avail: number) => {
      const items = listItems(rows)
      const heights = items.map(itemHeight)
      const fit = Math.max(3, avail - SCROLL_MARKS)
      const stored = Math.min(Math.max(0, (await read($, listOffsetRef)) ?? 0), maxOffset(heights, fit))
      const selectedIdx = target === null ? -1 : items.findIndex(i => i.kind === 'row' && i.row.sessionId === target.sessionId)
      const offset = followSelection ? ensureVisible(heights, stored, selectedIdx, fit) : stored
      const n = windowCount(heights, offset, fit)
      listWin = { heights, avail: fit, ids: items.map(i => (i.kind === 'row' ? i.row.sessionId : null)), offset }
      const sessions = (from: number, to: number) => items.slice(from, to).filter(i => i.kind === 'row').length
      const above = sessions(0, offset)
      const below = sessions(offset + n, items.length)
      return (
        <Box key="list" flexDirection="column">
          {/* An empty mark keeps its row as a Box: a Text space drew one cell of the pane's background. */}
          {above > 0 ? <Text dimColor>{`↑ ${above} more`}</Text> : <Box key="above" height={1} />}
          {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
          {items.slice(offset, offset + n).map(item =>
            item.kind === 'group' ? (
              <Box key={`group-${item.label}`} marginTop={1}>
                <Text bold dimColor>
                  {clip(`${item.label} · ${item.count}${item.label === 'Review' ? ` · ${REVIEW_HINT}` : ''}`, width)}
                </Text>
              </Box>
            ) : (
              <Box key={`item-${item.row.sessionId}`} marginTop={item.first ? 0 : 1}>
                {rowView(item.row, width)}
              </Box>
            ),
          )}
          {below > 0 ? <Text dimColor>{`↓ ${below} more`}</Text> : <Box key="below" height={1} />}
        </Box>
      )
    }

    // Its marks count sessions (a scrolling Box's own mark counts lines); it gets the rows the header and the bar leave.
    const bodyRows = e.props.scroll?.bodyRows ?? 40
    const note = target === null ? '' : noteFor(target)
    const noteLines = note === '' ? 1 : wrapText(note, width - BAR_CHROME, 2).length
    const used = headerRows(headerLayout(header.length, width, removable)) + actionLines(width).length + (self === '' ? 0 : 3) + (rows.length > 0 ? barHeight(target, width, noteLines) : 0)
    return (
      <Box flexDirection="column" width={width}>
        {headerView(width)}
        {actionView(width)}
        {selfView(width)}
        {await listWindow(width, bodyRows - used)}
        {rows.length > 0 && bar(target, width)}
      </Box>
    )
  })
}

/** A name's color: red when it blocks on you (permission, error), yellow for a question, blue for a finish to review. */
function needsColor(r: PaneRow): 'error' | 'warning' | 'suggestion' | undefined {
  if (r.needsReason === 'permission' || r.needsReason === 'error') return 'error'
  if (r.needsReason === 'finished') return 'suggestion' // done, to review: not an alarm
  return r.needsReason === null ? undefined : 'warning'
}
