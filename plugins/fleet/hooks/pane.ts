// The fleet pane's layout, pure: which session the action bar acts on, how the bar's buttons fall into lines at a
// given width, and how tall the pane asks to open. brain-hooks.tsx draws what these decide.
import type { PaneRow } from '../types'
import { clip } from './card'

/**
 * The action bar's buttons, in order. Remove comes last and stands apart (DECISIONS: pane rows, Remove). Widths are
 * what the terminal draws: `[ label ]`.
 */
export const ACTIONS = [
  { id: 'open', label: 'Open' },
  { id: 'msg', label: 'Message' },
  { id: 'hand', label: 'Hand off' },
  { id: 'ren', label: 'Rename' },
] as const
/**
 * The bar's last button: it takes the session out of the fleet (`claude stop` when it runs, then `claude rm`).
 * `Stop & remove` on a running session when that label costs the bar no extra line, else `Remove` (removeLabel).
 */
export const REMOVE = { id: 'remove', label: 'Remove', long: 'Stop & remove' } as const
/**
 * For a finished session (the Review group), in Open's place: shows it, so its whole last reply is there to read in the
 * real transcript, and marks it seen once the person moves on. Open would show the same, so a Review row has Read only.
 */
export const READ = { id: 'read', label: 'Read' } as const
/** For a session with a window of its own, in Open's place: brings the app it runs in forward (`Show PhpStorm`). */
export const SHOW = { id: 'show', label: 'Show it' } as const
/** The quiet way to clear a finished one without opening it: a dim, bracketless control on the bar's title line. */
export const DISMISS = { id: 'dismiss', label: 'Dismiss' } as const

export type Action = { readonly id: string; readonly label: string }

/**
 * Where a session can be shown from here. `isSplit`: this brain has its own split window (scripts/brain), so a click,
 * Open and Read show it on the left. `isOnLeft`: it is there now. `canSwitch`: Open and Read switch this whole terminal
 * to it (an interactive brain). With none of them, they copy its attach command.
 */
export type Where = { isSplit: boolean; isOnLeft: boolean; canSwitch: boolean }

/** The bar's primary (accented) button: Read for a finished session, Show for one with its own window, else Open. */
export const primaryAction = (r: Pick<PaneRow, 'kind' | 'needsReason'>): string =>
  r.kind === 'interactive' ? SHOW.id : r.needsReason === 'finished' ? READ.id : 'open'

/**
 * The bar's frame: one neutral selection colour in every state. Red is for Remove and danger only; how much a session
 * needs you shows on its name (red, yellow, blue), never on the frame around the selection.
 */
export const BAR_BORDER = 'suggestion'

/**
 * The bar's buttons for a row, Remove aside. The first says how to see it: Open; Read for a finished one; `Show PhpStorm`
 * for one with a window of its own (none when its app isn't known); none for the one on the left, which is there to see.
 */
export function actionsFor(r: Pick<PaneRow, 'kind' | 'needsReason' | 'app'>, w: Pick<Where, 'isOnLeft'>, paneWidth: number): readonly Action[] {
  const rest = ACTIONS.filter(a => a.id !== 'open')
  if (r.kind === 'interactive') {
    if (r.app === null) return rest
    const label = `Show ${r.app.name}`
    return [{ id: SHOW.id, label: buttonWidth(label) <= paneWidth - BAR_CHROME ? label : SHOW.label }, ...rest]
  }
  if (w.isOnLeft) return rest
  return r.needsReason === 'finished' ? [READ, ...rest] : ACTIONS
}

/**
 * The width the pane draws in: the body less a margin, at most 120 so that on a wide pane a row's status stays near
 * its name (the eye doesn't cross 200 columns to pair them). The floor is the dock's narrowest body (24) less the
 * margin: a floor above the real body cuts the right edge off (seen in the fullscreen dock at 40).
 */
export const MIN_WIDTH = 22
export const MAX_WIDTH = 120
/** The dock width the pane asks for: a bar (the four, `Stop & remove` apart) on one roomy row, plus margins. */
export const WANTED_COLUMNS = 80
export const contentWidth = (bodyColumns: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, bodyColumns - 2))

/**
 * Cells between two buttons of the bar: 2 when the whole bar fits on one row so, else 1 (still a clear gap: the
 * misclicks came from `][` with none) to keep one row; the bar wraps only when even that doesn't fit. STOP_GAP is the
 * least between the last button and Remove, which the row pushes to its right edge.
 */
export const BUTTON_GAP = 2
export const TIGHT_GAP = 1
export const STOP_GAP = 3

/** Cells the bar's border and padding take from the pane width. */
export const BAR_CHROME = 4

export const buttonWidth = (label: string): number => label.length + 4

/** The cells a line of buttons takes; NOTHING_ELSE stands among them as plain text, without a button's brackets. */
export const lineWidth = (labels: readonly string[], gap = BUTTON_GAP): number =>
  labels.reduce((sum, l) => sum + (l === NOTHING_ELSE ? l.length : buttonWidth(l)), 0) + gap * Math.max(0, labels.length - 1)

/** Buttons, by label, on as few lines of at most `width` cells as they take. */
export function flow(labels: readonly string[], width: number): string[][] {
  const lines: string[][] = []
  for (const l of labels) {
    const last = lines.at(-1)
    if (last !== undefined && lineWidth([...last, l]) <= width) last.push(l)
    else lines.push([l])
  }
  return lines
}

/** The label of the header's grouping button; its longer form is what the header keeps room for. */
export const groupLabel = (by: 'status' | 'project'): string => `Group: ${by}`

/**
 * The header's bulk action: removes every stopped or finished background session, after one confirmation.
 * `Remove stopped (N)`, or `Remove N stopped` (two cells less) where that doesn't fit the pane: at N >= 10 the
 * dock's narrowest width (22) is one cell short of `[ Remove stopped (10) ]`.
 */
export function removeStoppedLabel(n: number, width = Infinity): string {
  const full = `Remove stopped (${n})`
  return buttonWidth(full) <= width ? full : `Remove ${n} stopped`
}

/**
 * The header's lines at this width (DECISIONS "Remove"): `inline`, the buttons beside the count, else under it in as few
 * lines as they take; `removeOwnLine`, "Remove stopped (N)" on a line of its own under the other buttons rather than
 * past the pane's edge. It stands STOP_GAP apart from them, as Remove does in the bar. `removable` 0 draws no such
 * button. The grouping button is measured at its longest, so a press on it never moves the others.
 */
export type HeaderLayout = { inline: boolean; lines: string[][]; removeOwnLine: boolean }

export function headerLayout(headerLength: number, width: number, labels: readonly string[], removable: number): HeaderLayout {
  const measured = labels.map(l => (l === groupLabel('status') ? groupLabel('project') : l))
  const remove = removable === 0 ? 0 : STOP_GAP + buttonWidth(removeStoppedLabel(removable, width))
  if (headerLength + 2 + lineWidth(measured) + remove <= width) return { inline: true, lines: [[...labels]], removeOwnLine: false }
  const flowed = flow(measured, width)
  let i = 0
  const lines = flowed.map(line => line.map(() => labels[i++] ?? ''))
  return { inline: false, lines, removeOwnLine: remove > 0 && lineWidth(flowed.at(-1) ?? []) + remove > width }
}

/** The rows the header takes as headerLayout lays it out: the count, the button lines, Remove stopped's own line. */
export const headerRows = (l: HeaderLayout): number => (l.inline ? 1 : 1 + l.lines.length + (l.removeOwnLine ? 1 : 0))

/**
 * The bar's buttons as drawn lines and the gap between them: one row with Remove when it fits (roomy, else tight);
 * otherwise as many as fit per line at the roomy gap, Remove on the last line when it fits there, else its own.
 */
export type BarLayout = { lines: string[][]; stopOwnLine: boolean; gap: number }

/** `tail`: the width of what ends the bar (Remove, or the note an interactive row has in its place), 0 for none. */
export function barLayout(paneWidth: number, tail: number, actions: readonly Action[] = ACTIONS): BarLayout {
  const inner = paneWidth - BAR_CHROME
  const ids = actions.map(a => a.id)
  const end = Math.min(tail, inner)
  for (const gap of [BUTTON_GAP, TIGHT_GAP]) {
    if (barLineWidth(actions, end, gap) <= inner) return { lines: [ids], stopOwnLine: false, gap }
  }
  const lines: string[][] = []
  let line: string[] = []
  let used = 0
  for (const a of actions) {
    const w = buttonWidth(a.label)
    const need = line.length === 0 ? w : used + BUTTON_GAP + w
    if (line.length > 0 && need > inner) {
      lines.push(line)
      line = [a.id]
      used = w
    } else {
      line.push(a.id)
      used = need
    }
  }
  lines.push(line)
  if (tail === 0) return { lines, stopOwnLine: false, gap: BUTTON_GAP }
  return { lines, stopOwnLine: used + STOP_GAP + end > inner, gap: BUTTON_GAP }
}

/** The width a bar line takes as drawn, with `tail` (Remove or its note) when it sits on that line. */
export function barLineWidth(actions: readonly Action[], tail = 0, gap = BUTTON_GAP): number {
  const base = lineWidth(actions.map(a => a.label), gap)
  return tail === 0 ? base : base + STOP_GAP + tail
}

/** What a session with its own window has where Remove would be: the brain can't stop it. */
export const windowNote = (r: Pick<PaneRow, 'app'>): string => (r.app === null ? 'close its window to stop' : `close it in ${r.app.name} to stop`)

const barLines = (b: BarLayout): number => b.lines.length + (b.stopOwnLine ? 1 : 0)

/** What the bar's layout reads of a row. */
type BarRow = Pick<PaneRow, 'kind' | 'isStopped' | 'needsReason' | 'app'>

/**
 * Remove's label for this row at this width: `Remove` on a stopped session (nothing to stop), and on a running one
 * `Stop & remove`, so it reads as more than a stop, unless that label would cost the bar a line `Remove` doesn't.
 */
export function removeLabel(r: BarRow, paneWidth: number, w: Pick<Where, 'isOnLeft'>): string {
  if (r.isStopped) return REMOVE.label
  const actions = actionsFor(r, w, paneWidth)
  const long = barLayout(paneWidth, buttonWidth(REMOVE.long), actions)
  const short = barLayout(paneWidth, buttonWidth(REMOVE.label), actions)
  return barLines(long) === barLines(short) ? REMOVE.long : REMOVE.label
}

/** The width of what ends the bar for this row: its Remove button, or a window's note. */
export const barTail = (r: BarRow, paneWidth: number, w: Pick<Where, 'isOnLeft'>): number =>
  r.kind === 'background' ? buttonWidth(removeLabel(r, paneWidth, w)) : windowNote(r).length

/**
 * The selection after a refresh, by session id, never by position: unset (the pane never had one) takes the top
 * row; a selected session that is gone becomes '' (none) rather than sliding to its neighbour; '' stays none
 * until the person picks a row.
 */
export function nextSelection(rows: readonly PaneRow[], selected: string | undefined): string | undefined {
  if (selected === undefined) return rows[0]?.sessionId
  if (selected === '') return ''
  return rows.some(r => r.sessionId === selected) ? selected : ''
}

export const selectedRow = (rows: readonly PaneRow[], selected: string | undefined): PaneRow | null =>
  selected === undefined || selected === '' ? null : (rows.find(r => r.sessionId === selected) ?? null)

/** Body rows the list takes: per group a label and a blank above it, per session two lines and a blank between. */
export function listRows(rows: readonly PaneRow[]): number {
  const groups = new Set(rows.map(r => r.group)).size
  return rows.length === 0 ? 1 : groups * 2 + rows.length * 2 + (rows.length - groups)
}

/**
 * The bar's rows at this width: border 2, title, up to RESULT_LINES of result, hint, the button lines, Remove's own
 * line. The default tail is the longest Remove label: the most a background row's bar can take.
 */
export function barRows(paneWidth: number, tail = buttonWidth(REMOVE.long)): number {
  const b = barLayout(paneWidth, tail)
  return 4 + RESULT_LINES + b.lines.length + (b.stopOwnLine ? 1 : 0)
}

/** How tall the pane asks to open inline: header, list and bar, capped (the surface caps it again). */
export function wantedRows(rows: readonly PaneRow[], paneWidth: number, cap = 48): number {
  return Math.min(cap, 1 + listRows(rows) + barRows(paneWidth))
}

/**
 * The bar's title, `▶ name · status · folder`, inside the bar's border and padding: the name first (cut only when it
 * alone overflows), then as much of the rest as fits, or none of it when under 8 cells are left.
 */
export function barTitle(r: Pick<PaneRow, 'name' | 'status' | 'folder'>, paneWidth: number): { name: string; suffix: string } {
  const room = paneWidth - BAR_CHROME - 2
  const name = clip(r.name, room)
  const rest = room - name.length - 1
  return { name, suffix: rest < 8 ? '' : clip(`· ${r.status} · ${r.folder}`, rest) }
}

/**
 * A row's first line, `▶ name … status`, in `inner` cells (the card's bar column already taken): the name keeps at
 * least 12 cells, the status what is left after two cells of gap. Under 6 cells left, the status moves to the start
 * of the detail line (`statusBelow`) rather than being cut to nothing.
 */
export function rowHead(name: string, status: string, inner: number): { name: string; status: string; statusBelow: boolean } {
  const room = inner - 2 // the ▶ mark or its blank
  if (name.length + 2 + status.length <= room) return { name, status, statusBelow: false }
  const statusRoom = room - 2 - Math.min(name.length, Math.max(12, room - 2 - status.length))
  if (statusRoom < 6) return { name: clip(name, room), status, statusBelow: true }
  const shownStatus = clip(status, statusRoom)
  return { name: clip(name, room - 2 - shownStatus.length), status: shownStatus, statusBelow: false }
}

/** At most this many lines of a selected row's result in the bar: the card's state is 160 characters at most. */
export const RESULT_LINES = 3

/**
 * Text cut into lines of at most `width` cells at spaces (a word longer than a line is cut), at most `max` lines,
 * the last ending in … when text is left over. The pane wraps itself, so the tests can check each line's width.
 */
export function wrapText(text: string, width: number, max = RESULT_LINES): string[] {
  const words = text.replace(/[ \t\r\n]+/g, ' ').trim().split(' ').filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    let w = word
    while (w.length > width) {
      if (line !== '') {
        lines.push(line)
        line = ''
      }
      lines.push(w.slice(0, width))
      w = w.slice(width)
    }
    if (w === '') continue
    if (line === '') line = w
    else if (line.length + 1 + w.length <= width) line = `${line} ${w}`
    else {
      lines.push(line)
      line = w
    }
  }
  if (line !== '') lines.push(line)
  if (lines.length <= max) return lines
  const kept = lines.slice(0, max)
  const last = kept[max - 1] ?? ''
  kept[max - 1] = last.length < width ? `${last}…` : `${last.slice(0, width - 1)}…`
  return kept
}

/** What the bar calls the selected row's latest state: a finished one's is its result. */
export const resultLabel = (r: Pick<PaneRow, 'needsReason'>): string => (r.needsReason === 'finished' ? 'Result' : 'Latest')

/** The bar's text line for a row: what its question dialog asks when one waits, else its latest state or result. */
export const barText = (r: Pick<PaneRow, 'needsReason' | 'result' | 'ask'>): string =>
  r.ask !== '' ? `Asks: ${r.ask}` : r.result === '' ? '' : `${resultLabel(r)}: ${r.result}`

/**
 * How Open (or Read, for a finished one) gets you there; the longest wording that fits wins. '' for the session on the
 * left: it is there to see.
 *
 * - In the brain's split window it shows on the left (DECISIONS "Session on the left").
 * - Where this terminal can switch (an interactive brain), it switches to the session, and then left arrow and Esc come
 *   back; the shell command is added when it fits too.
 * - Else (a background brain in a plain `claude attach`: the host hands a terminal only to an interactive session on
 *   this machine) Open and Read copy `claude attach <id>` (DECISIONS "Read, Dismiss").
 * - A session with its own window can't be attached: the app it runs in is named instead.
 */
export function openHint(r: Pick<PaneRow, 'kind' | 'shortId' | 'needsReason' | 'isStopped' | 'ask' | 'app'>, room: number, w: Where): string {
  const fits = (wordings: string[]): string => clip(wordings.find(t => t.length <= room) ?? wordings.at(-1) ?? '', room)
  if (r.kind === 'interactive') {
    if (r.app === null) return fits(["It has a window of its own, so it can't open here.", 'It has a window of its own.'])
    return fits([`It runs in ${r.app.name}, so it can't open here.`, `It runs in ${r.app.name}.`])
  }
  if (w.isOnLeft) return ''
  const verb = r.needsReason === 'finished' ? 'Read' : 'Open'
  if (w.isSplit) {
    if (r.isStopped) {
      return fits([`Stopped: ${verb} resumes it on the left; Message and Hand off need it running`, `Stopped: ${verb} resumes it on the left`,
        `Stopped: ${verb} resumes it`])
    }
    if (r.needsReason === 'finished') return fits(['Read shows it on the left; it leaves Review once you move on', 'Read shows it on the left'])
    const what = r.needsReason === 'question' && r.ask !== '' ? 'answers it on the left' : 'shows it on the left'
    return fits([`Open ${what}; so does a click on it in the list`, `Open ${what}`])
  }
  const command = `claude attach ${r.shortId}`
  if (!w.canSwitch) {
    const wordings = r.isStopped
      ? [`Stopped: ${verb} copies ${command} to resume it in a new terminal tab; Message and Hand off need it running`,
          `Stopped: ${verb} copies ${command} to resume it in a new terminal tab`, `Stopped: ${verb} copies ${command}`,
          `Stopped: ${verb} copies its attach command`]
      : r.needsReason === 'question' && r.ask !== ''
        ? [`${verb}: copies ${command} to answer it in a new terminal tab`, `${verb}: copies ${command}`, `${verb}: copies its attach command`]
        : [`${verb}: copies ${command} to paste in a new terminal tab`, `${verb}: copies ${command}`, `${verb}: copies its attach command`]
    return clip(wordings.find(w => w.length <= room) ?? wordings.at(-1) ?? '', room)
  }
  const wordings = r.isStopped
    ? r.needsReason === 'finished'
      ? ['Stopped: Read resumes it and marks it seen; Message and Hand off need it running',
          'Stopped: Read resumes it and marks it seen', 'Stopped: Read resumes it']
      : ['Stopped: Open resumes it here (\u2190 then Esc returns); Message and Hand off need it running',
          'Stopped: Open resumes it; Message and Hand off need it running', 'Stopped: Open first to Message, Hand off',
          'Stopped: Open resumes it']
    : r.needsReason === 'question' && r.ask !== ''
      ? ['Open answers it here: this terminal switches to it; \u2190 then Esc comes back', 'Open answers it here (\u2190 then Esc returns)', 'Open answers it here']
    : r.needsReason === 'finished'
      ? ['Read: this terminal switches to it and marks it seen; \u2190 then Esc comes back here',
          'Read: opens it here, marks it seen; \u2190 then Esc returns',
          'Read: opens it here and marks it seen']
      : ['Open: this terminal switches to it; \u2190 then Esc comes back here', 'Open: switches this terminal to it']
  const shell = ` \u00b7 or: ${command}`
  const base = wordings.find(w => w.length <= room) ?? wordings.at(-1) ?? ''
  return base.length + shell.length <= room ? base + shell : clip(base, room)
}

/** The Review group's heading, after its count: what to do with these. */
export const REVIEW_HINT = 'done: Read to open the result'
export const REVIEW_CLICK_HINT = 'done: click one to read it'

/**
 * The line under the docked list's header: what a click does here, or how to get the window where one opens a session
 * (`isNarrow`: this is that window, but too narrow for two sides). That window can show the second for a moment as it
 * opens, so it is worded to be true there too.
 */
export function listHint(w: Pick<Where, 'isSplit' | 'canSwitch'>, hasTmux: boolean, width: number, isNarrow = false): string {
  if (w.isSplit) return clip(isNarrow ? 'To open sessions here, make this window wider' : 'Click a session to open it on the left', width)
  if (w.canSwitch) return ''
  return clip(hasTmux ? 'Sessions open here when you start the brain with: brain' : 'To open sessions here, install tmux and run: brain', width)
}

// --- the brain's window with a session on the left (DECISIONS "Session on the left") -----------------------------------
// The right side shows one of two things: the list, in the pane's full seat, or the brain's chat with a strip of
// buttons under it. The host leaves the full seat for any dialog, Esc or typed text, so the chat is what comes back.

/** Stands where Next was once nobody else waits, so that `Back` doesn't slide under a pointer that keeps clicking Next. */
export const NOTHING_ELSE = 'Nothing else needs you'
/** From the list: closes the left side, so the brain has the whole window. */
export const BACK = 'Back to the brain'
/** The same from the chat, where the brain is already in view. */
export const CLOSE_LEFT = 'Close left side'
/** From the chat: the list again. */
export const LIST = 'Fleet list'
/** The box under the list. It opens the brain's own prompt: @ files, /commands and pasted images work there only. */
export const ASK = 'Ask the brain\u2026'
export const REPLIED = 'The brain replied. Click to read it.'
export const SELF_ASKS = 'The brain needs you. Click to see what it asks.'
export const ASK_ROWS = 3

/**
 * The bar's buttons that can't work for this row, drawn dim and not pressable (a Button has no disabled state, so
 * they are plain text): Message and Hand off on a stopped session, which has no process to take a message or write a
 * brief. Open (or Read) resumes it first; the hint line says so.
 */
export function disabledActions(r: Pick<PaneRow, 'isStopped'>): ReadonlySet<string> {
  return new Set(r.isStopped ? ['msg', 'hand'] : [])
}

/** How "stopped" looks in a row: its own colour (the theme's purple), italic, never red and never idle's grey. */
export const STOPPED_STYLE = { color: 'merged', italic: true } as const

// --- the list window -----------------------------------------------------------------------------------------
// The list scrolls by itself while the header and the bar stay put: the pane draws a window of it and moves that on
// `ui.scroll` (DECISIONS "The list window").

/** The list as drawn, item by item: a group's heading, then its rows. */
export type ListItem = { kind: 'group'; label: string; count: number } | { kind: 'row'; row: PaneRow; first: boolean }

export function listItems(rows: readonly PaneRow[]): ListItem[] {
  const out: ListItem[] = []
  for (const label of [...new Set(rows.map(r => r.group))]) {
    const inGroup = rows.filter(r => r.group === label)
    out.push({ kind: 'group', label, count: inGroup.length })
    inGroup.forEach((row, i) => out.push({ kind: 'row', row, first: i === 0 }))
  }
  return out
}

/** Rows an item takes: a heading 2 (a blank above it), a session 2, and 1 more above it when not first in its group. */
export const itemHeight = (i: ListItem): number => (i.kind === 'group' ? 2 : i.first ? 2 : 3)

/** The lines the window keeps for its `↑ n more` and `↓ n more` marks, drawn always so its height never moves. */
export const SCROLL_MARKS = 2
/** The least of the list a pane shows between those: a session's two rows and the gap over them. */
export const LEAST_LIST = 3

/** How many items fit from `offset` in `avail` rows: at least one, while there are any. */
export function windowCount(heights: readonly number[], offset: number, avail: number): number {
  let used = 0
  let n = 0
  for (let i = offset; i < heights.length; i++) {
    const h = heights[i] ?? 0
    if (n > 0 && used + h > avail) break
    used += h
    n++
  }
  return n
}

/** The furthest the window may go: the first offset from which every remaining item fits. */
export function maxOffset(heights: readonly number[], avail: number): number {
  let used = 0
  for (let i = heights.length - 1; i >= 0; i--) {
    used += heights[i] ?? 0
    if (used > avail) return Math.min(heights.length - 1, i + 1)
  }
  return 0
}

/** The window's offset moved as little as it takes to show item `idx` (and its group heading, when that fits). */
export function ensureVisible(heights: readonly number[], offset: number, idx: number, avail: number): number {
  if (idx < 0) return offset
  if (idx < offset) return Math.max(0, idx - 1)
  let o = offset
  while (o < idx && o + windowCount(heights, o, avail) <= idx) o++
  return Math.min(o, maxOffset(heights, avail))
}

/** Items a scroll moves: a wheel tick one, a page key about a page (its rows over a session's three). */
export const scrollStep = (by: number): number => (by === 0 ? 0 : Math.sign(by) * Math.max(1, Math.round(Math.abs(by) / 3)))

/** The bar's text, in lines (barText). None for the session on the left: what it says is there to read. */
export const barTextLines = (r: Pick<PaneRow, 'needsReason' | 'result' | 'ask'>, width: number, w: Pick<Where, 'isOnLeft'>): string[] =>
  w.isOnLeft || barText(r) === '' ? [] : wrapText(barText(r), width - BAR_CHROME)

/**
 * The bar's rows as drawn: its border, its title line, its text lines, `noteLines` of hint (or of what Open just did),
 * the button lines and Remove's own line. What the list window has to leave it. In a short pane (`isShort`) the border
 * and the text go: the buttons are what the bar is for.
 */
export function barHeight(r: PaneRow | null, width: number, noteLines: number, w: Pick<Where, 'isOnLeft'>, isShort = false): number {
  if (r === null) return isShort ? 1 : 3
  const layout = barLayout(width, barTail(r, width, w), actionsFor(r, w, width))
  const around = isShort ? 0 : 2 + barTextLines(r, width, w).length
  return around + 1 + noteLines + layout.lines.length + (layout.stopOwnLine ? 1 : 0)
}

/** How long the bar keeps saying what Open or Read did instead of switching (DECISIONS "Read, Dismiss"). */
export const REACH_NOTE_MS = 3 * 60 * 1000

/**
 * The pane's line for what a click on Remove or Remove stopped came to (DECISIONS "Remove on click"): the tool's answer
 * in the pane's own voice (the person clicked; "the person declined" is the brain's wording), its first line only (a
 * worktree refusal lists files under it), wrapped to at most 3 lines by the caller.
 */
export function actionNote(answer: string): string {
  const first = answer.split('\n')[0] ?? ''
  return first
    .replace(/^The person declined\. Nothing was done\./, 'Cancelled: nothing removed.')
    .replace(/^The person declined\. Nothing was removed\./, 'Cancelled: nothing removed.')
    .replace(/:$/, '.') // a refusal's list under it is left out
}

/** While the confirmation is open: where to answer it (the dialog is in the brain's own window, under its prompt). */
export const ACTION_PENDING = 'Confirm in the dialog below the conversation.'

/**
 * What the bar says when Open or Read couldn't show the session: outside the brain's split window there is no left side,
 * and an attached background brain has no terminal to hand over (the host allows that only in an interactive session on
 * this machine), so the command is copied instead. Plain about it, never a silent no-op. `stays` (Read): it stays in
 * Review, not seen.
 */
export function reachNote(t: { kind: 'copied' | 'run'; shortId: string; stays: boolean }): string {
  const stays = t.stays ? ' It stays in Review until you open it.' : ''
  if (t.kind === 'copied') return `Copied: claude attach ${t.shortId}. Paste it in a new terminal tab to open it.${stays}`
  return `Couldn't copy. In a new terminal tab, run: claude attach ${t.shortId}${stays}`
}
