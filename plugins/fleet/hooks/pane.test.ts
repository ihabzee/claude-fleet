import { expect, test } from 'claude-code/testing'

import type { PaneRow } from '../types'
import {
  ACTIONS,
  BAR_CHROME,
  MAX_WIDTH,
  MIN_WIDTH,
  STOP,
  SEEN,
  WINDOW_NOTE,
  actionsFor,
  barLayout,
  barLineWidth,
  barRows,
  barTail,
  barTitle,
  buttonWidth,
  contentWidth,
  listRows,
  nextSelection,
  openHint,
  resultLabel,
  rowHead,
  selectedRow,
  wantedRows,
  wrapText,
} from './pane'

const row = (id: string, group = 'Idle', kind: PaneRow['kind'] = 'background'): PaneRow => ({
  sessionId: id, shortId: id.slice(0, 8), name: `session ${id}`, kind, folder: 'redcap', branch: null,
  status: 'idle', line: 'redcap', needsReason: null, group, result: '',
})

test('the bar keeps every line inside the pane, Stop apart from the four, at every width', () => {
  for (const width of [MIN_WIDTH, 28, 34, 40, 45, 50, 55, 60, 62, 64, 70, 80, 110, MAX_WIDTH]) {
    for (const tail of [buttonWidth(STOP.label), WINDOW_NOTE.length]) {
      const b = barLayout(width, tail)
      expect(b.lines.flat()).toEqual(ACTIONS.map(a => a.id)) // all four, in order, once
      b.lines.forEach((ids, i) => {
        const withTail = i === b.lines.length - 1 && !b.stopOwnLine
        expect(barLineWidth(ids, withTail ? tail : 0)).toBeLessThanOrEqual(width - BAR_CHROME)
      })
    }
  }
})

test('the bar is one line from 64 columns, Stop drops to its own line below, the four split at 40', () => {
  expect(barLayout(80, buttonWidth(STOP.label))).toEqual({ lines: [['open', 'msg', 'hand', 'ren']], stopOwnLine: false })
  expect(barLayout(64, buttonWidth(STOP.label)).stopOwnLine).toBe(false)
  expect(barLayout(62, buttonWidth(STOP.label))).toEqual({ lines: [['open', 'msg', 'hand', 'ren']], stopOwnLine: true })
  expect(barLayout(40, buttonWidth(STOP.label)).lines).toEqual([['open', 'msg', 'hand'], ['ren']])
  expect(barTail('background')).toBe(8)
  expect(barTail('interactive')).toBe(WINDOW_NOTE.length)
  expect(barRows(80)).toBe(8)
  expect(barRows(62)).toBe(9)
})

test('the selection follows the session id, never a position, and never slides to a neighbour', () => {
  const [a, b, c] = [row('a'), row('b'), row('c')]
  expect(nextSelection([a, b, c], undefined)).toBe('a') // never picked: the top row
  expect(nextSelection([], undefined)).toBe(undefined)
  expect(nextSelection([c, b, a], 'b')).toBe('b') // re-sorted: still b
  expect(nextSelection([c, b, a], 'a')).toBe('a')
  expect(nextSelection([a, c], 'b')).toBe('') // b closed: none, not a or c
  expect(nextSelection([a, b, c], '')).toBe('') // none stays none until the person picks
  expect(selectedRow([a, b], 'b')?.sessionId).toBe('b')
  expect(selectedRow([a, b], '')).toBe(null)
  expect(selectedRow([a, b], 'gone')).toBe(null)
})

test('the bar title keeps the name whole and drops the rest before cutting it', () => {
  const r = { name: 'OOM restarts on som-prod', status: 'permission: Bash · 12m', folder: 'redcap-deploy-gcp' }
  expect(barTitle(r, 120)).toEqual({ name: r.name, suffix: '· permission: Bash · 12m · redcap-deploy-gcp' })
  const narrow = barTitle(r, 60)
  expect(narrow.name).toBe(r.name)
  expect(2 + narrow.name.length + 1 + narrow.suffix.length).toBeLessThanOrEqual(60 - BAR_CHROME)
  expect(barTitle(r, 32)).toEqual({ name: r.name, suffix: '' })
  expect(barTitle({ ...r, name: 'x'.repeat(80) }, 40).name.length).toBe(40 - BAR_CHROME - 2)
})

test('content width is clamped to 22..120; the pane asks for its rows, capped', () => {
  expect(contentWidth(24)).toBe(22) // the dock's narrowest body
  expect(contentWidth(10)).toBe(MIN_WIDTH)
  expect(contentWidth(82)).toBe(80)
  expect(contentWidth(300)).toBe(120)
  const fourteen = Array.from({ length: 14 }, (_, i) => row(`s${i}`, i < 4 ? 'Needs you' : i < 8 ? 'Working' : 'Idle'))
  expect(listRows(fourteen)).toBe(3 * 2 + 14 * 2 + 11)
  expect(listRows([])).toBe(1)
  expect(wantedRows(fourteen, 80)).toBe(48)
  expect(wantedRows(fourteen.slice(0, 2), 80)).toBe(1 + (2 + 4 + 1) + 8)
})

test('a row head fits its width: name first, then status, else the status moves to the detail line', () => {
  const name = 'OOM restarts on som-prod'
  const status = 'permission: Bash · 12m'
  expect(rowHead(name, status, 119)).toEqual({ name, status, statusBelow: false })
  for (const inner of [21, 29, 37, 45, 60, 79, 119]) {
    const h = rowHead(name, status, inner)
    const used = 2 + h.name.length + (h.statusBelow ? 0 : 2 + h.status.length)
    expect(used).toBeLessThanOrEqual(inner)
    expect(h.name.length).toBeGreaterThanOrEqual(Math.min(name.length, 12))
    if (h.statusBelow) expect(h.status).toBe(status)
  }
  expect(rowHead(name, status, 21).statusBelow).toBe(true)
  expect(rowHead('Jen request', 'question · 40m', 37)).toEqual({ name: 'Jen request', status: 'question · 40m', statusBelow: false })
})

test('a result wraps into at most 3 lines of the bar, each inside its width, cut with … when longer', () => {
  const text = 'Policy + LB built and tested; waiting on DNS owner for cert CNAMEs, then flip the frontend and watch the 403 rate'
  for (const width of [18, 30, 56, 104]) {
    const lines = wrapText(text, width)
    expect(lines.length).toBeLessThanOrEqual(3)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(width)
  }
  expect(wrapText(text, 104)).toEqual([
    'Policy + LB built and tested; waiting on DNS owner for cert CNAMEs, then flip the frontend and watch the',
    '403 rate',
  ])
  expect(wrapText(text, 30).at(-1)?.endsWith('…')).toBe(true)
  expect(wrapText('a'.repeat(25), 10)).toEqual(['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaa'])
  expect(wrapText('', 20)).toEqual([])
})

test('a finished row gets Seen first; Open says what it does, with the shell command when it fits', () => {
  expect(actionsFor({ needsReason: 'finished' }).map(a => a.id)).toEqual(['seen', 'open', 'msg', 'hand', 'ren'])
  expect(actionsFor({ needsReason: 'question' })).toEqual(ACTIONS)
  expect(actionsFor({ needsReason: null })).toEqual(ACTIONS)
  const b = barLayout(62, buttonWidth(STOP.label), actionsFor({ needsReason: 'finished' }))
  expect(b.lines.flat()).toEqual(['seen', 'open', 'msg', 'hand', 'ren'])
  b.lines.forEach(ids => expect(barLineWidth(ids)).toBeLessThanOrEqual(62 - BAR_CHROME))
  expect(SEEN.label).toBe('Seen')
  expect([resultLabel({ needsReason: 'finished' }), resultLabel({ needsReason: null })]).toEqual(['Result', 'Latest'])
  const bg = { kind: 'background' as const, shortId: '1ab7a221' }
  expect(openHint(bg, 104)).toBe('Open: this terminal switches to it; ← then Esc comes back here · or: claude attach 1ab7a221')
  expect(openHint(bg, 70)).toBe('Open: this terminal switches to it; ← then Esc comes back here')
  expect(openHint(bg, 30).length).toBeLessThanOrEqual(30)
  expect(openHint({ kind: 'interactive', shortId: 'x' }, 104)).toBe('A Terminal window: switch to it to answer.')
})
