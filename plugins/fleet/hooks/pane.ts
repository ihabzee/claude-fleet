// The fleet pane's layout, pure: which session the action bar acts on, how the bar's buttons fall into lines at a
// given width, and how tall the pane asks to open. brain-hooks.tsx draws what these decide.
import type { PaneRow } from '../types'
import { cellWidth, clip } from './card'

/**
 * The action bar's buttons, in order. Stop comes last and stands apart (DECISIONS: pane rows). Widths are what the
 * terminal draws: `[ label ]`.
 */
export const ACTIONS = [
  { id: 'open', label: 'Open' },
  { id: 'msg', label: 'Message' },
  { id: 'hand', label: 'Hand off' },
  { id: 'ren', label: 'Rename' },
] as const
export const STOP = { id: 'stop', label: 'Stop' } as const
/**
 * For a finished session (the Review group), in Open's place: switches this terminal to it, so its whole last reply
 * is there to read in the real transcript, and marks it seen once the person comes back. Open would do the same
 * attach, so a Review row shows Read only.
 */
export const READ = { id: 'read', label: 'Read' } as const
/** The quiet way to clear a finished one without opening it: a dim, bracketless control on the bar's title line. */
export const DISMISS = { id: 'dismiss', label: 'Dismiss' } as const

export type Action = { readonly id: string; readonly label: string }

/** The bar's primary (accented) button: Read for a finished session, Open for any other. */
export const primaryAction = (r: Pick<PaneRow, 'needsReason'>): string => (r.needsReason === 'finished' ? READ.id : 'open')

/**
 * The bar's frame: one neutral selection colour in every state. Red is for Stop and danger only; how much a session
 * needs you shows on its name (red, yellow, blue), never on the frame around the selection.
 */
export const BAR_BORDER = 'suggestion'

/** The bar's buttons for a row, Stop aside: a finished one has Read where the others have Open. */
export const actionsFor = (r: Pick<PaneRow, 'needsReason'>): readonly Action[] =>
  r.needsReason === 'finished' ? ACTIONS.map(a => (a.id === 'open' ? READ : a)) : ACTIONS

/**
 * The width the pane draws in: the body less a margin, at most 120 so that on a wide pane a row's status stays near
 * its name (the eye doesn't cross 200 columns to pair them). The floor is the dock's narrowest body (24) less the
 * margin: a floor above the real body cuts the right edge off (seen in the fullscreen dock at 40).
 */
export const MIN_WIDTH = 22
export const MAX_WIDTH = 120
/** The dock width the pane asks for: a Review bar (Seen and the four, Stop apart) on one roomy row, plus margins. */
export const WANTED_COLUMNS = 80
export const contentWidth = (bodyColumns: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, bodyColumns - 2))

/**
 * Cells between two buttons of the bar: 2 when the whole bar fits on one row so, else 1 (still a clear gap: the
 * misclicks came from `][` with none) to keep one row; the bar wraps only when even that doesn't fit. STOP_GAP is the
 * least between the last button and Stop, which the row pushes to its right edge.
 */
export const BUTTON_GAP = 2
export const TIGHT_GAP = 1
export const STOP_GAP = 3

/** Cells the bar's border and padding take from the pane width. */
export const BAR_CHROME = 4

export const buttonWidth = (label: string): number => label.length + 4

/**
 * What the header's `[ Focus ]  [ New ]  [ Group: project ]` take, with the gap before them. A header that leaves less room
 * than this draws them on the line below it rather than cutting the count.
 */
export const HEADER_BUTTONS = 2 + buttonWidth('Focus') + BUTTON_GAP + buttonWidth('New') + BUTTON_GAP + buttonWidth('Group: project')
/** The same in the focus view, which has no Focus button. */
export const FOCUS_HEADER_BUTTONS = 2 + buttonWidth('New') + BUTTON_GAP + buttonWidth('Group: project')

/**
 * The bar's buttons as drawn lines and the gap between them: one row with Stop when it fits (roomy, else tight);
 * otherwise as many as fit per line at the roomy gap, Stop on the last line when it fits there, else its own.
 */
export type BarLayout = { lines: string[][]; stopOwnLine: boolean; gap: number }

/** `tail`: the width of what ends the bar (Stop, or the note an interactive row has in its place), 0 for none. */
export function barLayout(paneWidth: number, tail: number, actions: readonly Action[] = ACTIONS): BarLayout {
  const inner = paneWidth - BAR_CHROME
  const ids = actions.map(a => a.id)
  const end = Math.min(tail, inner)
  for (const gap of [BUTTON_GAP, TIGHT_GAP]) {
    if (barLineWidth(ids, end, gap) <= inner) return { lines: [ids], stopOwnLine: false, gap }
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

/** The width a bar line takes as drawn, with `tail` (Stop or its note) when it sits on that line. */
export function barLineWidth(ids: readonly string[], tail = 0, gap = BUTTON_GAP): number {
  const widths = ids.map(id => buttonWidth([READ, ...ACTIONS].find(a => a.id === id)?.label ?? ''))
  const base = widths.reduce((s, w) => s + w, 0) + gap * Math.max(0, widths.length - 1)
  return tail === 0 ? base : base + STOP_GAP + tail
}

/** What an interactive session's bar shows where Stop would be: the brain can't stop a Terminal window. */
export const WINDOW_NOTE = 'close its window to stop'

/** The width of what ends the bar for this row. */
export const barTail = (kind: PaneRow['kind']): number => (kind === 'background' ? buttonWidth(STOP.label) : WINDOW_NOTE.length)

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

/** The bar's rows at this width: border 2, title, up to RESULT_LINES of result, hint, the button lines, Stop's own line. */
export function barRows(paneWidth: number, tail = buttonWidth(STOP.label)): number {
  const b = barLayout(paneWidth, tail)
  return 4 + RESULT_LINES + b.lines.length + (b.stopOwnLine ? 1 : 0)
}

/** How tall the pane asks to open inline: header, list and bar, capped (the surface caps it again). */
export function wantedRows(rows: readonly PaneRow[], paneWidth: number, cap = 48): number {
  return Math.min(cap, 1 + listRows(rows) + barRows(paneWidth))
}

/**
 * The bar's title, `▶ name · status · folder`, inside the bar's border and padding: the name first (cut only when it
 * alone overflows), then whole parts while they fit: the status's longest wording that fits, then the folder. Never a
 * part cut to a stub (`· r…`, docs/ux/layout.md §4).
 */
export function barTitle(r: Pick<PaneRow, 'name' | 'status' | 'folder'> & { statusFits?: readonly string[] }, paneWidth: number): { name: string; suffix: string } {
  const room = paneWidth - BAR_CHROME - 2
  const name = clip(r.name, room)
  const left = room - cellWidth(name)
  const status = (r.statusFits ?? [r.status]).find(s => 3 + cellWidth(s) <= left) ?? ''
  if (status === '') return { name, suffix: '' }
  const withFolder = `· ${status} · ${r.folder}`
  return { name, suffix: r.folder !== '' && 1 + cellWidth(withFolder) <= left ? withFolder : `· ${status}` }
}

/**
 * A row's first line, `▶ name … status`, in `inner` cells (the card's bar column already taken). `status` may give
 * its wordings longest first (PaneRow.statusFits): the longest that fits beside the whole name wins; else the name
 * gives way, keeping at least 12 cells, beside the longest that fits then. Under that, the status moves to the start
 * of the detail line (`statusBelow`) rather than being cut.
 */
export function rowHead(name: string, status: string | readonly string[], inner: number): { name: string; status: string; statusBelow: boolean } {
  const fits = typeof status === 'string' ? [status] : status.length === 0 ? [''] : status
  const room = inner - 2 // the ▶ mark or its blank
  const nameW = cellWidth(name)
  for (const s of fits) if (nameW + 2 + cellWidth(s) <= room) return { name, status: s, statusBelow: false }
  for (const s of fits) {
    const left = room - 2 - cellWidth(s)
    if (left >= Math.min(12, nameW)) return { name: clip(name, left), status: s, statusBelow: false }
  }
  return { name: clip(name, room), status: fits[0] ?? '', statusBelow: true }
}

/**
 * Parts joined with ` · ` in `room` cells, whole parts only: the first is cut when it alone doesn't fit (with …), a
 * later one is left out rather than cut, so a line never ends in a stub like `· ⎇…` (docs/ux/layout.md §4).
 */
export function fitParts(parts: readonly string[], room: number): string {
  let out = ''
  for (const part of parts) {
    if (out === '') {
      out = cellWidth(part) <= room ? part : room >= 4 ? clip(part, room) : ''
      if (out !== part) return out
      continue
    }
    const next = `${out} · ${part}`
    if (cellWidth(next) > room) return out
    out = next
  }
  return out
}

/**
 * A one-line row (a short pane, docs/ux/layout.md §2): `▶ name  summary…  status`, the names padded to `nameCol` so the
 * summaries line up. The summary is what it does (or asks); it shows only with 10 cells or more for it.
 */
export function oneLine(
  r: Pick<PaneRow, 'name' | 'statusFits' | 'status' | 'summary'>,
  inner: number,
  nameCol = 0,
): { name: string; summary: string; status: string } {
  const fits = r.statusFits.length > 0 ? r.statusFits : [r.status]
  const head = rowHead(r.name, fits, inner)
  const col = Math.min(Math.max(nameCol, cellWidth(head.name)), inner - 2)
  const roomFor = (status: string) => inner - 2 - col - 2 - (status === '' ? 0 : cellWidth(status) + 2)
  // The longest wording that leaves the summary room (24 cells, or all of it): under its heading, `working` or `idle`
  // says less than what it is doing, so a short row keeps `12m` and the summary.
  const want = Math.min(cellWidth(r.summary), 24)
  const fitting = fits.filter(s => cellWidth(head.name) + 2 + cellWidth(s) <= inner - 2)
  // Else the shortest wording, for the most summary.
  const status = head.statusBelow ? '' : (fitting.find(s => roomFor(s) >= want) ?? fitting.at(-1) ?? head.status)
  const room = roomFor(status)
  const summary = r.summary !== '' && room >= 10 ? clip(r.summary, room) : ''
  const name = summary === '' ? head.name : head.name + ' '.repeat(Math.max(0, col - cellWidth(head.name)))
  return { name, summary, status }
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
 * How Open (or Read, for a finished one) gets you there, as seen in the rig (DECISIONS "Review", "Read"): this
 * terminal switches to the session, and then left arrow and Esc come back to the brain. The longest wording that fits
 * wins; the shell command is added when it fits too. A window can't be attached.
 *
 * `canSwitch` false: this terminal can't be handed over (a background brain viewed with `claude attach`: the host gives
 * a terminal only to an interactive session on this machine), so Open and Read copy `claude attach <id>`, and the hint
 * says that instead (DECISIONS "Filter").
 */
export function openHint(r: Pick<PaneRow, 'kind' | 'shortId' | 'needsReason' | 'isStopped' | 'ask'>, room: number, canSwitch = true): string {
  if (r.kind === 'interactive') return clip('A Terminal window: switch to it to answer.', room)
  const verb = r.needsReason === 'finished' ? 'Read' : 'Open'
  const command = `claude attach ${r.shortId}`
  if (!canSwitch) {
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

/**
 * The focus view (the pane in the full window): the selected session's preview on the left, the list on the right.
 * Two columns from 95 columns of body, the list 44 to 64 wide; under that, the preview stacks above the list.
 */
export const FOCUS_GAP = 3
export const FOCUS_LIST_MIN = 44
export const FOCUS_LIST_MAX = 64
export const FOCUS_PREVIEW_MIN = 46
export type FocusLayout = { columns: true; previewWidth: number; listWidth: number } | { columns: false; width: number }

export function focusLayout(bodyColumns: number): FocusLayout {
  const total = Math.max(MIN_WIDTH, bodyColumns - 2)
  if (total < FOCUS_LIST_MIN + FOCUS_GAP + FOCUS_PREVIEW_MIN) return { columns: false, width: Math.min(total, MAX_WIDTH) }
  const listWidth = Math.min(FOCUS_LIST_MAX, Math.max(FOCUS_LIST_MIN, Math.floor(total * 0.4)))
  return { columns: true, listWidth, previewWidth: Math.min(MAX_WIDTH, total - FOCUS_GAP - listWidth) }
}

/** The preview's heading: what it is, and that it is the card, not the session. */
export const PREVIEW_HEADING = 'Previewing \u00b7 card only (Open shows the session itself)'

/**
 * The preview's fields for one session, from its card and `claude agents` only (DECISIONS "Focus"): never its
 * transcript, its last reply beyond the card's one state line, tool output or diffs. Fields it doesn't have are left
 * out. The latest state, or what a question dialog asks, is in the bar below the fields, whole (not twice).
 */
export function previewLines(
  r: Pick<PaneRow, 'kind' | 'folder' | 'branch' | 'shortId' | 'isStopped' | 'status' | 'name' | 'result' | 'preview'>,
): { label: string; value: string }[] {
  const p = r.preview
  const out: { label: string; value: string }[] = []
  out.push({ label: 'Status', value: r.isStopped ? 'stopped (its process is gone; Open resumes it)' : r.status })
  if (p.title !== '' && p.title !== r.name) out.push({ label: 'Title', value: p.title })
  if (p.topic !== '' && p.topic !== r.result) out.push({ label: 'Topic', value: p.topic }) // the bar shows the result
  const where = [r.folder, r.branch === null ? '' : `\u2387 ${r.branch}`, p.worktree === null ? '' : 'worktree'].filter(Boolean).join(' \u00b7 ')
  out.push({ label: 'Where', value: where })
  out.push({ label: 'Kind', value: r.kind === 'interactive' ? 'Terminal window' : 'background' })
  const forWhom = [p.who ?? '', p.ticket ?? '', p.pids.length === 0 ? '' : `PID ${p.pids.join(', ')}`].filter(Boolean).join(' \u00b7 ')
  if (forWhom !== '') out.push({ label: 'For', value: forWhom })
  if (p.ledgerOpen > 0) out.push({ label: 'Fix-ledger', value: `${p.ledgerOpen} open item${p.ledgerOpen === 1 ? '' : 's'}` })
  const times = [p.startedAgo === '' ? '' : `started ${p.startedAgo} ago`, p.updatedAgo === '' ? '' : `card updated ${p.updatedAgo} ago`]
  if (times.some(Boolean)) out.push({ label: 'When', value: times.filter(Boolean).join(' \u00b7 ') })
  if (!p.hasCard) out.push({ label: 'Card', value: 'none: the fleet mod is not loaded in it' })
  out.push({ label: 'Id', value: r.kind === 'interactive' ? r.shortId : `${r.shortId} \u00b7 claude attach ${r.shortId}` })
  return out
}

/** Cells a preview label takes, with its gap: the longest label is "Fix-ledger". */
export const PREVIEW_LABEL = 12

// --- the focus view's own list window ------------------------------------------------------------------------
// In the focus view the list scrolls by itself while the preview stays put. A scrolling Box may have nothing beside
// it, so the pane draws a window of the list and moves it on `ui.scroll` (DECISIONS "Focus").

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

/**
 * How densely the list draws, roomiest first (DECISIONS "Height budget"): the pane goes down this scale only when the
 * fleet doesn't fit.
 * - 0: every row on 2 lines (name and status, then what it does), a blank between rows and above each heading.
 * - 1: a row that needs you keeps its 2 lines (the second is the why); the others take 1 line.
 * - 2: every row on 1 line; a blank above each heading.
 * - 3: every row on 1 line; no blanks.
 */
export type Density = 0 | 1 | 2 | 3

/** The lines a session row takes at this density. */
export const rowLines = (r: Pick<PaneRow, 'needsReason'>, d: Density): 1 | 2 => (d === 0 || (d === 1 && r.needsReason !== null) ? 2 : 1)

/**
 * An item's rows as drawn: its own (`h`) and the blank above it (`gap`), which the first item drawn never has (so the
 * window never opens on a blank). `heading` marks a group's heading, which a window never ends on.
 */
export type Sized = { h: number; gap: number; heading: boolean }

export function sizeItems(items: readonly ListItem[], d: Density): Sized[] {
  return items.map(i => {
    if (i.kind === 'group') return { h: 1, gap: d === 3 ? 0 : 1, heading: true }
    const h = rowLines(i.row, d)
    return { h, gap: h === 2 && !i.first ? 1 : 0, heading: false }
  })
}

/** Rows items `from` to `from + n - 1` take as drawn, the first without its blank. */
export function spanRows(s: readonly Sized[], from: number, n: number): number {
  let rows = 0
  for (let i = from; i < from + n; i++) rows += (s[i]?.h ?? 0) + (i === from ? 0 : (s[i]?.gap ?? 0))
  return rows
}

const fitCount = (s: readonly Sized[], offset: number, room: number): number => {
  let n = 0
  while (offset + n < s.length && spanRows(s, offset, n + 1) <= room) n++
  return n
}

/**
 * The list window from `offset` in `avail` rows: as many whole items as fit, with a `↑ n more` row only when something
 * is above and a `↓ n more` row only when something is below. `n` may be 0 (only a mark fits), and a window never ends
 * on a heading (its heading goes below the mark with its rows). `rows` is what it draws, never more than `avail`.
 */
export type ListWindow = { offset: number; n: number; up: boolean; down: boolean; rows: number }

export function listWindow(s: readonly Sized[], offset: number, avail: number): ListWindow {
  const total = s.length
  if (avail <= 0 || total === 0) return { offset, n: 0, up: false, down: false, rows: 0 }
  for (const up of offset > 0 ? [true, false] : [false]) {
    const room = avail - (up ? 1 : 0)
    if (room < 0) continue
    let n = fitCount(s, offset, room)
    if (offset + n < total) n = room >= 1 ? fitCount(s, offset, room - 1) : 0 // the ↓ mark takes a row
    while (n > 0 && s[offset + n - 1]?.heading === true) n--
    const down = offset + n < total
    const rows = (up ? 1 : 0) + spanRows(s, offset, n) + (down ? 1 : 0)
    if (rows <= avail) return { offset, n, up, down, rows }
  }
  return { offset, n: 0, up: false, down: offset < total, rows: offset < total ? 1 : 0 }
}

/** The furthest the window may go: the first offset from which it reaches the last item. */
export function maxOffset(s: readonly Sized[], avail: number): number {
  for (let o = 0; o < s.length; o++) if (!listWindow(s, o, avail).down) return o
  return Math.max(0, s.length - 1)
}

/** The window's offset moved as little as it takes to show item `idx` (and its group heading, when that fits too). */
export function ensureVisible(s: readonly Sized[], offset: number, idx: number, avail: number): number {
  if (idx < 0) return offset
  let o = Math.min(offset, maxOffset(s, avail))
  if (idx < o) o = idx > 0 && s[idx - 1]?.heading === true ? idx - 1 : idx
  while (o < idx) {
    const w = listWindow(s, o, avail)
    if (o + w.n > idx) break
    o++
  }
  return o
}

/** The sessions a window shows. */
export const windowSessions = (items: readonly ListItem[], w: ListWindow): number =>
  items.slice(w.offset, w.offset + w.n).filter(i => i.kind === 'row').length

/** Items a scroll moves: a wheel tick one, a page key about a page (its rows over a session's three). */
export const scrollStep = (by: number): number => (by === 0 ? 0 : Math.sign(by) * Math.max(1, Math.round(Math.abs(by) / 3)))

/** The rows the focus view's preview takes at this width, as drawn: what the stacked list has to leave it. */
export function previewRows(r: PaneRow | null, width: number, note = '', queued = false): number {
  if (r === null) return 1 + 1 + barHeight(null, width, { inPreview: true })
  return 1 + 1 + 1 + 1 + previewLines(r).length + 1 + barHeight(r, width, { inPreview: true, note, queued })
}

/**
 * What the bar draws besides its border and buttons, so a short pane can trim it (DECISIONS "Height budget"):
 * `textLines` of Latest, Result or Asks at most; the how-to line (`hint`); what Open or Read just did (`note`), on 2
 * lines with the hint shown, else on 1. Under the focus view's preview there is no title line, only a Review item's
 * Dismiss and, while anything needs you (`queued`), [ Next ].
 */
export type BarTrim = { textLines?: number; hint?: boolean; note?: string; inPreview?: boolean; queued?: boolean }

export const barTextLines = (r: PaneRow, width: number, textLines = RESULT_LINES): string[] =>
  barText(r) === '' || textLines <= 0 ? [] : wrapText(barText(r), width - BAR_CHROME, textLines)

export const barNoteLines = (note: string, width: number, hint = true): string[] =>
  note === '' ? [] : wrapText(note, width - BAR_CHROME, hint ? 2 : 1)

/** The bar's rows as drawn: border, title, text, hint or note, button lines and Stop's own line. */
export function barHeight(r: PaneRow | null, width: number, trim: BarTrim = {}): number {
  if (r === null) return 3
  const hint = trim.hint ?? true
  const title = trim.inPreview === true ? (r.needsReason === 'finished' || trim.queued === true ? 1 : 0) : 1
  const text = barTextLines(r, width, trim.textLines).length
  const note = trim.note !== undefined && trim.note !== '' ? barNoteLines(trim.note, width, hint).length : hint ? 1 : 0
  const layout = barLayout(width, barTail(r.kind), actionsFor(r))
  return 2 + title + text + note + layout.lines.length + (layout.stopOwnLine ? 1 : 0)
}

// --- the height budget ----------------------------------------------------------------------------------------
// Docked or below the conversation, the pane gets a fixed number of rows (below 110 columns in the fullscreen layout,
// a third of the window: 6 at 80x24). The action bar's button line must always be drawn; everything else gives way,
// in this order (DECISIONS "Height budget", docs/ux/layout.md §1).

/** The header's buttons: all three, without [ Group ] (the focus view keeps it), or none. */
export type HeaderButtons = 'all' | 'noGroup' | 'none'

export const headerButtonsWidth = (b: HeaderButtons, focusButton = true): number =>
  b === 'none'
    ? 0
    : 2 + (focusButton ? buttonWidth('Focus') + BUTTON_GAP : 0) + buttonWidth('New') + (b === 'all' ? BUTTON_GAP + buttonWidth('Group: project') : 0)

/** The header's rows: the count and the buttons on one line when they fit, else the buttons below it. */
export const headerRows = (header: string, width: number, b: HeaderButtons, focusButton = true): number =>
  b === 'none' || header.length + headerButtonsWidth(b, focusButton) <= width ? 1 : 2

export type DockPlan = {
  /** The line under the header when nothing is filtered (how to filter). A filtered pane always keeps its line. */
  hint: boolean
  buttons: HeaderButtons
  /** The brain's own wait: framed (3 rows) or one bold line. */
  selfFramed: boolean
  barHint: boolean
  textLines: number
  density: Density
  /** No list: the bar's title line steps through the sessions with [ < ] and [ > ]. */
  stepper: boolean
  /** The rows left for the list window (0 with the stepper). Negative only when not even the stepper fits. */
  listRows: number
}

export type DockInput = {
  bodyRows: number
  width: number
  header: string
  focusButton: boolean
  /** The filter line's rows when the conversation is filtered (1 or 2); 0 when it isn't. */
  filterRows: number
  hasSelf: boolean
  target: PaneRow | null
  /** What Open or Read just did for the selected session, '' when nothing. */
  note: string
  items: readonly ListItem[]
  /** The selected session's item, -1 when none. */
  selectedIdx: number
}

/** A list plan is good enough once it shows this many sessions (all of them, when there are fewer). */
export const MIN_SHOWN = 3

/** The rows a plan leaves the list, and the sessions the list then shows (the selected one kept in view). */
export function planRows(p: Omit<DockPlan, 'listRows'>, x: DockInput): { listRows: number; shown: number } {
  const above =
    headerRows(x.header, x.width, p.buttons, x.focusButton) +
    (x.filterRows > 0 ? x.filterRows : p.hint && x.items.length > 0 ? 1 : 0) +
    (x.hasSelf ? (p.selfFramed ? 3 : 1) : 0)
  const bar = x.items.length === 0 ? 0 : barHeight(x.target, x.width, { textLines: p.textLines, hint: p.barHint, note: x.note })
  const left = x.bodyRows - above - bar
  if (p.stepper) return { listRows: Math.min(0, left), shown: 0 }
  const s = sizeItems(x.items, p.density)
  const w = listWindow(s, ensureVisible(s, 0, x.selectedIdx, left), left)
  return { listRows: left, shown: windowSessions(x.items, w) }
}

/**
 * The docked pane's layout for the rows it has. Roomy while the whole fleet fits; when it doesn't, first the rows that
 * don't need you go to one line; then, while the list shows fewer than MIN_SHOWN sessions, the rest gives way in
 * order: the hint line, [ Group ], the bar's how-to line, Latest to one line, the brain's frame, every row to one line,
 * the blanks, and last the list itself (a stepper in the bar), then Latest and the header's buttons. Never the bar's
 * title or buttons.
 */
export function planDock(x: DockInput): DockPlan {
  const sessions = x.items.filter(i => i.kind === 'row').length
  const plan = (p: Omit<DockPlan, 'listRows'>): DockPlan & { shown: number } => ({ ...p, ...planRows(p, x) })
  let p = plan({ hint: true, buttons: 'all', selfFramed: true, barHint: true, textLines: RESULT_LINES, density: 0, stepper: false })
  if (sessions === 0 || (p.listRows >= 0 && p.shown === sessions)) return strip(p)
  const steps: ((q: Omit<DockPlan, 'listRows'>) => Omit<DockPlan, 'listRows'>)[] = [
    q => ({ ...q, density: 1 }),
    q => ({ ...q, hint: false }),
    q => ({ ...q, buttons: 'noGroup' }),
    q => ({ ...q, barHint: false }),
    q => ({ ...q, textLines: 1 }),
    q => ({ ...q, selfFramed: false }),
    q => ({ ...q, density: 2 }),
    q => ({ ...q, density: 3 }),
    q => ({ ...q, stepper: true }),
    q => ({ ...q, textLines: 0 }),
    q => ({ ...q, buttons: 'none' }),
  ]
  const enough = Math.min(sessions, MIN_SHOWN)
  for (const step of steps) {
    p = plan(step(p))
    if (p.listRows >= 0 && (p.stepper || p.shown >= enough)) return strip(p)
  }
  return strip(p)
}

const strip = (p: DockPlan & { shown: number }): DockPlan => {
  const { shown: _shown, ...plan } = p
  return plan
}

/** How long the bar keeps saying what Open or Read did instead of switching (DECISIONS "Filter", Open and Read). */
export const REACH_NOTE_MS = 3 * 60 * 1000
/** How long it says a fill is in the prompt, or offers Undo after a Dismiss (docs/ux/actions.md §4). */
export const SHORT_NOTE_MS = 10 * 1000

/** What the bar says right after a button filled the prompt: that the press did something, and what comes next. */
export const fillNote = (what: string): string => `In the prompt: ${what}. Return sends it to the brain, then confirm.`

/**
 * What the bar says when Open or Read couldn't switch this terminal to the session: in an attached background brain
 * there is no terminal to hand over (the host allows that only in an interactive session on this machine), so the
 * command is copied instead. Plain about it, never a silent no-op. `stays` (Read): it stays in Review, not seen.
 */
export function reachNote(t: { kind: 'copied' | 'run' | 'window'; shortId: string; stays: boolean }): string {
  const stays = t.stays ? ' It stays in Review until you open it.' : ''
  if (t.kind === 'window') return `It runs in its own Terminal window: switch to that window.${stays}`
  if (t.kind === 'copied') return `Copied: claude attach ${t.shortId}. Paste it in a new terminal tab to open it.${stays}`
  return `Couldn't copy. In a new terminal tab, run: claude attach ${t.shortId}${stays}`
}

// --- keyboard triage (docs/ux/actions.md §3) -----------------------------------------------------------------
// While the pane holds the keys (ctrl+x tab, or a click on its text), a letter presses a bar button: the same
// press as a click, so the confirmed path is unchanged. Stop and Dismiss have none: Shift is lost (S presses s), and a
// stray letter must never reach them.

/** The bar's hotkeys by action: Read takes Open's slot, as it takes its place. */
export const HOTKEYS: Readonly<Record<string, string>> = { open: 'o', read: 'o', msg: 'm', hand: 'h', ren: 'r' }
export const NEXT_KEY = 'n'

/** What needs you, then what waits for review, in the list's order: what [ Next ] walks. */
export const queueOf = (rows: readonly PaneRow[]): PaneRow[] => rows.filter(r => r.needsReason !== null)

/** Where the selected session is in that queue (1-based; 0 when it isn't in it), and how long the queue is. */
export function queuePos(rows: readonly PaneRow[], selectedId: string | undefined): { pos: number; total: number } {
  const q = queueOf(rows)
  return { pos: q.findIndex(r => r.sessionId === selectedId) + 1, total: q.length }
}

/** The session [ Next ] picks: the one after the selected in the queue (round to the first), else the queue's first. */
export function nextInQueue(rows: readonly PaneRow[], selectedId: string | undefined): PaneRow | null {
  const q = queueOf(rows)
  if (q.length === 0) return null
  const i = q.findIndex(r => r.sessionId === selectedId)
  return q[(i + 1) % q.length] ?? null
}

/** The right of the bar's title line: `2 of 4 · [ Next ]`, or `[ Next ]` alone when that doesn't fit. */
export function nextControl(pos: number, total: number, room: number): { count: string; show: boolean } {
  if (total === 0) return { count: '', show: false }
  const count = pos > 0 ? `${pos} of ${total}` : `${total} to handle`
  if (count.length + 3 + buttonWidth('Next') <= room) return { count, show: true }
  return { count: '', show: buttonWidth('Next') <= room }
}

/** The line under the header while the pane holds the keys: which letters do what (`o` is Read on a finished one). */
export function keysHint(width: number, primary = 'Open'): string {
  const wordings = [
    `Keys: o ${primary} · m Message · h Hand off · r Rename · n Next · Esc back`,
    `Keys: o ${primary} · m Message · h Hand off · r Rename · n Next`,
    'Keys: o m h r · n Next · Esc back',
    'Keys: o m h r · n',
  ]
  return clip(wordings.find(w => w.length <= width) ?? wordings.at(-1) ?? '', width)
}
