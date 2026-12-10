// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On, SessionMessage } from 'claude-code'

import type { Card, PaneRow } from '../types'
import { cellWidth, clip } from './card'
import {
  collectGarbage,
  detectBrain,
  digestText,
  fleetRows,
  handoffDeliver,
  handoffRequest,
  list,
  markSeen,
  unmarkSeen,
  migrateList,
  migrateRun,
  rename,
  send,
  listAgents,
  start,
  stop,
  type Brain,
} from './brain'
import { paneHeader, paneRows, resolveTarget, selfLine } from './fleet'
import { BAR_BORDER, BAR_CHROME, barNoteLines, barTextLines, BUTTON_GAP, buttonWidth, fillNote, fitParts, HOTKEYS, SHORT_NOTE_MS, keysHint, NEXT_KEY, nextControl, nextInQueue, oneLine, queuePos, DISMISS, FOCUS_GAP, PREVIEW_HEADING, PREVIEW_LABEL, REACH_NOTE_MS, ensureVisible, focusLayout, headerRows, listItems, listWindow, maxOffset, planDock, previewLines, previewRows, reachNote, rowLines, scrollStep, sizeItems, windowSessions, STOPPED_STYLE, disabledActions, STOP, STOP_GAP, WINDOW_NOTE, actionsFor, barLayout, barTail, barTitle, contentWidth, nextSelection, openHint, primaryAction, rowHead, selectedRow, WANTED_COLUMNS, wantedRows, type Density, type HeaderButtons, type Sized } from './pane'
import { emptyThread, envelopeSender, filterLine, isOwnPrompt, isShown, parseThread, senderId, SHOW_ALL, tagTurn, type Sender, type Thread } from './thread'

export const PANE = 'fleet'
const rowsRef = { plugin: 'fleet', key: 'rows' } as const
const headerRef = { plugin: 'fleet', key: 'header' } as const
const groupRef = { plugin: 'fleet', key: 'group' } as const
const selectedRef = { plugin: 'fleet', key: 'selected' } as const
const selfRef = { plugin: 'fleet', key: 'self' } as const
const focusOffsetRef = { plugin: 'fleet', key: 'focusOffset' } as const
const filterRef = { plugin: 'fleet', key: 'filter' } as const
const threadVersionRef = { plugin: 'fleet', key: 'threadVersion' } as const
const reachRef = { plugin: 'fleet', key: 'reach' } as const
const canSwitchRef = { plugin: 'fleet', key: 'canSwitch' } as const
const NO_FILTER = { sessionId: '', elsewhere: 0 }
/** The filtered session's row mark (DECISIONS "Filter"): one cell in every terminal font, unlike ▶ the selection. */
export const FILTER_MARK = '\u00bb '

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
/**
 * The list window as last drawn, docked or in the focus view (item heights, rows it has, the session id of each row
 * item, where it starts), for `ui.scroll`, `ui.focus` and a row's press to move it; null before the first draw.
 */
let listWin: { sized: Sized[]; avail: number; ids: (string | null)[]; offset: number } | null = null
/**
 * The brain's conversation by session (thread.ts, DECISIONS "Filter"): the tagged rows, kept in the store under the
 * brain's id (ids only), and the same as a map for the transcript rows' lookups.
 */
let thread: Thread = emptyThread()
let tagMap = new Map<string, readonly string[]>()
/** The sessions each turn in flight is about, by turn id; the one running now. */
const turnIds = new Map<string, Set<string>>()
let runningTurn: string | null = null
/** A peer's name, as its messages' rows show it, to its session id (from their envelopes); lowercased. */
const peerIds = new Map<string, string>()
/** The newest conversation row already tagged or passed over: a finished turn's rows are the ones after it. */
let lastRow: string | null = null
/**
 * Whether the focus view's list window keeps the selected row in view as it draws: from a pick until the person
 * scrolls by hand (so a resize or a re-sort can't leave the selection out of sight, and a scroll isn't undone).
 */
/** Whether the pane's last draw showed every session (no ↑ or ↓ more, no stepper): then /fleet needn't print them. */
let lastDrawShowedAll = false
let followSelection = true
let lastDigestAt = 0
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
  // No toast: the bar says it, once, where the person is looking (a toast also hid under the focus view).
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
  if (brain !== null && (await markSeen($, brain, row.sessionId))) {
    // A stray Dismiss drops a result unread: for a moment the bar offers it back (docs/ux/actions.md §4).
    const at = await $.clock.now()
    await update($, reachRef, () => ({ sessionId: row.sessionId, text: 'Dismissed: it left Review.', at, ms: SHORT_NOTE_MS, undo: 'dismiss' as const }))
  }
  await refresh($)
}

async function undoDismiss($: EngineInterface, sessionId: string): Promise<void> {
  await unmarkSeen($, sessionId)
  await update($, reachRef, () => null)
  await refresh($)
}

/** A row picked: select it, and move the list window as little as it takes to show it. */
async function selectRow($: EngineInterface, sessionId: string): Promise<void> {
  await update($, selectedRef, () => sessionId)
  followSelection = true
  const win = listWin
  if (win === null) return
  const o = ensureVisible(win.sized, win.offset, win.ids.indexOf(sessionId), win.avail)
  if (o !== win.offset) await update($, focusOffsetRef, () => o)
}

/** [ Next ] (n): the next session that needs you, then what waits for review, by id in the list's order. Selects only. */
async function selectNext($: EngineInterface): Promise<void> {
  const rows = (await read($, rowsRef)) ?? []
  const next = nextInQueue(rows, nextSelection(rows, await read($, selectedRef)))
  if (next !== null) await selectRow($, next.sessionId)
}

/**
 * The stepper's [ < ] and [ > ] (a pane too short for its list, DECISIONS "Height budget"): the previous or next
 * session in the list's order, by id, wrapping round. Selects only, as a row press in the focus view does.
 */
async function stepSelection($: EngineInterface, delta: number): Promise<void> {
  const rows = (await read($, rowsRef)) ?? []
  if (rows.length === 0) return
  const selected = nextSelection(rows, await read($, selectedRef))
  const idx = rows.findIndex(r => r.sessionId === selected)
  const next = idx < 0 ? (delta > 0 ? 0 : rows.length - 1) : (idx + delta + rows.length) % rows.length
  const id = rows[next]?.sessionId
  if (id !== undefined) await selectRow($, id)
}

/**
 * A row's press in the docked pane (a click, or Enter on it): select it and filter the brain's conversation to it, or,
 * on the session already filtered, show everything again (DECISIONS "Filter").
 */
async function pressRow($: EngineInterface, sessionId: string): Promise<void> {
  await selectRow($, sessionId)
  await update($, filterRef, f => (f?.sessionId === sessionId ? NO_FILTER : { sessionId, elsewhere: 0 }))
  await keepRing($, sessionId)
}

async function showAll($: EngineInterface): Promise<void> {
  const was = (await read($, filterRef))?.sessionId ?? ''
  await update($, filterRef, () => NO_FILTER)
  if (was !== '') await keepRing($, was)
}

/**
 * Keeps the keyboard ring on that session's row: [ Show all ] comes and goes above the rows, and the ring would land on
 * the row beside it (seen in the rig: a second Enter filtered the neighbour). Refused, harmlessly, when the pane doesn't
 * hold the keys (a click from the prompt). Not awaited: a press answers at once.
 */
async function keepRing($: EngineInterface, sessionId: string): Promise<void> {
  // After the redraw that adds or drops the button: moved before it, the ring shifted again as it drew.
  void $.clock
    .sleep(RING_AFTER_MS)
    .then(() => $.ui.focus({ requestId: PANE, key: `row-${sessionId}` }))
    .catch(() => undefined)
}
const RING_AFTER_MS = 150

// --- the brain's conversation by session (thread.ts) ----------------------------------------------------------------

type Messages = SessionMessage[]

/**
 * The conversation's rows after `after` (all since the last tagged turn), else its last 200: a row left behind by a
 * compaction or a rewind is refused, and the newest then stand for the turn.
 */
async function conversationRows($: EngineInterface, after: string | null): Promise<Messages> {
  const read = async (q: { after: string } | { last: number }): Promise<Messages | null> => {
    const r = await $.session.messages(q).catch(() => null)
    return Array.isArray(r) ? (r as Messages) : null
  }
  return (after === null ? null : await read({ after })) ?? (await read({ last: 200 })) ?? []
}

const threadKey = (b: Brain): string => `thread:${b.selfId}`

function setThread(t: Thread): void {
  thread = t
  tagMap = new Map(t.tags)
}

/** Who sent a peer message: by its socket's pid among live agents, else by name; null when neither finds one. */
async function senderOf($: EngineInterface, sender: Sender): Promise<string | null> {
  if (brain === null) return null
  const [agents, rows] = await Promise.all([listAgents($).catch(() => []), fleetRows($, brain).catch(() => [])])
  const id = senderId(sender, agents, rows)
  if (id !== null && sender.name !== '') peerIds.set(sender.name.trim().toLowerCase(), id)
  return id
}

/** A peer's message row, by the name it shows: the sender its envelope named, else the one session so named. */
async function peerRowId($: EngineInterface, name: string): Promise<string | null> {
  return peerIds.get(name.trim().toLowerCase()) ?? (await read($, rowsRef) ?? []).find(r => r.name.trim().toLowerCase() === name.trim().toLowerCase())?.sessionId ?? null
}

/** A fleet tool's call joins the running turn to the sessions it names (target, source). */
async function noteTargets($: EngineInterface, b: Brain, input: Record<string, unknown>): Promise<void> {
  const ids = runningTurn === null ? undefined : turnIds.get(runningTurn)
  if (ids === undefined) return
  const named = ['target', 'source'].map(k => input[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '')
  if (named.length === 0) return
  const rows = await fleetRows($, b)
  for (const q of named) {
    const found = resolveTarget(rows, q)
    if ('row' in found) ids.add(found.row.sessionId)
  }
}

/** A turn starts: what it is about, from its first text (a peer's envelope; the person's prompt joins the filter). */
async function turnStarted($: EngineInterface, turnId: string, text: string): Promise<void> {
  const ids = new Set<string>()
  turnIds.set(turnId, ids)
  runningTurn = turnId
  const sender = envelopeSender(text)
  const filter = (await read($, filterRef))?.sessionId ?? ''
  if (sender !== null) {
    const id = await senderOf($, sender)
    if (id !== null) ids.add(id)
  } else if (filter !== '' && isOwnPrompt(text)) ids.add(filter)
  // Rows of this turn may have drawn before its sessions were known (the sender resolves after a `claude agents`).
  if (filter !== '' && ids.has(filter)) await update($, threadVersionRef, v => (v ?? 0) + 1)
}

/** A peer's message delivered into a running turn: that turn is about its sender too. */
async function deliveredInto($: EngineInterface, turnId: string, text: string): Promise<void> {
  const sender = envelopeSender(text)
  if (sender === null) return
  const id = await senderOf($, sender)
  if (id === null) return
  turnIds.get(turnId)?.add(id)
  if (((await read($, filterRef))?.sessionId ?? '') === id) await update($, threadVersionRef, v => (v ?? 0) + 1)
}

/**
 * A turn ended: its rows (the conversation's rows since the last turn, with their tool calls) are tagged with what it
 * was about, saved, and counted "elsewhere" when the pane filters to another session.
 */
async function turnEnded($: EngineInterface, turnId: string): Promise<void> {
  if (brain === null) return
  const ids = [...(turnIds.get(turnId) ?? [])]
  turnIds.delete(turnId)
  if (runningTurn === turnId) runningTurn = null
  const messages = await conversationRows($, lastRow)
  const rowIds = [turnId]
  for (const m of messages) {
    if (m.uuid !== undefined) rowIds.push(m.uuid)
    for (const t of m.toolUses) rowIds.push(t.tool_use_id)
  }
  lastRow = messages.at(-1)?.uuid ?? lastRow
  if (ids.length === 0) return
  setThread(tagTurn(thread, rowIds, ids))
  await $.store.set(threadKey(brain), thread).catch(() => undefined)
  await update($, threadVersionRef, v => (v ?? 0) + 1)
  const filter = await read($, filterRef)
  if (filter !== undefined && filter.sessionId !== '' && !ids.includes(filter.sessionId)) {
    await update($, filterRef, f => ({ ...(f ?? NO_FILTER), elsewhere: (f?.elsewhere ?? 0) + 1 }))
  }
}

async function fill($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

/**
 * A bar button's fill, for that session by name and id (`"OOM restarts" (1ab7a221)`: the id decides when two share a
 * name), then a short note in the bar that it is in the prompt (docs/ux/actions.md §4). Message keeps what the person
 * had typed: it becomes the message.
 */
async function fillFor($: EngineInterface, r: PaneRow, kind: 'msg' | 'hand' | 'ren' | 'stop'): Promise<void> {
  const who = `"${r.name}" (${r.shortId})`
  const draft = kind === 'msg' ? ((await $.prompt.read().catch(() => null))?.text ?? '').trim() : ''
  const text = { msg: `Tell ${who}: ${draft}`, hand: `Hand off from ${who} to `, ren: `Rename ${who} to `, stop: `Stop ${who}` }[kind]
  await fill($, text)
  const what = { msg: draft === '' ? 'type the message' : 'your message, to send', hand: 'name where it goes', ren: 'type the new name', stop: 'the stop' }[kind]
  const at = await $.clock.now()
  await update($, reachRef, () => ({ sessionId: r.sessionId, text: fillNote(what), at, ms: SHORT_NOTE_MS }))
}

/** Brain mode on or off for this session; in brain mode, its tools, command, pane and refresh timer. */
export async function brainStart($: EngineInterface): Promise<void> {
  brain = await detectBrain($).catch(() => null)
  if (brain === null) return
  setThread(parseThread(await $.store.get(threadKey(brain)).catch(() => undefined)))
  lastRow = (await conversationRows($, null)).at(-1)?.uuid ?? null
  await update($, filterRef, () => NO_FILTER)
  await update($, reachRef, () => null)
  // A background brain (the person's, viewed with `claude attach`) can't hand its terminal to another session: the
  // host does that only in an interactive session on this machine. Its bar says Open copies the command instead.
  const isBackground = (await $.env.get('CLAUDE_CODE_SESSION_KIND').catch(() => undefined)) === 'bg'
  await update($, canSwitchRef, () => !isBackground)
  for (const t of TOOLS) await $.tool.register({ ...t, isDeferred: false })
  await $.command.register({ name: 'fleet', description: 'The fleet pane (args: focus | digest | gc)', argumentHint: '[focus | digest | gc]' })
  await refresh($).catch(() => undefined)
  // Every 5 s, only while the pane is open: each refresh runs `claude agents --json`.
  $.clock.every(5000, async () => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) await refresh($).catch(() => undefined)
  })
  // Opened unasked only where the window is wide enough; /fleet opens it at any width.
  void openPane($, false)
}

/**
 * The focus view: the pane in the whole window, the selected session's preview on the left (DECISIONS "Focus"). Only
 * from the person's own input (the Focus button, /fleet focus). Esc, or starting to type, returns to the brain.
 */
async function openFocus($: EngineInterface) {
  // The host draws its plugin name before the title ("fleet"), so the title only says which view: "fleet · focus".
  return $.ui.open({ id: PANE, title: '\u00b7 focus', placement: 'full', focus: true })
}

/** Opens the pane as tall as its rows want inline, and wide enough docked for the bar on one line (the surface caps both). */
async function openPane($: EngineInterface, focus: boolean) {
  const rows = (await read($, rowsRef)) ?? []
  // Transparent: text sits on the terminal's own background, not a fixed grey that cut the light theme's colours under
  // 3:1 and blanks the pane when the theme and the terminal profile disagree (docs/ux/accessibility.md). A request; the
  // focus view keeps the surface's look (behind it is the conversation).
  return $.ui.open({ id: PANE, title: 'Fleet', rows: wantedRows(rows, 80), columns: WANTED_COLUMNS, backgroundColor: 'transparent', ...(focus ? { focus: true as const } : {}) })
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
    await noteTargets($, brain, input).catch(() => undefined)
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

/** In the brain, a main-loop turn started: what it is about (thread.ts). */
export async function brainTurnStart($: EngineInterface, e: { turnId: string; text: string; agentId?: string }): Promise<void> {
  if (brain !== null && e.agentId === undefined) await turnStarted($, e.turnId, e.text).catch(() => undefined)
}

/**
 * A transcript row drawn in this session: in the brain, shown or hidden by the conversation's filter (thread.ts);
 * elsewhere drawn as the host draws it. register.ts hooks AssistantMessage itself and passes it here.
 */
export function brainRow<E extends { component: string; requestId: string; props: unknown }, R>($: EngineInterface, e: E, draw: () => Promise<R>) {
  return threadRow($, e, draw)
}

/** In the brain, the person attached (`claude attach` to a background brain): the digest, once, in the transcript. */
export async function brainAttach($: EngineInterface): Promise<void> {
  if (brain === null) return
  $.ui.log(await digestText($, brain))
  lastDigestAt = await $.clock.now()
}

/** In the brain, a peer's message delivered into a running turn: that turn is about its sender too. */
export async function brainPromptSubmit($: EngineInterface, e: { turnId?: string; text: string }): Promise<void> {
  if (brain !== null && e.turnId !== undefined) await deliveredInto($, e.turnId, e.text).catch(() => undefined)
}

/** In the brain, a main-loop turn ended: tag its rows with the sessions it was about. */
export async function brainTurnComplete($: EngineInterface, e: { turnId: string; agentId?: string }): Promise<void> {
  if (brain !== null && e.agentId === undefined) await turnEnded($, e.turnId).catch(() => undefined)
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
  on('command.run', { command: 'fleet' }, async ($, e) => {
    if (brain === null) return { text: 'fleet: this is not the brain session (no .fleet-brain in this folder).' }
    const arg = e.args.trim()
    if (arg === 'gc') return { text: `Removed ${await collectGarbage($)} stale card(s).` }
    const text = await digestText($, brain)
    lastDigestAt = await $.clock.now()
    if (arg === 'focus') {
      await refresh($).catch(() => undefined)
      await openFocus($)
      // Once, right after the brain started, the pane stayed docked; the host doesn't say which seat it got. Asking
      // again a moment later is harmless (an open pane is retitled in place). Not reproduced since (0 of 6 tries).
      await $.clock.sleep(300)
      await openFocus($)
      // The surface may not seat it full (seen once right after the brain started, with no way to tell): say so.
      return { text: 'Fleet focus view: pick a session on the right to preview it on the left; Esc returns. If the pane stays docked, press [ Focus ] at its top.' }
    }
    if (arg !== 'digest') {
      await refresh($).catch(() => undefined)
      // Already on screen with every session in it: one line for the person, the digest for the model only
      // (docs/ux/content.md §3). Otherwise (no pane yet, or rows it couldn't show) the whole digest, as before.
      const isShown = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE && p.isShown && p.isPlaced)
      await openPane($, true)
      if (isShown && lastDrawShowedAll) return { text: `${text.split('\n')[0] ?? 'Fleet'} · all in the pane`, context: [text], isTextDisplayOnly: true as const }
    }
    return { text }
  })

  // The brain's conversation by session (DECISIONS "Filter"): each turn of the main loop is tagged with the sessions it
  // is about. Turn ids, not draw order: a queued message's row can draw before the reply to the one ahead of it.
  // turn.start, prompt.submit and turn.complete: register.ts's hooks call brainTurnStart, brainPromptSubmit and
  // brainTurnComplete.

  // While filtered, a transcript row not about that session draws as nothing. Only its id is looked up, never its text.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => threadRow($, e, () => next(e)))
  // AssistantMessage: register.ts hooks it (a reply on screen is also how a session knows it is viewed), through brainRow.
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => threadRow($, e, () => next(e)))
  on('ui.render', { component: 'TurnDuration' }, ($, e, next) => threadRow($, e, () => next(e)))
  on('ui.render', { component: 'CommandOutput' }, ($, e, next) => threadRow($, e, () => next(e)))
  on('ui.render', { component: 'InfoNotice' }, ($, e, next) => threadRow($, e, () => next(e)))
  on('ui.render', { component: 'Welcome' }, ($, e, next) => threadRow($, e, () => next(e)))

  // Esc on the docked pane clears the filter (and, as always, hands the keyboard back to the prompt).
  on('ui.key', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (brain !== null && e.key === 'escape' && ((await read($, filterRef))?.sessionId ?? '') !== '') await showAll($)
    return next(e)
  })

  // The pane (SPEC §4, DECISIONS "pane rows"): a list of sessions, and one action bar under it for the selected
  // session, bound to its id. A row's press selects it (and, docked, filters the conversation to it); never acts.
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
    for (const i of [idx + 1, idx - 1, idx]) if (i >= 0 && i < win.ids.length) o = ensureVisible(win.sized, o, i, win.avail)
    if (o !== win.offset) await update($, focusOffsetRef, () => o)
    return answer
  })

  // The pane keeps its window still and moves its own list window instead (docked and in the focus view, where the
  // preview stays): a wheel tick one item, a page key about a page. Its marks then count sessions, not lines.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const win = listWin
    if (win === null) return next(e)
    followSelection = false
    const o = Math.min(Math.max(0, win.offset + scrollStep(e.by)), maxOffset(win.sized, win.avail))
    if (o !== win.offset) await update($, focusOffsetRef, () => o)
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
    const isFocus = e.props.placement === 'full'
    const groups = [...new Set(rows.map(r => r.group))]
    const filter = (await read($, filterRef)) ?? NO_FILTER
    await read($, threadVersionRef) // the filtered session's count changes as its turns are tagged
    const filtered = rows.find(r => r.sessionId === filter.sessionId) ?? null
    const reach = await read($, reachRef)
    const canSwitch = (await read($, canSwitchRef)) ?? true
    const nowMs = await $.clock.now()
    // What Open or Read just did instead of switching, for the selected session: shown in its bar, in place of the hint.
    const noteFor = (r: PaneRow) => (reach != null && reach.sessionId === r.sessionId && nowMs - reach.at < (reach.ms ?? REACH_NOTE_MS) ? reach.text : '')
    const undoFor = (r: PaneRow) => noteFor(r) !== '' && reach?.undo === 'dismiss'

    // A card Button keeps its left column for the hover/focus bar, so a row has width - 1 to draw in. `lines` 1: one
    // line, `name  summary  status`, when the pane is short of rows (DECISIONS "Height budget"), the names padded to
    // `nameCol` so the summaries line up. Text is cut by whole parts, never to a stub (docs/ux/layout.md §4).
    const rowView = (r: PaneRow, width: number, lines: 1 | 2 = 2, nameCol = 0) => {
      const isSelected = target?.sessionId === r.sessionId
      const isFiltered = filtered?.sessionId === r.sessionId
      const inner = width - 1
      const mark = isFiltered ? <Text color={BAR_BORDER}>{FILTER_MARK}</Text> : isSelected ? <Text>{'▶ '}</Text> : '  '
      // What it needs you for, in bold full-strength text: the cue that doesn't rest on the name's colour (light theme,
      // red-green colour blindness: docs/ux/accessibility.md). The rest stay dim, a quiet one's time a warning.
      const asks = r.needsReason !== null
      const statusView = (text: string) =>
        r.isStopped ? (
          <Text {...STOPPED_STYLE}>{text}</Text>
        ) : (
          <Text bold={asks} dimColor={!isSelected && !r.isQuiet && !asks} {...(r.isQuiet ? { color: 'warning' as const } : {})}>
            {text}
          </Text>
        )
      const button = (child: unknown) => (
        <Button
          key={`row-${r.sessionId}`}
          label={`${r.name}: ${r.status}${isFiltered ? ' (filtered)' : ''}`}
          onPress={() => (isFocus ? selectRow($, r.sessionId) : pressRow($, r.sessionId))}
        >
          {child as never}
        </Button>
      )
      if (lines === 1) {
        const one = oneLine(r, inner, nameCol)
        return button(
          <Box justifyContent="space-between" columnGap={2} width={inner}>
            <Text>
              <Text bold color={needsColor(r)}>
                {mark}
                {one.name}
              </Text>
              {one.summary !== '' && <Text dimColor={!isSelected}>{`  ${one.summary}`}</Text>}
            </Text>
            {one.status !== '' && statusView(one.status)}
          </Box>,
        )
      }
      const head = rowHead(r.name, r.statusFits, inner)
      const detail = fitParts(head.statusBelow ? [r.status, ...r.detail] : r.detail, inner - 4)
      return button(
        <Box flexDirection="column" width={inner}>
          <Box justifyContent="space-between" columnGap={2}>
            <Text bold color={needsColor(r)}>
              {/* The filtered session's own mark, in the accent, wherever the selection is; ▶ is the selection. */}
              {mark}
              {head.name}
            </Text>
            {!head.statusBelow && statusView(head.status)}
          </Box>
          <Text dimColor={!isSelected}>
            {'    '}
            {detail}
          </Text>
        </Box>,
      )
    }

    // `inPreview`: under the focus view's preview, which already names the session: no title line, Dismiss alone.
    // `textLines` and `hint`: what a short pane leaves it (DECISIONS "Height budget"); `stepper`: no list above it, so
    // its title line steps through the sessions.
    type BarOpts = { inPreview?: boolean; textLines?: number; hint?: boolean; stepper?: boolean; listAt?: 'above' | 'right' | 'below' }
    const stepperView = (r: PaneRow | null, width: number) => {
      const idx = r === null ? -1 : rows.findIndex(x => x.sessionId === r.sessionId)
      const count = `${idx < 0 ? '–' : idx + 1} of ${rows.length}`
      const room = width - BAR_CHROME - buttonWidth('<') * 2 - count.length - 4
      return (
        <Box key="bar-stepper" columnGap={1}>
          <Button key="step-prev" label="<" hotkey="<" onPress={() => stepSelection($, -1)} />
          <Text dimColor>{count}</Text>
          <Button key="step-next" label=">" hotkey=">" onPress={() => stepSelection($, 1)} />
          {r === null ? (
            <Text dimColor>{clip(' No session picked', room)}</Text>
          ) : (
            <Text bold color={needsColor(r)}>
              {clip(` ▶ ${r.name}`, room)}
            </Text>
          )}
        </Box>
      )
    }
    const bar = (r: PaneRow | null, width: number, opts: BarOpts = {}) => {
      const inPreview = opts.inPreview === true
      const showHint = opts.hint ?? true
      if (r === null) {
        return (
          <Box key="bar" flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
            {opts.stepper === true ? (
              stepperView(null, width)
            ) : nextInQueue(rows, undefined) === null ? (
              <Text dimColor>{clip(opts.listAt === undefined || opts.listAt === 'above' ? 'No session picked. Click one above, or Tab to it and press Enter.' : `No session picked. Pick one ${opts.listAt === 'right' ? 'on the right' : 'below'}.`, width - 4)}</Text>
            ) : (
              <Box justifyContent="space-between" columnGap={2}>
                <Text dimColor>{clip(`No session picked. Next to handle: ${nextInQueue(rows, undefined)?.name ?? ''}`, width - BAR_CHROME - buttonWidth('Next') - 2)}</Text>
                <Button key="next" label="Next" hotkey={NEXT_KEY} onPress={() => selectNext($)} />
              </Box>
            )}
          </Box>
        )
      }
      const isWindow = r.kind === 'interactive'
      const actions = actionsFor(r)
      const layout = barLayout(width, barTail(r.kind), actions)
      const press: Record<string, () => Promise<unknown>> = {
        // Not awaited: the attach lasts as long as the person stays there, and the engine gives a press 10 s
        // ("ui.press: fleet did not answer within 10000ms", seen in the rig). The work goes on after the press.
        read: async () => void readSession($, r).catch(() => undefined),
        open: async () => void openSession($, r).catch(() => undefined),
        msg: () => fillFor($, r, 'msg'),
        hand: () => fillFor($, r, 'hand'),
        ren: () => fillFor($, r, 'ren'),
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
        const key = HOTKEYS[id]
        const isPrimary = id === primaryAction(r)
        // The hotkey's letter underlined in the label, when it has one (Read takes Open's `o` and shows none).
        const at = key === undefined ? -1 : label.toLowerCase().indexOf(key)
        return (
          <Button
            key={`${id}-${r.sessionId}`}
            label={label}
            {...(key === undefined ? {} : { hotkey: key })}
            {...(isPrimary ? { variant: 'primary' as const } : {})}
            onPress={press[id] ?? (() => undefined)}
          >
            {at < 0 ? undefined : (
              <Text {...(isPrimary ? { color: BAR_BORDER } : {})}>
                {label.slice(0, at)}
                <Text underline>{label.slice(at, at + 1)}</Text>
                {label.slice(at + 1)}
              </Text>
            )}
          </Button>
        )
      }
      const tail = isWindow ? (
        <Text key="window-note" dimColor>
          {clip(WINDOW_NOTE, width - BAR_CHROME)}
        </Text>
      ) : (
        <Button key={`${STOP.id}-${r.sessionId}`} label={STOP.label} onPress={() => fillFor($, r, 'stop')}>
          <Text color="error">{STOP.label}</Text>
        </Button>
      )
      const isReview = r.needsReason === 'finished'
      // The queue on the title line's right: where this one is among what needs you or waits for review, and
      // [ Next ] (n) to go to the next (docs/ux/actions.md §3). Its name first: the title keeps 16 cells or more.
      const q = queuePos(rows, r.sessionId)
      const dismissWidth = isReview ? DISMISS.label.length + 2 : 0
      const next = nextControl(q.pos, q.total, width - BAR_CHROME - dismissWidth - 2 - Math.min(16, r.name.length + 2))
      const nextWidth = !next.show ? 0 : (next.count === '' ? 0 : next.count.length + 3) + buttonWidth('Next') + 2
      const title = barTitle(r, width - dismissWidth - nextWidth)
      const nextView = next.show && (
        <Box key="bar-next" columnGap={1}>
          {next.count !== '' && <Text dimColor>{`${next.count} ·`}</Text>}
          <Button key="next" label="Next" hotkey={NEXT_KEY} onPress={() => selectNext($)} />
        </Box>
      )
      const titleLine = (
        <Box key="bar-title" justifyContent="space-between" columnGap={2}>
          <Text>
            <Text bold color={needsColor(r)}>
              ▶ {title.name}
            </Text>
            {title.suffix !== '' && <Text dimColor> {title.suffix}</Text>}
          </Text>
          {(isReview || nextView !== false) && (
            <Box columnGap={2}>
              {isReview && <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={() => dismissSession($, r)} />}
              {nextView}
            </Box>
          )}
        </Box>
      )
      const textLines = barTextLines(r, width, opts.textLines)
      const noteLines = barNoteLines(noteFor(r), width, showHint)
      return (
        <Box key="bar" flexDirection="column" borderStyle="round" borderColor={BAR_BORDER} paddingX={1}>
          {opts.stepper === true ? (
            stepperView(r, width)
          ) : inPreview ? (
            // Under the preview, which names the session: only Dismiss and the queue, on the right.
            (isReview || nextView !== false) && (
              <Box key="bar-title" justifyContent="flex-end" columnGap={2}>
                {isReview && <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={() => dismissSession($, r)} />}
                {nextView}
              </Box>
            )
          ) : (
            titleLine
          )}
          {textLines.length > 0 && (
            <Box key="result" flexDirection="column">
              {textLines.map((line, i) => (
                <Text key={`result-${i}`}>{line}</Text>
              ))}
            </Box>
          )}
          {undoFor(r) ? (
            <Box key="reach" columnGap={2}>
              <Text color="warning">{clip(noteFor(r), width - BAR_CHROME - buttonWidth('Undo') - 2)}</Text>
              <Button key="undo" label="Undo" onPress={() => undoDismiss($, r.sessionId)} />
            </Box>
          ) : noteLines.length > 0 ? (
            <Box key="reach" flexDirection="column">
              {noteLines.map((line, i) => (
                <Text key={`reach-${i}`} color="warning">
                  {line}
                </Text>
              ))}
            </Box>
          ) : (
            showHint && <Text dimColor>{openHint(r, width - BAR_CHROME, canSwitch)}</Text>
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

    const headerView = (width: number, buttons: HeaderButtons = 'all') => (
      <Box key="header" flexDirection={headerRows(header, width, buttons, !isFocus) === 1 ? 'row' : 'column'} justifyContent="space-between" columnGap={2}>
        <Text bold>{clip(header, width)}</Text>
        {buttons !== 'none' && (
          <Box columnGap={BUTTON_GAP}>
            {!isFocus && <Button key="focus" label="Focus" onPress={() => openFocus($)} />}
            <Button key="new" label="New" onPress={() => fill($, 'Start a session in ~/ about ')} />
            {buttons === 'all' && (
              <Button
                key="group"
                label={`Group: ${group}`}
                onPress={async () => {
                  await update($, groupRef, g => (g === 'project' ? 'status' : 'project'))
                  await refresh($)
                }}
              />
            )}
          </Box>
        )}
      </Box>
    )
    // The line under the docked header: how to filter (`hint`: a short pane drops it), or what the conversation is
    // filtered to and how to undo it (always kept: it holds [ Show all ]).
    const filterView = (width: number, hint = true) => {
      if (rows.length === 0 && filter.sessionId === '') return null
      const name = filter.sessionId === '' ? '' : (filtered?.name ?? 'a session no longer listed')
      const seat = e.viewport?.isFullscreen === false ? 'keys' : e.props.placement === 'inline' ? 'below' : 'dock'
      const line = filterLine({ name, turns: thread.turns[filter.sessionId] ?? 0, elsewhere: filter.elsewhere }, width, seat)
      if (name === '') {
        if (!hint) return null
        return (
          <Text key="filter" dimColor>
            {/* While the pane holds the keys, which letters do what (docs/ux/actions.md §3, §6). */}
            {e.props.isFocused === true ? keysHint(width, target?.needsReason === 'finished' ? 'Read' : 'Open') : line.lead}
          </Text>
        )
      }
      const label = 'Filtered:'
      const showAllButton = <Button key="show-all" label={SHOW_ALL} onPress={() => showAll($)} />
      const head = (
        <Text key="filter-head">
          <Text bold color={BAR_BORDER}>
            {label}
          </Text>
          {line.lead.slice(label.length)}
          {line.tail !== '' && <Text color="warning">{line.tail}</Text>}
        </Text>
      )
      if (line.below !== null) {
        return (
          <Box key="filter" flexDirection="column">
            {head}
            <Box key="filter-below" columnGap={1}>
              {line.below !== '' && <Text>{line.below}</Text>}
              {line.below !== '' && <Text dimColor>·</Text>}
              {showAllButton}
            </Box>
          </Box>
        )
      }
      return (
        <Box key="filter" columnGap={1}>
          {head}
          <Text dimColor>·</Text>
          {showAllButton}
        </Box>
      )
    }
    /** The filter line's rows while the conversation is filtered: one, or two when the name takes the first. */
    const filteredRows = (width: number) => {
      if (filter.sessionId === '') return 0
      const name = filtered?.name ?? 'a session no longer listed'
      return filterLine({ name, turns: thread.turns[filter.sessionId] ?? 0, elsewhere: filter.elsewhere }, width).below === null ? 1 : 2
    }
    // The brain's own wait: framed, or one bold line when the pane is short of rows.
    const selfView = (width: number, framed = true) =>
      self !== '' &&
      (framed ? (
        <Box key="self" borderStyle="round" borderColor="warning" paddingX={1}>
          <Text bold color="warning">
            {clip(self, width - 4)}
          </Text>
        </Box>
      ) : (
        <Text key="self" bold color="warning">
          {clip(self, width)}
        </Text>
      ))
    // The focus view's left side: the selected session from its card, then its bar (result, how to open it, actions).
    const previewView = (width: number, listAt: 'right' | 'below') => (
      <Box key="preview" flexDirection="column" width={width}>
        <Text dimColor>{clip(PREVIEW_HEADING, width)}</Text>
        {target === null ? (
          <Box marginTop={1}>{bar(null, width, { listAt })}</Box>
        ) : (
          <Box flexDirection="column" marginTop={1} rowGap={1}>
            <Text bold color={needsColor(target)}>
              {clip(target.name, width)}
            </Text>
            <Box key="preview-fields" flexDirection="column">
              {previewLines(target).map(f => (
                <Box key={`field-${f.label}`}>
                  <Text dimColor>{f.label.padEnd(PREVIEW_LABEL)}</Text>
                  <Text {...(f.label === 'Status' && target.isStopped ? STOPPED_STYLE : {})}>{clip(f.value, width - PREVIEW_LABEL)}</Text>
                </Box>
              ))}
            </Box>
            {bar(target, width, { inPreview: true })}
          </Box>
        )}
      </Box>
    )

    const items = listItems(rows)
    const selectedIdx = target === null ? -1 : items.findIndex(i => i.kind === 'row' && i.row.sessionId === target.sessionId)
    // The list window, docked and in the focus view: moved by ui.scroll and by picking a row, never past what fits in
    // `avail` rows; its marks count sessions and take a row only when they count something. `pad`: blank rows under the
    // list, so the bar keeps to the bottom of the pane (DECISIONS "Height budget").
    const focusList = async (width: number, avail: number, density: Density, pad: boolean) => {
      const sized = sizeItems(items, density)
      const stored = Math.min(Math.max(0, (await read($, focusOffsetRef)) ?? 0), maxOffset(sized, avail))
      const offset = followSelection ? ensureVisible(sized, stored, selectedIdx, avail) : stored
      const win = listWindow(sized, offset, avail)
      listWin = { sized, avail, ids: items.map(i => (i.kind === 'row' ? i.row.sessionId : null)), offset }
      lastDrawShowedAll = !win.up && !win.down
      const sessions = (from: number, to: number) => items.slice(from, to).filter(i => i.kind === 'row').length
      const above = sessions(0, offset)
      const below = sessions(offset + win.n, items.length)
      const shown = items.slice(offset, offset + win.n)
      // One-line rows line their summaries up: the longest name among them, up to 45% of the row (a longer name keeps
      // its length: a name is never cut for alignment).
      const oneLiners = shown.flatMap(i => (i.kind === 'row' && rowLines(i.row, density) === 1 ? [cellWidth(i.row.name)] : []))
      const nameCol = Math.min(Math.max(0, ...oneLiners), Math.floor((width - 1) * 0.45))
      const empty = rows.length === 0 ? 1 : 0
      const spare = Math.max(0, avail - win.rows - empty)
      return (
        <Box key="list" flexDirection="column">
          {win.up && <Text dimColor>{`↑ ${above} more`}</Text>}
          {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
          {shown.map((item, k) => {
            const gap = k === 0 ? 0 : (sized[offset + k]?.gap ?? 0)
            return item.kind === 'group' ? (
              <Box key={`group-${item.label}`} marginTop={gap}>
                <Text bold dimColor>
                  {clip(`${item.label} · ${item.count}`, width)}
                </Text>
              </Box>
            ) : (
              <Box key={`item-${item.row.sessionId}`} marginTop={gap}>
                {rowView(item.row, width, rowLines(item.row, density), nameCol)}
              </Box>
            )
          })}
          {win.down && <Text dimColor>{`↓ ${below} more`}</Text>}
          {/* An empty Box, not a Text of spaces: a Text space drew one cell of the pane's background. */}
          {(pad || win.up || win.down) && spare > 0 && <Box key="spare" height={spare} />}
        </Box>
      )
    }
    /** Density 0 while the whole list fits in `avail` rows, else 1: the rows that don't need you take one line. */
    const fitDensity = (avail: number): Density => {
      const roomy = sizeItems(items, 0)
      const w = listWindow(roomy, 0, avail)
      return windowSessions(items, w) === rows.length ? 0 : 1
    }

    const bodyRows = e.props.scroll?.bodyRows ?? 40
    if (isFocus) {
      const layout = focusLayout(e.props.bodyColumns ?? 80)
      const chrome = (w: number) => headerRows(header, w, 'all', false) + (self === '' ? 0 : 3)
      if (!layout.columns) {
        const w = layout.width
        const avail = bodyRows - chrome(w) - 1 - previewRows(target, w, target === null ? '' : noteFor(target), queuePos(rows, target?.sessionId).total > 0)
        return (
          <Box flexDirection="column" width={w}>
            {headerView(w)}
            {selfView(w)}
            <Box marginTop={1}>{previewView(w, 'below')}</Box>
            {await focusList(w, avail, fitDensity(avail), false)}
          </Box>
        )
      }
      const avail = bodyRows - chrome(layout.listWidth)
      return (
        <Box flexDirection="row" columnGap={FOCUS_GAP}>
          {previewView(layout.previewWidth, 'right')}
          <Box key="focus-list" flexDirection="column" width={layout.listWidth}>
            {headerView(layout.listWidth)}
            {selfView(layout.listWidth)}
            {await focusList(layout.listWidth, avail, fitDensity(avail), false)}
          </Box>
        </Box>
      )
    }
    // Docked, or below the conversation: what each part may take in the rows the pane has (pane.ts planDock), the
    // bar's buttons always drawn. The list gets what is left; docked, its spare rows go above the bar.
    const plan = planDock({
      bodyRows,
      width,
      header,
      focusButton: true,
      filterRows: filteredRows(width),
      hasSelf: self !== '',
      target,
      note: target === null ? '' : noteFor(target),
      items,
      selectedIdx,
    })
    if (plan.stepper) lastDrawShowedAll = false // no list drawn: /fleet prints the digest
    return (
      <Box flexDirection="column" width={width}>
        {headerView(width, plan.buttons)}
        {filterView(width, plan.hint)}
        {selfView(width, plan.selfFramed)}
        {!plan.stepper && (await focusList(width, Math.max(0, plan.listRows), plan.density, e.props.placement === 'dock'))}
        {rows.length > 0 && bar(target, width, { textLines: plan.textLines, hint: plan.barHint, stepper: plan.stepper })}
      </Box>
    )
  })
}

/**
 * A transcript row while the conversation is filtered: drawn as the host draws it, or as nothing when it isn't about
 * the filtered session (thread.ts isShown). It reads the row's id and, on a peer's message, its sender's name only.
 */
async function threadRow<E extends { component: string; requestId: string; props: unknown }, R>(
  $: EngineInterface,
  e: E,
  draw: () => Promise<R>,
): Promise<R | ReturnType<typeof emptyRow>> {
  if (brain === null) return draw()
  const filter = (await read($, filterRef))?.sessionId ?? ''
  if (filter === '') return draw()
  await read($, threadVersionRef) // drawn again when rows are tagged
  const props = (e.props ?? {}) as { origin?: { kind?: string }; from?: { name?: string } }
  const peerName = e.component === 'UserMessage' && props.origin?.kind === 'peer' ? (props.from?.name ?? '') : undefined
  const peer = peerName === undefined ? null : await peerRowId($, peerName)
  const running = runningTurn === null ? null : (turnIds.get(runningTurn) ?? null)
  if (isShown({ component: e.component, requestId: e.requestId, peerName }, filter, { tags: tagMap, running, peerId: () => peer })) return draw()
  return emptyRow($, e)
}

function emptyRow($: EngineInterface, e: unknown) {
  const { Box } = $.ui.resolve(e as Parameters<EngineInterface['ui']['resolve']>[0])
  return <Box />
}

/** A name's color: red when it blocks on you (permission, error), yellow for a question, blue for a finish to review. */
function needsColor(r: PaneRow): 'error' | 'warning' | 'suggestion' | undefined {
  if (r.needsReason === 'permission' || r.needsReason === 'error') return 'error'
  if (r.needsReason === 'finished') return 'suggestion' // done, to review: not an alarm
  return r.needsReason === null ? undefined : 'warning'
}
