// The fleet pane's layout, pure: which session the action bar acts on, how the bar's buttons fall into lines at a
// given width, and how tall the pane asks to open. brain-hooks.tsx draws what these decide.
import type { PaneRow } from '../types'
import { clip } from './card'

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
 * The width the pane draws in: the body less a margin, at most 120 so that on a wide pane a row's status stays near
 * its name (the eye doesn't cross 200 columns to pair them). The floor is the dock's narrowest body (24) less the
 * margin: a floor above the real body cuts the right edge off (seen in the fullscreen dock at 40).
 */
export const MIN_WIDTH = 22
export const MAX_WIDTH = 120
/** The dock width the pane asks for: the bar on one line (64) plus the margin, with room to spare. */
export const WANTED_COLUMNS = 76
export const contentWidth = (bodyColumns: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, bodyColumns - 2))

/** Cells between two buttons of the bar, and the least between the last of them and Stop. */
export const BUTTON_GAP = 2
export const STOP_GAP = 4

/** Cells the bar's border and padding take from the pane width. */
export const BAR_CHROME = 4

export const buttonWidth = (label: string): number => label.length + 4

/**
 * What the header's `[ New ]  [ Group: project ]` take, with the gap before them. A header that leaves less room
 * than this draws them on the line below it rather than cutting the count.
 */
export const HEADER_BUTTONS = 2 + buttonWidth('New') + BUTTON_GAP + buttonWidth('Group: project')

/** The bar's buttons as drawn lines: as many of the four as fit per line, Stop on the last line when it fits there. */
export type BarLayout = { lines: string[][]; stopOwnLine: boolean }

/** `tail`: the width of what ends the bar (Stop, or the note an interactive row has in its place), 0 for none. */
export function barLayout(paneWidth: number, tail: number): BarLayout {
  const inner = paneWidth - BAR_CHROME
  const lines: string[][] = []
  let line: string[] = []
  let used = 0
  for (const a of ACTIONS) {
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
  if (tail === 0) return { lines, stopOwnLine: false }
  return { lines, stopOwnLine: used + STOP_GAP + Math.min(tail, inner) > inner }
}

/** The width a bar line takes as drawn, with `tail` (Stop or its note) when it sits on that line. */
export function barLineWidth(ids: readonly string[], tail = 0): number {
  const widths = ids.map(id => buttonWidth(ACTIONS.find(a => a.id === id)?.label ?? ''))
  const base = widths.reduce((s, w) => s + w, 0) + BUTTON_GAP * Math.max(0, widths.length - 1)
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

/** The bar's rows at this width: border 2, the title and hint lines, the button lines, Stop's own line if any. */
export function barRows(paneWidth: number, tail = buttonWidth(STOP.label)): number {
  const b = barLayout(paneWidth, tail)
  return 4 + b.lines.length + (b.stopOwnLine ? 1 : 0)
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
