// The brain's window, split (DECISIONS "Session on the left"). `scripts/brain` opens the brain in a tmux window of its
// own; a session the person clicks runs in a pane on its left (`claude attach <id>`). Pure: what to ask tmux, what its
// answers mean, and which waiting session comes next. left.ts runs these.
import type { PaneRow } from '../types'
import { clip } from './card'

/** A background session's short id as `claude agents` gives it: the only thing of a session that names what to run. */
export const isShortId = (id: string): boolean => /^[0-9a-f]{8}$/.test(id)

/** tmux, where a background session's PATH may lack Homebrew's folder. */
export const TMUX_BINS = ['tmux', '/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'] as const

/**
 * The tmux server of this brain's window, named after its background id (its job folder's name) as scripts/brain names
 * it: a brain finds its own window by it and never another's. Null outside a background session.
 */
export function splitSocket(jobDir: string | undefined): string | null {
  const id = (jobDir ?? '').replace(/\/+$/, '').split('/').at(-1) ?? ''
  return isShortId(id) ? `fleet-${id}` : null
}

export type Split = {
  /** The brain's own pane, by tmux id (`%0`). */
  brain: string
  /** The pane on the left and the session it shows, while there is one; `isDead`: it could not open, and says why. */
  left: { pane: string; sessionId: string; isDead: boolean } | null
  /** The whole window's columns. */
  width: number
  /** `claude`, as the person's shell found it. */
  claude: string
}

/** `@claude` last: its path may hold spaces. */
export const LIST_PANES = ['list-panes', '-t', 'fleet', '-F', '#{pane_id} #{window_width} #{pane_dead} #{@fleet} #{@session} #{@claude}']

/**
 * The window as tmux tells it. Each side is known by its own mark (`@fleet` brain or left), never by its place: when the
 * left one closes by itself, the brain's pane takes its index. No marked brain, no split: nothing is ever run on a guess.
 */
export function parsePanes(stdout: string): Split | null {
  let brain: Pick<Split, 'brain' | 'width' | 'claude'> | null = null
  let left: Split['left'] = null
  for (const line of stdout.split('\n')) {
    const m = /^(%\d+) (\d+) (\d*) (\w*) (\S*) (.*)$/.exec(line)
    if (m === null) continue
    const [, pane = '', width = '', dead = '', mark = '', sessionId = '', claude = ''] = m
    if (mark === 'brain') brain = { brain: pane, width: Number(width), claude: claude.trim() || 'claude' }
    if (mark === 'left') left = { pane, sessionId, isDead: dead === '1' }
  }
  return brain === null || brain.width < 1 ? null : { ...brain, left }
}

/** Under this many columns two sides are too narrow to read: the click selects, and the bar says so. */
export const MIN_SPLIT_COLUMNS = 80

/** The list's side: 80 columns at most, and less in a narrower window, so the session keeps the wider half. */
export const listColumns = (window: number): number => Math.min(80, Math.floor(window * 0.43))

/** The session's side: the rest, less the border between the two. */
export const leftColumns = (window: number): number => window - listColumns(window) - 1

/** The title over a session's side: its name, without what tmux would read as a style (`#`) or a new command (`;`). */
export const paneTitle = (name: string): string =>
  clip(name.replace(/[#;\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(), 60) || 'Session'

/** Several tmux commands in one call: each runs only while the ones before it worked. */
const chain = (...commands: string[][]): string[] => commands.flatMap((c, i) => (i === 0 ? c : [';', ...c]))

const mark = (pane: string, option: string, value: string): string[] => ['set-option', '-p', '-t', pane, option, value]

export type Shown = { sessionId: string; shortId: string; name: string }

/** Shows another session in the left pane there is: its width stays as the person dragged it. */
export const replaceLeft = (s: Split & { left: object }, r: Shown, home: string): string[] =>
  chain(
    ['respawn-pane', '-k', '-t', s.left.pane, '-c', home, s.claude, 'attach', r.shortId],
    mark(s.left.pane, '@session', r.sessionId),
    mark(s.left.pane, '@title', paneTitle(r.name)),
    ['select-pane', '-t', s.left.pane],
  )

/** Opens the left pane; tmux answers its id, which `markLeft` then names. The titles come first, so it is sized once. */
export const openLeft = (s: Split, r: Shown, home: string): string[] =>
  chain(
    ['set-option', '-w', '-t', s.brain, 'pane-border-status', 'top'],
    ['split-window', '-h', '-b', '-P', '-F', '#{pane_id}', '-l', String(leftColumns(s.width)), '-t', s.brain, '-c', home, s.claude, 'attach', r.shortId],
  )

/** The left pane's marks, on the id tmux gave: null when that is no pane id, or the brain's own. */
export function markLeft(stdout: string, s: Split, r: Shown): string[] | null {
  const pane = stdout.trim()
  if (!/^%\d+$/.test(pane) || pane === s.brain) return null
  return chain(mark(pane, '@fleet', 'left'), mark(pane, '@session', r.sessionId), mark(pane, '@title', paneTitle(r.name)))
}

export const focusPane = (pane: string): string[] => ['select-pane', '-t', pane]
export const closePane = (pane: string): string[] => ['kill-pane', '-t', pane]

// --- Next question -----------------------------------------------------------------------------------------------------

type Waiting = Pick<PaneRow, 'sessionId' | 'kind' | 'needsReason'>

/** Who waits on the person and can open on the left, the one there aside: questions first, then finishes to review. */
function waiting<R extends Waiting>(rows: readonly R[], left: string): { asks: R[]; reviews: R[] } {
  const here = rows.filter(r => r.kind === 'background' && r.needsReason !== null && r.sessionId !== left)
  return { asks: here.filter(r => r.needsReason !== 'finished'), reviews: here.filter(r => r.needsReason === 'finished') }
}

/**
 * The next session that waits on the person, and the round so far with it (`shown`: every session the left has had
 * since the round began, by a click too). The first one not shown yet; when all were, the round starts over. Never the
 * one on the left: right after an answer its row still says it waits, for a few seconds.
 */
export function nextWaiting<R extends Waiting>(rows: readonly R[], left: string, shown: readonly string[]): { row: R; shown: string[] } | null {
  const { asks, reviews } = waiting(rows, left)
  const all = [...asks, ...reviews]
  const fresh = all.find(r => !shown.includes(r.sessionId))
  const row = fresh ?? all[0]
  if (row === undefined) return null
  return { row, shown: [...(fresh === undefined ? [left] : shown), row.sessionId] }
}

/** The button for that: what kind it opens, and how many of the kind there are; '' when nobody waits. */
export function nextLabel(rows: readonly Waiting[], left: string, shown: readonly string[]): string {
  const next = nextWaiting(rows, left, shown)
  if (next === null) return ''
  const { asks, reviews } = waiting(rows, left)
  return next.row.needsReason === 'finished' ? `Next to review (${reviews.length})` : `Next question (${asks.length})`
}
