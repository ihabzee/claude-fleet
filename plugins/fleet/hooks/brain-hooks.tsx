// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Card, HostApp, PaneRow } from '../types'
import { hostApp, PS_ALL } from './app'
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
import { paneHeader, paneRows, selfLine, type Row } from './fleet'
import { closeLeft, hasTmux, oneAtATime, readSplit, showLeft, typeLeft } from './left'
import {
  ACTION_PENDING, ASK, ASK_ROWS, BACK, BAR_BORDER, BAR_CHROME, BUTTON_GAP, CLOSE_LEFT, DISMISS, LEAST_LIST, LIST, NOTHING_ELSE,
  REACH_NOTE_MS, REMOVE, REPLIED, REVIEW_CLICK_HINT, REVIEW_HINT, SCROLL_MARKS, SELF_ASKS, STOP_GAP, STOPPED_STYLE, WANTED_COLUMNS,
  actionNote, actionsFor, barHeight, barLayout, barTail, barTextLines, barTitle, contentWidth, disabledActions,
  ensureVisible, flow, groupLabel, headerLayout, headerRows, itemHeight, listHint, listItems, maxOffset,
  nextSelection, openHint, primaryAction, reachNote, removeLabel, removeStoppedLabel, rowHead,
  scrollStep, selectedRow, wantedRows, windowCount, windowNote, wrapText, type Where,
} from './pane'
import { MIN_SPLIT_COLUMNS, nextLabel, nextWaiting } from './split'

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
const isSplitRef = { plugin: 'fleet', key: 'isSplit' } as const
const leftRef = { plugin: 'fleet', key: 'left' } as const
const listSeatRef = { plugin: 'fleet', key: 'listSeat' } as const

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

/** Shell lines that would start, open, stop or remove sessions behind the policy layer's back. */
export const SESSION_CONTROL = /(^|[\s;&|(`$/])claude(?![\w.-])[^\n;&|]*?(\s--bg\b|\s--background\b|\s(attach|stop|rm|respawn|kill)\b)/
/** `tmux` where a shell takes a command, by itself or through `env`, `xargs`, `sh -c`…; not where a line only names it. */
const RUNS_TMUX =
  /(?:^|[;&|(`{\n/!]|\b(?:if|while|until|then|do|else|elif)\s)\s*(?:\w+=\S*\s+)*(?:(?:env|exec|command|nohup|sudo|time|xargs|eval|\w*sh)\s(?:[^;&|\n]*\s)?)?['"]?tmux(?![\w.-])/
/** AppleScript that types or runs something in another app's window. */
const TYPES_BY_SCRIPT = /\bosascript\b[\s\S]*\b(?:keystroke|key code|do script|write text)\b/i
/**
 * Shell lines that could type into a session's screen, where words count as the person's own: tmux (the brain's window
 * is one, with a session on its left) and AppleScript. A guard against a slip, not a sandbox (DECISIONS "Session on the
 * left").
 */
export const typesForPerson = (command: string): boolean => RUNS_TMUX.test(command) || TYPES_BY_SCRIPT.test(command)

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
/**
 * How the terminal last drew the pane: the list or not (with a session on the left), whether that covers the brain's
 * chat, and its width, to tell when that moves.
 */
let seat = { isList: false, isOverChat: false, columns: 0 }
/** The last words fleet put in the brain's prompt (Message, New, …). While they stand there alone, no draft does. */
let filled = ''
/**
 * The brain finished a reply while the list was over its chat: the box under the list says so until the chat is in view.
 * Not in $.state: the draw that shows the chat clears it, and the engine refuses a write to its state from a draw.
 */
let hasReplied = false
/** The sessions the left side has shown in this round of Next question (split.ts nextWaiting). */
let round: string[] = []
/** Counts the clicks that ask for the left side: of several at once, only the last one opens. */
let clicks = 0
/**
 * When a press last changed what stands where: the list and the chat trading places, another session by Next. A press
 * this soon after it is the other half of a double click, aimed at what stood there before (another row by then, or
 * Remove): it does nothing.
 */
let movedAt = 0
const DOUBLE_CLICK_MS = 600
/** The app that holds each session with a window of its own, by its process: looked up once. */
const appByPid = new Map<number, HostApp | null>()

export const isBrain = (): boolean => brain !== null

async function refresh($: EngineInterface): Promise<void> {
  if (brain === null) return
  // The left side first: a finished session that just left it is seen, and the rows below then say so.
  await lookLeft($)
  const rows = await fleetRows($, brain)
  const group = await read($, groupRef)
  const nowMs = await $.clock.now()
  const drawn = paneRows(rows, group ?? 'status', nowMs, await hostApps($, rows))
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

/** The app of each session with its own window, by session id (app.ts). */
async function hostApps($: EngineInterface, rows: readonly Row[]): Promise<Map<string, HostApp>> {
  const out = new Map<string, HostApp>()
  const windows = rows.flatMap(r => (r.kind === 'interactive' && r.pid !== undefined ? [{ id: r.sessionId, pid: r.pid }] : []))
  if (windows.some(w => !appByPid.has(w.pid))) {
    const ps = await $.process.run([...PS_ALL], { timeoutMs: 5000 }).then(r => r.stdout, () => '')
    if (ps !== '') for (const w of windows) appByPid.set(w.pid, hostApp(ps, w.pid))
  }
  for (const w of windows) {
    const app = appByPid.get(w.pid)
    if (app != null) out.set(w.id, app)
  }
  return out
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
async function reachSession($: EngineInterface, row: PaneRow, stays = false): Promise<'attached' | 'not-attached'> {
  await update($, reachRef, () => null)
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
  await say($, row, reachNote({ kind: copied.isCopied ? 'copied' : 'run', shortId: row.shortId, stays }))
  return 'not-attached'
}

/** Says something about a session in its bar, for a few minutes. No toast: said once, where the person is looking. */
async function say($: EngineInterface, row: PaneRow, text: string): Promise<void> {
  const at = await $.clock.now()
  await update($, reachRef, () => ({ sessionId: row.sessionId, text, at }))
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

// --- a session on the left (split.ts, left.ts; DECISIONS "Session on the left") -----------------------------------------

/**
 * Hands the keyboard to the left side again once a double click is over: to tmux the second half of a slow one is a
 * click of its own, which gives the keyboard to the list under the pointer, and no press tells of it here.
 */
function keepKeyboardLeft($: EngineInterface): void {
  $.clock.after(DOUBLE_CLICK_MS, () => oneAtATime(async () => typeLeft($, await readSplit($))).catch(() => undefined))
}

/** Whether the person has this brain in its split window: what the pane then offers. */
async function setSplit($: EngineInterface, isSplit: boolean): Promise<void> {
  if ((await read($, isSplitRef)) !== isSplit) await update($, isSplitRef, () => isSplit)
}

/**
 * Puts what the left side shows into the pane's state (`now` '': nothing). The list docks again once nothing is there,
 * and a finished session that was there has been seen, unless it never opened (`wasDead`). Only inside oneAtATime.
 */
async function settleLeft($: EngineInterface, now: string, wasDead = false): Promise<void> {
  const was = (await read($, leftRef)) ?? ''
  if (was === now) return
  round = now === '' ? [] : [...round.filter(id => id !== now), now] // before the redraw below, which names what Next opens
  await update($, leftRef, () => now)
  if (now === '') await openPane($, false)
  if (was !== '' && !wasDead && brain !== null) await markSeen($, brain, was)
}

/**
 * Looks at the brain's window again: tmux says what is on the left, never this module's memory. It closes by itself when
 * its view ends (Ctrl+Z there, the session removed), and with the window. No window says nothing of how the person will
 * see the brain next, and that is mostly by `brain`: the pane keeps what it offered, so the window opens on a picture
 * that is right. Only a press that finds none takes that back (openOnLeft).
 */
function lookLeft($: EngineInterface): Promise<void> {
  return oneAtATime(async () => {
    const s = await readSplit($)
    if (s !== null) await setSplit($, true)
    await settleLeft($, s?.left?.sessionId ?? '')
  })
}

/**
 * Shows a session on the left, with the keyboard, and the whole list on the right: a click on its row, Open, Read, Next
 * question. False when it can't be asked for here: a press on another surface (one on the phone moves nothing on the
 * Mac), no split window, or a session with a window of its own.
 */
async function openOnLeft($: EngineInterface, row: PaneRow, surface: string): Promise<boolean> {
  if (surface !== 'terminal') return false
  const click = ++clicks
  const isHere = await oneAtATime(async () => {
    const s = brain === null ? null : await readSplit($)
    if (s === null || brain === null) {
      await setSplit($, false)
      await settleLeft($, '')
      return false
    }
    if (row.kind !== 'background') return false
    if (click !== clicks) return true // a later click has taken its place
    const before = movedAt
    if (!seat.isList) movedAt = await $.clock.now() // the list is about to stand somewhere else
    const why = await showLeft($, s, row, brain.home)
    if (why !== null) {
      movedAt = before
      await say($, row, why)
      return true
    }
    keepKeyboardLeft($)
    await update($, reachRef, () => null)
    await setSplit($, true)
    await settleLeft($, row.sessionId, s.left?.isDead)
    await openList($)
    return true
  })
  if (isHere) void refresh($).catch(() => undefined)
  return isHere
}

/** Next question: the next session that waits on the person, on the left (split.ts nextWaiting). */
async function openNext($: EngineInterface, surface: string): Promise<void> {
  const next = nextWaiting((await read($, rowsRef)) ?? [], (await read($, leftRef)) ?? '', round)
  if (next === null) return
  movedAt = await $.clock.now() // a double click opens one, and doesn't skip it
  const before = round
  round = next.shown
  await selectRow($, next.row.sessionId)
  await openOnLeft($, next.row, surface)
  if (round === next.shown) round = before // nothing opened (settleLeft makes a new one): this session still comes next
}

/** Back to the brain: the left side closes, its session runs on, and the brain has the whole window with the list docked. */
async function backToBrain($: EngineInterface): Promise<void> {
  clicks++ // a click still waiting its turn must not open a session again
  movedAt = await $.clock.now()
  await oneAtATime(async () => {
    const s = await readSplit($)
    await closeLeft($, s)
    if (s === null) await setSplit($, false)
    await settleLeft($, '', s?.left?.isDead)
  })
  void refresh($).catch(() => undefined)
}

/** A session with a window of its own: its app comes forward. `open` asks for no permission to control that app. */
async function showApp($: EngineInterface, row: PaneRow): Promise<void> {
  if (row.app === null) return
  const isUp = await $.process.run(['open', '-a', row.app.path], { timeoutMs: 5000 }).then(r => r.exitCode === 0, () => false)
  await say($, row, isUp ? `${row.app.name} is in front: this session is in its terminal.` : `Couldn't bring ${row.app.name} forward: switch to it yourself.`)
}

async function openSession($: EngineInterface, row: PaneRow, surface: string): Promise<void> {
  if (!(await openOnLeft($, row, surface))) await reachSession($, row)
}

/**
 * Read, on a finished session: show it, so its whole last reply is on screen, and mark it seen once the person moves on.
 * On the left that is when it leaves the left side (settleLeft). Else only after a real attach: one that failed leaves it
 * in Review, and says so.
 */
async function readSession($: EngineInterface, row: PaneRow, surface: string): Promise<void> {
  if (await openOnLeft($, row, surface)) return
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

/** A row's press (a click, or Enter on it): selects it, and in the brain's split window shows it on the left. */
async function pressRow($: EngineInterface, row: PaneRow, surface: string): Promise<void> {
  await selectRow($, row.sessionId)
  await openOnLeft($, row, surface)
}

/** The brain's chat in place of the list, with a session on the left: the box under the list, and whatever fills its prompt. */
async function showChat($: EngineInterface): Promise<void> {
  movedAt = await $.clock.now()
  await openPane($, false)
}

/** The list in place of the chat: the strip's button. */
async function showList($: EngineInterface): Promise<void> {
  movedAt = await $.clock.now()
  await openList($)
}

/** What the person has typed in the brain's prompt, less the words fleet put before it. */
async function ownWords($: EngineInterface): Promise<string> {
  const { text } = await $.prompt.read()
  return (filled !== '' && text.startsWith(filled) ? text.slice(filled.length) : text).trim()
}

/**
 * Words for the brain start in its own prompt, before what the person has already typed there (that is then what to tell
 * the session). With a session on the left, the list first gives way to the chat.
 */
async function fill($: EngineInterface, text: string): Promise<void> {
  const own = await ownWords($)
  if (((await read($, leftRef)) ?? '') !== '') await showChat($)
  filled = text
  await $.prompt.fill({ text: own === '' ? text : `${text.trimEnd()} ${own}` })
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
  // The host tells a plugin nothing when a terminal opens (`session.attach` is for phones and the desktop app). While no
  // split window is known, one short tmux call a second looks for it, so that what it offers is there as it opens.
  $.clock.every(1000, async () => {
    if (hasTmux() && (await read($, isSplitRef)) !== true) await lookLeft($).catch(() => undefined)
  })
  // Opened unasked only where the window is wide enough; /fleet opens it at any width.
  void openPane($, false).catch(() => undefined)
}

/**
 * The whole list: the right side while a session is on the left. It covers the brain's chat, and the host seats it so
 * only for what the person just asked (a press, /fleet) and only while the prompt is empty: any dialog, Esc or typed text
 * brings the chat back. With the person's words in the prompt it stands over the prompt instead, and they stay there.
 */
async function openList($: EngineInterface) {
  if ((await ownWords($)) !== '') return openPane($, false, 'inline')
  if (filled !== '') await $.prompt.fill({ text: '' }) // fleet's words alone, for something the person has turned from
  filled = ''
  await update($, listSeatRef, () => 'full' as const)
  return $.ui.open({ id: PANE, title: '\u00b7 sessions', placement: 'full', focus: true }) // the host puts "fleet" before it
}

/**
 * Opens the pane in its ordinary seat: as tall as its rows want above the prompt, and wide enough docked for the bar on
 * one line (the surface caps both). With a session on the left it is the strip under the brain's chat, or the list
 * (`listSeat`).
 */
async function openPane($: EngineInterface, focus: boolean, listSeat: 'inline' | '' = '') {
  await update($, listSeatRef, () => listSeat)
  const rows = (await read($, rowsRef)) ?? []
  return $.ui.open({ id: PANE, title: 'Fleet', rows: wantedRows(rows, 80), columns: WANTED_COLUMNS, ...(focus ? { focus: true as const } : {}) })
}

export type ToolAnswer = { result: string } | { deny: string }

/**
 * In the brain: serves the fleet_* tools, and refuses the model's direct session control (SPEC §6.2): SendMessage,
 * `claude --bg/attach/stop/rm/…` on the shell, and typing into a session's screen. Any tool that runs a `command`
 * counts, not only Bash. fleet's own sends (origin `fleet`) pass. Undefined: not the brain's.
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
  const command = typeof e.command === 'string' ? e.command : ''
  if (SESSION_CONTROL.test(command)) {
    return { deny: 'In the brain, start and stop sessions with fleet_start / fleet_stop (confirmed and logged), not claude on the shell.' }
  }
  if (typesForPerson(command)) {
    return { deny: "In the brain, never type into a session's screen (tmux, AppleScript): words typed there count as the person's own. Send with fleet_send (it confirms and logs each message)." }
  }
  return undefined
}

/** In the brain, the person sent a prompt that stood under the list: the answer comes in the chat, so that gets the room. */
export async function brainPromptSubmit($: EngineInterface, text: string): Promise<void> {
  if (brain !== null && seat.isList && !seat.isOverChat && !text.startsWith('/fleet')) await openPane($, false)
}

/** In the brain, a main-loop turn ended: with the list over its chat, the box under the list says there is a reply. */
export async function brainTurnComplete($: EngineInterface): Promise<void> {
  if (brain === null || !seat.isOverChat) return
  hasReplied = true
  $.ui.invalidate('ui.render')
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
  // The digest (SPEC flow 1): when a phone or the desktop app attaches, and with the first prompt after 10 minutes away.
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
      if (((await read($, leftRef)) ?? '') === '') await openPane($, true)
      else await openList($)
    }
    return { text }
  })

  // The close mark, with a session on the left: back to the brain, the list docked. Closed for good, the list would leave
  // the person with the session and no button back.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (brain === null || e.origin.kind !== 'person' || ((await read($, leftRef)) ?? '') === '') return next(e)
    void backToBrain($).catch(() => undefined)
    return { value: undefined } // answered without `next`: the pane stays open
  })

  // The pane (SPEC §4, DECISIONS "pane rows"): a list of sessions, and one action bar under it for the selected
  // session, bound to its id. A row's press selects it, and in the brain's split window shows it on the left; it never
  // acts on a session.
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
    // The brain's split window, on this machine's terminal only. With a session on its left, the right side is the list
    // (over the chat, or above the prompt while that holds a draft) or the brain's chat with a strip under it.
    const onTerminal = e.surface === 'terminal'
    const isSplit = onTerminal && ((await read($, isSplitRef)) ?? false)
    const left = isSplit ? ((await read($, leftRef)) ?? '') : ''
    const listSeat = (await read($, listSeatRef)) ?? ''
    const isOverChat = left !== '' && e.props.placement === 'full'
    // Off the fullscreen layout the host seats no pane full: one asked for so stands above the prompt as well.
    const isList = isOverChat || (left !== '' && (listSeat === 'inline' || (listSeat === 'full' && e.viewport?.isFullscreen === false)))
    if (onTerminal) noticeSeat($, { isList, isOverChat, columns: e.props.bodyColumns ?? 0 }, left)
    /** What a button does, deaf to the second half of a double click (`movedAt`). */
    const act = (run: (press: { surface: string }) => unknown) => async (press: { surface: string }) => {
      if ((await $.clock.now()) - movedAt >= DOUBLE_CLICK_MS) await run(press)
    }
    const whereIs = (r: PaneRow): Where => ({ isSplit, isOnLeft: r.sessionId === left, canSwitch })
    // What Open or Read just came to, for the selected session: shown in its bar, in place of the hint.
    const noteFor = (r: PaneRow) => (reach != null && reach.sessionId === r.sessionId && nowMs - reach.at < REACH_NOTE_MS ? reach.text : '')
    /** The bar's line under its text: that note, else the hint; none for the session on the left, or in a short pane. */
    const hintLines = (r: PaneRow, width: number, isShort: boolean): string[] => {
      const note = noteFor(r)
      if (note !== '') return wrapText(note, width - BAR_CHROME, 2)
      const hint = isShort ? '' : openHint(r, width - BAR_CHROME, whereIs(r))
      return hint === '' ? [] : [hint]
    }

    // A card Button keeps its left column for the hover/focus bar, so a row has width - 1 to draw in.
    const rowView = (r: PaneRow, width: number) => {
      const isSelected = target?.sessionId === r.sessionId
      const inner = width - 1
      const head = rowHead(r.name, r.status, inner)
      const detail = head.statusBelow ? `${r.status} · ${r.line}` : r.line
      return (
        <Button key={`row-${r.sessionId}`} label={`${r.name}: ${r.status}`} onPress={act(press => pressRow($, r, press.surface))}>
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

    const bar = (r: PaneRow | null, width: number, isShort: boolean) => {
      // Its frame, or in a short pane the same place without one.
      const frame = (color: object) => (isShort ? { paddingX: 2 } : { borderStyle: 'round' as const, ...color, paddingX: 1 })
      if (r === null) {
        return (
          <Box key="bar" flexDirection="column" {...frame({ borderDimColor: true })}>
            <Text dimColor>{clip('No session picked. Click one above, or Tab to it and press Enter.', width - 4)}</Text>
          </Box>
        )
      }
      const isWindow = r.kind === 'interactive'
      const where = whereIs(r)
      const actions = actionsFor(r, where, width)
      const layout = barLayout(width, barTail(r, width, where), actions)
      const press: Record<string, (from: { surface: string }) => Promise<unknown>> = {
        // Not awaited: the attach lasts as long as the person stays there, and the engine gives a press 10 s
        // ("ui.press: fleet did not answer within 10000ms", seen in the rig). The work goes on after the press.
        read: async from => void readSession($, r, from.surface).catch(() => undefined),
        open: async from => void openSession($, r, from.surface).catch(() => undefined),
        show: () => showApp($, r),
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
            onPress={act(press[id] ?? (() => undefined))}
          />
        )
      }
      const tail = isWindow ? (
        <Text key="window-note" dimColor>
          {clip(windowNote(r), width - BAR_CHROME)}
        </Text>
      ) : (
        <Button
          key={`${REMOVE.id}-${r.sessionId}`}
          label={removeLabel(r, width, where)}
          onPress={act(() => paneAct($, b => stop($, b, r.sessionId, { alwaysAsk: true })))}
        >
          <Text color="error">{removeLabel(r, width, where)}</Text>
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
        <Box key="bar" flexDirection="column" {...frame({ borderColor: BAR_BORDER })}>
          {isReview ? (
            <Box key="bar-title" justifyContent="space-between" columnGap={2}>
              {titleLine}
              <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={act(() => dismissSession($, r))} />
            </Box>
          ) : (
            titleLine
          )}
          {!isShort && barTextLines(r, width, where).length > 0 && (
            <Box key="result" flexDirection="column">
              {barTextLines(r, width, where).map((line, i) => (
                <Text key={`result-${i}`}>{line}</Text>
              ))}
            </Box>
          )}
          {hintLines(r, width, isShort).length > 0 && (
            <Box key="hint" flexDirection="column">
              {hintLines(r, width, isShort).map((line, i) => (
                <Text key={`hint-${i}`} {...(noteFor(r) === '' ? { dimColor: true } : { color: 'warning' })}>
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
    // The header's and the strip's buttons, by label. Over a session's side, Next and the way back lead, on a line of
    // their own: Next then sits where it was in the docked list, under the pointer that just pressed it.
    const nextButton = isSplit ? nextLabel(rows, left, round) : ''
    const navLines = (width: number): string[][] => (isList ? flow([nextButton || NOTHING_ELSE, BACK], width) : [])
    const headerLabels = [...(isList || nextButton === '' ? [] : [nextButton]), 'New', groupLabel(group)]
    const buttonFor = (label: string) => {
      switch (label) {
        case NOTHING_ELSE:
          return (
            <Text key="next-none" dimColor>
              {NOTHING_ELSE}
            </Text>
          )
        case BACK:
        case CLOSE_LEFT:
          return <Button key="back" label={label} onPress={act(() => backToBrain($))} />
        case LIST:
          return <Button key="to-list" label={LIST} variant="primary" onPress={act(() => showList($))} />
        case 'New':
          return <Button key="new" label="New" onPress={act(() => fill($, newSessionPrompt(brain?.newFolder ?? '~')))} />
        case nextButton:
          return <Button key="next" label={nextButton} {...(isList || left === '' ? { variant: 'primary' as const } : {})} onPress={act(from => openNext($, from.surface))} />
        default:
          return (
            <Button
              key="group"
              label={label}
              onPress={act(async () => {
                await update($, groupRef, g => (g === 'project' ? 'status' : 'project'))
                await refresh($)
              })}
            />
          )
      }
    }
    const buttonLines = (lines: string[][], key: string) =>
      lines.map((labels, i) => (
        <Box key={`${key}-${i}`} columnGap={BUTTON_GAP}>
          {labels.map(buttonFor)}
        </Box>
      ))
    const headerView = (width: number) => {
      const hl = headerLayout(header.length, width, headerLabels, removable)
      const stoppedLabel = removeStoppedLabel(removable, width)
      const removeButton =
        removable === 0 ? null : (
          <Button key="remove-stopped" label={stoppedLabel} onPress={act(() => paneAct($, b => removeStopped($, b)))}>
            <Text color="error">{stoppedLabel}</Text>
          </Button>
        )
      return (
        <Box key="header" flexDirection={hl.inline ? 'row' : 'column'} justifyContent="space-between" columnGap={2}>
          <Text bold>{clip(header, width)}</Text>
          {buttonLines(hl.lines.slice(0, -1), 'header-line')}
          <Box key="header-last" flexDirection={hl.removeOwnLine ? 'column' : 'row'} columnGap={STOP_GAP}>
            {buttonLines(hl.lines.slice(-1), 'header-end')}
            {removeButton}
          </Box>
        </Box>
      )
    }
    // Under the docked header: what a click does, or how to get the window where it opens a session. Only the pane above
    // the prompt can be in a window too narrow for two sides; it draws into all of that window's columns.
    const isNarrow = e.props.placement === 'inline' && (e.viewport?.columns ?? MIN_SPLIT_COLUMNS) < MIN_SPLIT_COLUMNS
    const clickHint = onTerminal && !isList && rows.length > 0 ? listHint({ isSplit, canSwitch }, hasTmux(), width, isNarrow) : ''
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
      self !== '' && !isList && (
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
      const fit = Math.max(LEAST_LIST, avail - SCROLL_MARKS)
      const stored = Math.min(Math.max(0, (await read($, listOffsetRef)) ?? 0), maxOffset(heights, fit))
      const selectedIdx = target === null ? -1 : items.findIndex(i => i.kind === 'row' && i.row.sessionId === target.sessionId)
      const offset = followSelection ? ensureVisible(heights, stored, selectedIdx, fit) : stored
      const n = windowCount(heights, offset, fit)
      listWin = { heights, avail: fit, ids: items.map(i => (i.kind === 'row' ? i.row.sessionId : null)), offset }
      const sessions = (from: number, to: number) => items.slice(from, to).filter(i => i.kind === 'row').length
      const above = sessions(0, offset)
      const below = sessions(offset + n, items.length)
      return (
        // With more than fits, its height is fixed: items of two rows and three would else move the bar as it scrolls.
        <Box key="list" flexDirection="column" {...(above + below > 0 || isList ? { height: Math.max(avail, fit + SCROLL_MARKS) } : {})}>
          {/* An empty mark keeps its row as a Box: a Text space drew one cell of the pane's background. */}
          {above > 0 ? <Text dimColor>{`↑ ${above} more`}</Text> : <Box key="above" height={1} />}
          {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
          {items.slice(offset, offset + n).map(item =>
            item.kind === 'group' ? (
              <Box key={`group-${item.label}`} marginTop={1}>
                <Text bold dimColor>
                  {clip(`${item.label} · ${item.count}${item.label === 'Review' ? ` · ${isSplit ? REVIEW_CLICK_HINT : REVIEW_HINT}` : ''}`, width)}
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

    // The brain's chat, with a session on the left: a strip of buttons under it, and the chat has the rest. Next comes
    // last: when nobody else waits and it goes, the others stay where they were.
    if (left !== '' && !isList) {
      return (
        <Box key="strip" flexDirection="column" width={width}>
          {buttonLines(flow([LIST, CLOSE_LEFT, nextButton].filter(Boolean), width), 'strip')}
        </Box>
      )
    }

    // The box under the list is a card, a cell in from the edge (the host's focus bar): the bar over it lines up with it.
    // Above the prompt the list needs no such box.
    const barWidth = isOverChat ? width - 1 : width
    // The list's marks count sessions (a scrolling Box's own mark counts lines); it gets the rows the others leave.
    const bodyRows = e.props.scroll?.bodyRows ?? 40
    const rowsBut = (isShort: boolean): number =>
      navLines(width).length +
      headerRows(headerLayout(header.length, width, headerLabels, removable)) +
      (clickHint === '' || isShort ? 0 : 1) +
      actionLines(width).length +
      (self === '' || isList ? 0 : 3) +
      (rows.length > 0
        ? barHeight(target, barWidth, target === null ? 0 : hintLines(target, barWidth, isShort).length, { isOnLeft: target?.sessionId === left }, isShort)
        : 0) +
      (isOverChat ? ASK_ROWS : 0)
    // Too short for all of it (above the prompt, where the person may have dragged it low): hints, the bar's text and its
    // frame give way, so that its buttons stay in view.
    const isShort = bodyRows - rowsBut(false) < LEAST_LIST + SCROLL_MARKS
    const askText = self !== '' ? SELF_ASKS : hasReplied ? REPLIED : ASK
    return (
      <Box flexDirection="column" width={width}>
        {buttonLines(navLines(width), 'nav')}
        {headerView(width)}
        {clickHint !== '' && !isShort && (
          <Text key="click-hint" dimColor>
            {clickHint}
          </Text>
        )}
        {actionView(width)}
        {selfView(width)}
        {await listWindow(width, bodyRows - rowsBut(isShort))}
        {rows.length > 0 && (
          <Box key="bar-place" flexDirection="column" paddingLeft={width - barWidth}>
            {bar(target, barWidth, isShort)}
          </Box>
        )}
        {isOverChat && (
          // It opens the brain's own prompt instead of taking the words itself: @ files, /commands, history and pasted
          // images work there only. Typing with the list in view lands there too, by the host's own rule.
          <Button key="ask" label={askText} onPress={act(() => showChat($))}>
            <Box borderStyle="round" {...(askText === ASK ? { borderDimColor: true } : { borderColor: 'warning' })} paddingX={1} width={width - 1}>
              <Text {...(askText === ASK ? { dimColor: true } : { color: 'warning', bold: true })}>{clip(`❯ ${askText}`, width - 5)}</Text>
            </Box>
          </Button>
        )}
      </Box>
    )
  })
}

/**
 * What a draw tells besides: the chat is in view, so its last reply is no news; and when the width moved by itself, the
 * left side may have closed. That look is a dispatch of its own, after this draw: it writes state, which a draw can't.
 */
function noticeSeat($: EngineInterface, now: typeof seat, left: string): void {
  const hasMoved = now.columns !== seat.columns
  seat = now
  if (!now.isOverChat) hasReplied = false
  if (left !== '' && hasMoved) $.clock.after(0, () => lookLeft($).catch(() => undefined))
}

/** A name's color: red when it blocks on you (permission, error), yellow for a question, blue for a finish to review. */
function needsColor(r: PaneRow): 'error' | 'warning' | 'suggestion' | undefined {
  if (r.needsReason === 'permission' || r.needsReason === 'error') return 'error'
  if (r.needsReason === 'finished') return 'suggestion' // done, to review: not an alarm
  return r.needsReason === null ? undefined : 'warning'
}
