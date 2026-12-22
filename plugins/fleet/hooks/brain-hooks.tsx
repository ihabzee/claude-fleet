// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On, SessionMessage } from 'claude-code'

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
  listAgents,
  start,
  stop,
  type Brain,
} from './brain'
import { paneHeader, paneRows, resolveTarget, selfLine } from './fleet'
import { ACTION_PENDING, actionNote, BAR_BORDER, BAR_CHROME, barHeight, barText, BUTTON_GAP, DISMISS, FOCUS_GAP, headerRows, PREVIEW_HEADING, PREVIEW_LABEL, REACH_NOTE_MS, SCROLL_MARKS, ensureVisible, focusLayout, itemHeight, listItems, maxOffset, previewLines, previewRows, reachNote, scrollStep, windowCount, STOPPED_STYLE, disabledActions, headerLayout, REVIEW_HINT, REMOVE, removeLabel, removeStoppedLabel, STOP_GAP, WINDOW_NOTE, actionsFor, barLayout, barTail, barTitle, contentWidth, nextSelection, openHint, primaryAction, resultLabel, rowHead, selectedRow, WANTED_COLUMNS, wantedRows, wrapText } from './pane'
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
const actionRef = { plugin: 'fleet', key: 'action' } as const
const leftRef = { plugin: 'fleet', key: 'left' } as const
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
 * The list window as last drawn, docked or in the focus view (item heights, rows it has, the session id of each row
 * item, where it starts), for `ui.scroll`, `ui.focus` and a row's press to move it; null before the first draw.
 */
let listWin: { heights: number[]; avail: number; ids: (string | null)[]; offset: number } | null = null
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
  if (o !== win.offset) await update($, focusOffsetRef, () => o)
}

/**
 * A row's press in the docked pane (a click, or Enter on it): select it and filter the brain's conversation to it, or,
 * on the session already filtered, show everything again (DECISIONS "Filter").
 */
async function pressRow($: EngineInterface, sessionId: string): Promise<void> {
  await selectRow($, sessionId)
  const row = ((await read($, rowsRef)) ?? []).find(r => r.sessionId === sessionId)
  if (row !== undefined && (await showLeft($, row))) return
  await update($, filterRef, f => (f?.sessionId === sessionId ? NO_FILTER : { sessionId, elsewhere: 0 }))
  await keepRing($, sessionId)
}

/** SPIKE: the fleet split (tmux -L fleet-left, session `fleet`): the brain on the right, a session's own terminal left. */
const LEFT = ['tmux', '-L', 'fleet-left'] as const
/** The list's share of the window: 80 columns at most, less in a narrow window, so the session stays the wider half. */
const listColumns = (window: number) => Math.min(80, Math.floor(window * 0.43))

/**
 * SPIKE: which tmux pane is which. The left one carries the mark `@fleet left`, so no call here can name the brain's
 * own pane by mistake: when the left one has already gone, the brain's pane takes its index.
 */
async function splitPanes($: EngineInterface): Promise<{ brain: string; left: string; width: number } | null> {
  const format = '#{pane_id} #{window_width} #{@fleet}'
  const r = await $.process.run([...LEFT, 'list-panes', '-t', 'fleet', '-F', format]).catch(() => null)
  if (r === null || r.exitCode !== 0) return null
  const panes = r.stdout
    .trim()
    .split('\n')
    .map(line => {
      const [id = '', width = '', mark = ''] = line.trim().split(' ')
      return { id, width: Number(width), isLeft: mark === 'left' }
    })
  const brain = panes.find(p => !p.isLeft)
  if (brain === undefined || brain.id === '') return null
  return { brain: brain.id, left: panes.find(p => p.isLeft)?.id ?? '', width: brain.width }
}

async function showLeft($: EngineInterface, row: PaneRow): Promise<boolean> {
  if (row.kind !== 'background' || !/^[0-9a-f]{8}$/.test(row.shortId)) return false
  const at = await splitPanes($)
  if (at === null) return false
  const tmux = (...args: string[]) => $.process.run([...LEFT, ...args])
  const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
  const command = `env -u CLAUDECODE ${home}/.local/bin/claude attach ${row.shortId}` // the rig's shim refuses `claude attach`
  const columns = String(at.width - listColumns(at.width) - 1)
  const r =
    at.left !== ''
      ? await tmux('respawn-pane', '-k', '-t', at.left, command)
      : await tmux('split-window', '-hb', '-P', '-F', '#{pane_id}', '-l', columns, '-t', at.brain, command)
  if (r.exitCode !== 0) {
    $.ui.log(`left: ${r.stderr.trim()}`)
    return false
  }
  const id = at.left !== '' ? at.left : r.stdout.trim()
  await tmux('set-option', '-p', '-t', id, '@fleet', 'left')
  await tmux('select-pane', '-t', id)
  await update($, leftRef, () => row.sessionId)
  await $.ui.open({ id: PANE, title: 'Fleet', placement: 'full', focus: true })
  return true
}

/** SPIKE: back to the brain: the left side closes and the brain has the whole window again. */
async function closeLeft($: EngineInterface): Promise<void> {
  const at = await splitPanes($)
  if (at !== null && at.left !== '') await $.process.run([...LEFT, 'kill-pane', '-t', at.left]).catch(() => undefined)
  await update($, leftRef, () => '')
  await openPane($, false)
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

/** In the brain, a peer's message delivered into a running turn: that turn is about its sender too. */
export async function brainPromptSubmit($: EngineInterface, e: { turnId?: string; text: string }): Promise<void> {
  if (brain !== null && e.turnId !== undefined) await deliveredInto($, e.turnId, e.text).catch(() => undefined)
}

/** In the brain, a main-loop turn ended: tag its rows with the sessions it was about. */
export async function brainTurnComplete($: EngineInterface, e: { turnId: string; agentId?: string }): Promise<void> {
  if (brain !== null && e.agentId === undefined) await turnEnded($, e.turnId).catch(() => undefined)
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
      await openPane($, true)
    }
    return { text }
  })

  // The brain's conversation by session (DECISIONS "Filter"): each turn of the main loop is tagged with the sessions it
  // is about. Turn ids, not draw order: a queued message's row can draw before the reply to the one ahead of it.
  // turn.start, prompt.submit and turn.complete: register.ts's hooks call brainTurnStart, brainPromptSubmit and
  // brainTurnComplete.

  // While filtered, a transcript row not about that session draws as nothing. Only its id is looked up, never its text.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => threadRow($, e, () => next(e)))
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => threadRow($, e, () => next(e)))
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
    for (const i of [idx + 1, idx - 1, idx]) if (i >= 0 && i < win.ids.length) o = ensureVisible(win.heights, o, i, win.avail)
    if (o !== win.offset) await update($, focusOffsetRef, () => o)
    return answer
  })

  // The pane keeps its window still and moves its own list window instead (docked and in the focus view, where the
  // preview stays): a wheel tick one item, a page key about a page. Its marks then count sessions, not lines.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const win = listWin
    if (win === null) return next(e)
    followSelection = false
    const o = Math.min(Math.max(0, win.offset + scrollStep(e.by)), maxOffset(win.heights, win.avail))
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
    const left = (await read($, leftRef)) ?? ''
    const isFocus = e.props.placement === 'full' && left === ''
    const groups = [...new Set(rows.map(r => r.group))]
    const filter = (await read($, filterRef)) ?? NO_FILTER
    await read($, threadVersionRef) // the filtered session's count changes as its turns are tagged
    const filtered = rows.find(r => r.sessionId === filter.sessionId) ?? null
    const reach = await read($, reachRef)
    const action = await read($, actionRef)
    const canSwitch = (await read($, canSwitchRef)) ?? true
    const nowMs = await $.clock.now()
    // What Open or Read just did instead of switching, for the selected session: shown in its bar, in place of the hint.
    const noteFor = (r: PaneRow) => (reach != null && reach.sessionId === r.sessionId && nowMs - reach.at < REACH_NOTE_MS ? reach.text : '')

    // A card Button keeps its left column for the hover/focus bar, so a row has width - 1 to draw in.
    const rowView = (r: PaneRow, width: number) => {
      const isSelected = target?.sessionId === r.sessionId
      const isFiltered = filtered?.sessionId === r.sessionId
      const inner = width - 1
      const head = rowHead(r.name, r.status, inner)
      const detail = head.statusBelow ? `${r.status} · ${r.line}` : r.line
      return (
        <Button
          key={`row-${r.sessionId}`}
          label={`${r.name}: ${r.status}${isFiltered ? ' (filtered)' : ''}`}
          onPress={() => (isFocus ? selectRow($, r.sessionId) : pressRow($, r.sessionId))}
        >
          <Box flexDirection="column" width={inner}>
            <Box justifyContent="space-between" columnGap={2}>
              <Text bold color={needsColor(r)}>
                {/* The filtered session's own mark, in the accent, wherever the selection is; ▶ is the selection. */}
                {isFiltered ? <Text color={BAR_BORDER}>{FILTER_MARK}</Text> : isSelected ? <Text>{'▶ '}</Text> : '  '}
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

    // `inPreview`: under the focus view's preview, which already names the session: no title line, Dismiss alone.
    const bar = (r: PaneRow | null, width: number, inPreview = false) => {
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
            <Box key="bar-title" justifyContent={inPreview ? 'flex-end' : 'space-between'} columnGap={2}>
              {!inPreview && titleLine}
              <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={() => dismissSession($, r)} />
            </Box>
          ) : (
            !inPreview && titleLine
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
      const hl = headerLayout(header.length, width, isFocus, removable)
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
              {!isFocus && <Button key="focus" label="Focus" onPress={() => openFocus($)} />}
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
    // The line under the docked header: how to filter, or what the conversation is filtered to and how to undo it.
    const filterView = (width: number) => {
      if (left !== '') {
        return (
          <Box key="filter" columnGap={1}>
            <Text wrap="truncate">
              <Text bold color={BAR_BORDER}>
                On the left:
              </Text>{' '}
              {rows.find(r => r.sessionId === left)?.name ?? 'a session'}
            </Text>
            <Box flexShrink={0}>
              <Button key="back" label="Back to the brain" onPress={() => closeLeft($)} />
            </Box>
          </Box>
        )
      }
      if (rows.length === 0 && filter.sessionId === '') return null
      const name = filter.sessionId === '' ? '' : (filtered?.name ?? 'a session no longer listed')
      const line = filterLine({ name, turns: thread.turns[filter.sessionId] ?? 0, elsewhere: filter.elsewhere }, width)
      if (name === '') {
        return (
          <Text key="filter" dimColor>
            {line.lead}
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
    /** The filter line's rows as drawn: none, one, or two when the name takes the first. */
    const filterRows = (width: number) => {
      if (rows.length === 0 && filter.sessionId === '') return 0
      const name = filter.sessionId === '' ? '' : (filtered?.name ?? 'a session no longer listed')
      return filterLine({ name, turns: thread.turns[filter.sessionId] ?? 0, elsewhere: filter.elsewhere }, width).below === null ? 1 : 2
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
    // The focus view's left side: the selected session from its card, then its bar (result, how to open it, actions).
    const previewView = (width: number) => (
      <Box key="preview" flexDirection="column" width={width}>
        <Text dimColor>{clip(PREVIEW_HEADING, width)}</Text>
        {target === null ? (
          <Box marginTop={1}>{bar(null, width)}</Box>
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
            {bar(target, width, true)}
          </Box>
        )}
      </Box>
    )

    // The focus view's list: a window of it, moved by ui.scroll and by picking a row, so the preview never moves.
    // The host's own "Esc to go back" is the one hint to leave.
    const focusList = async (width: number, avail: number) => {
      const items = listItems(rows)
      const heights = items.map(itemHeight)
      const fit = Math.max(3, avail - SCROLL_MARKS)
      const stored = Math.min(Math.max(0, (await read($, focusOffsetRef)) ?? 0), maxOffset(heights, fit))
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

    if (isFocus) {
      const layout = focusLayout(e.props.bodyColumns ?? 80)
      const bodyRows = e.props.scroll?.bodyRows ?? 40
      const chrome = (w: number) => headerRows(headerLayout(header.length, w, true, removable)) + actionLines(w).length + (self === '' ? 0 : 3)
      if (!layout.columns) {
        const w = layout.width
        return (
          <Box flexDirection="column" width={w}>
            {headerView(w)}
            {actionView(w)}
            {selfView(w)}
            <Box marginTop={1}>{previewView(w)}</Box>
            {await focusList(w, bodyRows - chrome(w) - 1 - previewRows(target, w, target === null || noteFor(target) === '' ? 1 : wrapText(noteFor(target), w - BAR_CHROME, 2).length))}
          </Box>
        )
      }
      return (
        <Box flexDirection="row" columnGap={FOCUS_GAP}>
          {previewView(layout.previewWidth)}
          <Box key="focus-list" flexDirection="column" width={layout.listWidth}>
            {headerView(layout.listWidth)}
            {actionView(layout.listWidth)}
            {selfView(layout.listWidth)}
            {await focusList(layout.listWidth, bodyRows - chrome(layout.listWidth))}
          </Box>
        </Box>
      )
    }
    // Docked: the same list window, so its marks count sessions (a scrolling Box's own mark counts lines), sized to the
    // rows the header, the filter line and the bar leave.
    const bodyRows = e.props.scroll?.bodyRows ?? 40
    const note = target === null ? '' : noteFor(target)
    const noteLines = note === '' ? 1 : wrapText(note, width - BAR_CHROME, 2).length
    const used = headerRows(headerLayout(header.length, width, false, removable)) + actionLines(width).length + filterRows(width) + (self === '' ? 0 : 3) + (rows.length > 0 ? barHeight(target, width, false, noteLines) : 0)
    return (
      <Box flexDirection="column" width={width}>
        {headerView(width)}
        {actionView(width)}
        {filterView(width)}
        {selfView(width)}
        {await focusList(width, bodyRows - used)}
        {rows.length > 0 && bar(target, width)}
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
