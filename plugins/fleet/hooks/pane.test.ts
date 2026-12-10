import { expect, test } from 'claude-code/testing'

import type { PaneRow } from '../types'
import {
  ACTIONS,
  barHeight,
  reachNote,
  BAR_BORDER,
  BAR_CHROME,
  MAX_WIDTH,
  MIN_WIDTH,
  STOP,
  DISMISS,
  READ,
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
  STOPPED_STYLE,
  disabledActions,
  barText,
  ensureVisible,
  focusLayout,
  headerRows,
  listItems,
  listWindow,
  maxOffset,
  MIN_SHOWN,
  planDock,
  planRows,
  rowLines,
  scrollStep,
  sizeItems,
  spanRows,
  openHint,
  previewLines,
  PREVIEW_HEADING,
  primaryAction,
  resultLabel,
  rowHead,
  selectedRow,
  WANTED_COLUMNS,
  wantedRows,
  wrapText,
  fitParts,
  keysHint,
  oneLine,
} from './pane'

const row = (id: string, group = 'Idle', kind: PaneRow['kind'] = 'background'): PaneRow => ({
  sessionId: id, shortId: id.slice(0, 8), name: `session ${id}`, kind, folder: 'redcap', branch: null,
  status: 'idle', statusFits: ['idle'], line: 'redcap', detail: ['redcap'], summary: '', isQuiet: false, needsReason: null, group, result: '', isStopped: false, ask: '',
  preview: { hasCard: false, title: '', topic: '', who: null, ticket: null, pids: [], ledgerOpen: 0, worktree: null, startedAgo: '', updatedAgo: '' },
})

test('the bar keeps every line inside the pane, Stop apart, at every width, with or without Read', () => {
  for (const width of [MIN_WIDTH, 28, 34, 40, 45, 50, 55, 56, 59, 60, 62, 64, 67, 68, 70, 72, 80, 110, MAX_WIDTH]) {
    for (const tail of [buttonWidth(STOP.label), WINDOW_NOTE.length]) {
      for (const actions of [ACTIONS, actionsFor({ needsReason: 'finished' })]) {
        const b = barLayout(width, tail, actions)
        expect(b.lines.flat()).toEqual(actions.map(a => a.id)) // all of them, in order, once
        b.lines.forEach((ids, i) => {
          const withTail = i === b.lines.length - 1 && !b.stopOwnLine
          expect(barLineWidth(ids, withTail ? Math.min(tail, width - BAR_CHROME) : 0, b.gap)).toBeLessThanOrEqual(width - BAR_CHROME)
        })
        expect(b.gap).toBeGreaterThanOrEqual(1) // never `][`
      }
    }
  }
})

test('the bar is one row at the usual widths: roomy when it fits, tight before it wraps, Stop apart', () => {
  const stop = buttonWidth(STOP.label)
  const one = (ids: string[], gap: number) => ({ lines: [ids], stopOwnLine: false, gap })
  const four = ['open', 'msg', 'hand', 'ren']
  expect(barLayout(80, stop)).toEqual(one(four, 2))
  expect(barLayout(62, stop)).toEqual(one(four, 2))
  expect(barLayout(61, stop)).toEqual(one(four, 1))
  expect(barLayout(59, stop)).toEqual(one(four, 1))
  expect(barLayout(58, stop)).toEqual({ lines: [four], stopOwnLine: true, gap: 2 }) // narrow: Stop on its own line
  expect(barLayout(40, stop).lines).toEqual([['open', 'msg', 'hand'], ['ren']])
  // A Review row has Read in Open's place: the same widths, one row from 59, roomy from 62.
  const review = actionsFor({ needsReason: 'finished' })
  const readFour = ['read', 'msg', 'hand', 'ren']
  expect(barLayout(80, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(62, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(59, stop, review)).toEqual(one(readFour, 1))
  expect(barLayout(58, stop, review).stopOwnLine).toBe(true)
  expect(WANTED_COLUMNS - 2).toBeGreaterThanOrEqual(62)
  expect(barTail('background')).toBe(8)
  expect(barTail('interactive')).toBe(WINDOW_NOTE.length)
  expect(barRows(80)).toBe(8)
  expect(barRows(58)).toBe(9)
})

test('the bar frame is one neutral colour in every state; the primary button is Read for Review, else Open', () => {
  expect(BAR_BORDER).not.toBe('error')
  expect(BAR_BORDER).not.toBe('claude')
  expect(primaryAction({ needsReason: 'finished' })).toBe('read')
  for (const needsReason of [null, 'permission', 'question', 'error'] as const) expect(primaryAction({ needsReason })).toBe('open')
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

test('a finished row has Read in place of Open (never both); the hints say what Open and Read do', () => {
  expect(actionsFor({ needsReason: 'finished' }).map(a => a.id)).toEqual(['read', 'msg', 'hand', 'ren'])
  expect(actionsFor({ needsReason: 'question' })).toEqual(ACTIONS)
  expect(actionsFor({ needsReason: null })).toEqual(ACTIONS)
  expect([READ.label, DISMISS.label]).toEqual(['Read', 'Dismiss'])
  expect([resultLabel({ needsReason: 'finished' }), resultLabel({ needsReason: null })]).toEqual(['Result', 'Latest'])
  const bg = { kind: 'background' as const, shortId: '1ab7a221', needsReason: null, isStopped: false, ask: '' }
  expect(openHint(bg, 104)).toBe('Open: this terminal switches to it; ← then Esc comes back here · or: claude attach 1ab7a221')
  expect(openHint(bg, 70)).toBe('Open: this terminal switches to it; ← then Esc comes back here')
  expect(openHint(bg, 50)).toBe('Open: switches this terminal to it')
  expect(openHint(bg, 30).length).toBeLessThanOrEqual(30)
  const done = { ...bg, needsReason: 'finished' as const }
  expect(openHint(done, 104)).toBe('Read: this terminal switches to it and marks it seen; ← then Esc comes back here')
  expect(openHint(done, 76)).toBe('Read: opens it here, marks it seen; ← then Esc returns')
  expect(openHint(done, 52)).toBe('Read: opens it here and marks it seen') // a narrow dock: a whole sentence
  expect(openHint(done, 30).length).toBeLessThanOrEqual(30)
  expect(openHint({ kind: 'interactive', shortId: 'x', needsReason: null, isStopped: false, ask: '' }, 104)).toBe('A Terminal window: switch to it to answer.')
})

test("where this terminal can't switch, the hint says Open and Read copy the attach command, at every width", () => {
  const bg = { kind: 'background' as const, shortId: '1ab7a221', needsReason: null, isStopped: false, ask: '' }
  expect(openHint(bg, 104, false)).toBe('Open: copies claude attach 1ab7a221 to paste in a new terminal tab')
  expect(openHint(bg, 40, false)).toBe('Open: copies claude attach 1ab7a221')
  expect(openHint(bg, 34, false)).toBe('Open: copies its attach command')
  const done = { ...bg, needsReason: 'finished' as const }
  expect(openHint(done, 104, false)).toBe('Read: copies claude attach 1ab7a221 to paste in a new terminal tab')
  const stopped = { ...bg, isStopped: true }
  expect(openHint(stopped, 120, false)).toBe('Stopped: Open copies claude attach 1ab7a221 to resume it in a new terminal tab; Message and Hand off need it running')
  expect(openHint(stopped, 104, false)).toBe('Stopped: Open copies claude attach 1ab7a221 to resume it in a new terminal tab')
  expect(openHint({ ...stopped, needsReason: 'finished' as const }, 50, false)).toBe('Stopped: Read copies claude attach 1ab7a221')
  for (const w of [20, 30, 44, 60, 80, 104]) for (const r of [bg, done, stopped]) expect(openHint(r, w, false).length).toBeLessThanOrEqual(w)
  // Never the switch wording, never the arrow-and-Esc way back.
  for (const r of [bg, done, stopped]) expect(openHint(r, 104, false)).not.toMatch(/switch|\u2190|Esc/)
  // A question waiting in a dialog is answered in that new tab.
  expect(openHint({ ...bg, needsReason: 'question' as const, ask: 'Apply rule 1500? [Yes / No]' }, 104, false)).toBe(
    'Open: copies claude attach 1ab7a221 to answer it in a new terminal tab',
  )
  // A Terminal window is the same either way.
  expect(openHint({ ...bg, kind: 'interactive' }, 104, false)).toBe('A Terminal window: switch to it to answer.')
})

test('a stopped session says Open (or Read) resumes it and why Message and Hand off wait, at every width', () => {
  const stopped = { kind: 'background' as const, shortId: 'ee211aa1', needsReason: null, isStopped: true, ask: '' }
  expect(openHint(stopped, 104)).toBe('Stopped: Open resumes it here (\u2190 then Esc returns); Message and Hand off need it running')
  expect(openHint(stopped, 70)).toBe('Stopped: Open resumes it; Message and Hand off need it running')
  expect(openHint(stopped, 44)).toBe('Stopped: Open first to Message, Hand off') // a narrow dock keeps the why
  expect(openHint(stopped, 36)).toBe('Stopped: Open resumes it')
  const review = { ...stopped, needsReason: 'finished' as const }
  expect(openHint(review, 90)).toBe('Stopped: Read resumes it and marks it seen; Message and Hand off need it running')
  expect(openHint(review, 50)).toBe('Stopped: Read resumes it and marks it seen')
  for (const w of [22, 30, 50, 80, 120]) {
    expect(openHint(review, w).length).toBeLessThanOrEqual(w)
    expect(openHint(stopped, w).length).toBeLessThanOrEqual(w)
  }
})

test('on a stopped session Message and Hand off are disabled; stopped has its own look, never red or idle grey', () => {
  expect([...disabledActions({ isStopped: true })]).toEqual(['msg', 'hand'])
  expect([...disabledActions({ isStopped: false })]).toEqual([])
  expect(STOPPED_STYLE.color).not.toBe('error')
  expect(STOPPED_STYLE.italic).toBe(true)
})

test('the focus view splits the window: preview left, list right (44 to 64), stacked under 95 columns', () => {
  expect(focusLayout(200)).toEqual({ columns: true, listWidth: 64, previewWidth: 120 })
  expect(focusLayout(110)).toEqual({ columns: true, listWidth: 44, previewWidth: 61 })
  expect(focusLayout(96)).toEqual({ columns: true, listWidth: 44, previewWidth: 47 })
  expect(focusLayout(95)).toEqual({ columns: true, listWidth: 44, previewWidth: 46 })
  expect(focusLayout(94)).toEqual({ columns: false, width: 92 })
  expect(focusLayout(80)).toEqual({ columns: false, width: 78 })
  for (const w of [96, 110, 144, 200, 260]) {
    const l = focusLayout(w)
    if (l.columns) expect(l.listWidth + 3 + l.previewWidth).toBeLessThanOrEqual(w - 2)
  }
})

test('the preview holds card data only, leaves out what the card lacks, and says how to see the session itself', () => {
  const full = {
    kind: 'background' as const, folder: 'redcap-deploy-gcp', branch: 'fix/oom', shortId: '1ab7a221', isStopped: false,
    status: 'permission: Bash · 12m', name: 'OOM restarts', result: 'Raising the memory limit', ask: '',
    preview: { hasCard: true, title: 'OOM restarts', topic: 'Investigate OOM restarts on som-prod', who: 'Jen', ticket: 'RSSD-1',
      pids: [1342], ledgerOpen: 2, worktree: '/x/wt', startedAgo: '2h', updatedAgo: '3m' },
  }
  expect(previewLines(full)).toEqual([
    { label: 'Status', value: 'permission: Bash · 12m' },
    { label: 'Topic', value: 'Investigate OOM restarts on som-prod' },
    { label: 'Where', value: 'redcap-deploy-gcp · ⎇ fix/oom · worktree' },
    { label: 'Kind', value: 'background' },
    { label: 'For', value: 'Jen · RSSD-1 · PID 1342' },
    { label: 'Fix-ledger', value: '2 open items' },
    { label: 'When', value: 'started 2h ago · card updated 3m ago' },
    { label: 'Id', value: '1ab7a221 · claude attach 1ab7a221' },
  ])
  // No card, a window, stopped, the topic the same as the result: each says so or is left out.
  const bare = { ...full, kind: 'interactive' as const, branch: null, isStopped: true, name: 'redcap', result: 'same',
    preview: { hasCard: false, title: '', topic: 'same', who: null, ticket: null, pids: [], ledgerOpen: 0, worktree: null, startedAgo: '', updatedAgo: '' } }
  expect(previewLines(bare)).toEqual([
    { label: 'Status', value: 'stopped (its process is gone; Open resumes it)' },
    { label: 'Where', value: 'redcap-deploy-gcp' },
    { label: 'Kind', value: 'Terminal window' },
    { label: 'Card', value: 'none: the fleet mod is not loaded in it' },
    { label: 'Id', value: '1ab7a221' },
  ])
  expect(PREVIEW_HEADING).toContain('card only')
})

test("the list window: what fits, marks only when they count, never ending on a heading, keeping a pick in view", () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ ...row(id, i < 2 ? 'Needs you' : 'Idle') }))
  const items = listItems(rows)
  expect(items.map(i => (i.kind === 'group' ? `#${i.label}` : i.row.sessionId))).toEqual(['#Needs you', 'a', 'b', '#Idle', 'c', 'd', 'e', 'f'])
  const s = sizeItems(items, 0)
  // A heading is 1 row with a blank above; a 2-line row has a blank above unless first in its group.
  expect(s.map(x => `${x.gap}+${x.h}`)).toEqual(['1+1', '0+2', '1+2', '1+1', '0+2', '1+2', '1+2', '1+2'])
  expect(spanRows(s, 0, 8)).toBe(19) // the first item drawn never has its blank
  expect(listWindow(s, 0, 30)).toEqual({ offset: 0, n: 8, up: false, down: false, rows: 19 }) // all of it, no marks
  // 10 rows: 5 items would fit, but then the ↓ mark needs a row, and the window may not end on #Idle.
  expect(listWindow(s, 0, 10)).toEqual({ offset: 0, n: 3, up: false, down: true, rows: 7 })
  expect(listWindow(s, 4, 6)).toEqual({ offset: 4, n: 1, up: true, down: true, rows: 4 })
  expect(listWindow(s, 0, 1)).toEqual({ offset: 0, n: 0, up: false, down: true, rows: 1 }) // only the mark
  expect(listWindow(s, 3, 1)).toEqual({ offset: 3, n: 0, up: false, down: true, rows: 1 }) // ↑ gives way to ↓
  expect(listWindow(s, 0, 0).rows).toBe(0)
  for (let avail = 0; avail <= 20; avail++) for (let o = 0; o < 8; o++) expect(listWindow(s, o, avail).rows).toBeLessThanOrEqual(avail)
  expect(maxOffset(s, 10)).toBe(5)
  expect(maxOffset(s, 100)).toBe(0)
  expect(ensureVisible(s, 0, 7, 10)).toBe(5) // the last row: move as little as needed
  expect(ensureVisible(s, 5, 1, 10)).toBe(0) // above: back to it, with its heading
  expect(ensureVisible(s, 0, 2, 10)).toBe(0) // already in view: no move
  expect(ensureVisible(s, 3, -1, 10)).toBe(3)
  // Density 1: only the rows that need you keep two lines.
  const mixed = listItems([{ ...row('n', 'Needs you'), needsReason: 'permission' as const }, row('w', 'Working'), row('i', 'Idle')])
  expect(sizeItems(mixed, 1).map(x => x.h)).toEqual([1, 2, 1, 1, 1, 1])
  expect([rowLines({ needsReason: 'question' }, 1), rowLines({ needsReason: null }, 1), rowLines({ needsReason: 'question' }, 2)]).toEqual([2, 1, 1])
  expect(sizeItems(mixed, 3).map(x => x.gap)).toEqual([0, 0, 0, 0, 0, 0])
  expect([scrollStep(1), scrollStep(-1), scrollStep(30), scrollStep(-30), scrollStep(0)]).toEqual([1, -1, 10, -10, 0])
})

/** The fleet of the rig's shots: 3 need you, 1 to review, 4 working, 7 idle. */
const RIG_FLEET: PaneRow[] = [
  { ...row('p', 'Needs you'), name: 'OOM restarts on som-prod', needsReason: 'permission', status: 'permission: Bash · 12m', result: 'Raising the memory limit on the web pods; needs kubectl' },
  { ...row('q', 'Needs you'), name: 'Jen request', needsReason: 'question', status: 'question · 40m', result: 'Asked which survey queue setting to keep', kind: 'interactive' },
  { ...row('e', 'Needs you'), name: 'Survey invite bounce', needsReason: 'error', status: 'error · 3m', result: 'SMTP relay refused the test batch' },
  { ...row('r', 'Review'), name: 'SSO renewal', needsReason: 'finished', status: 'done · 2h', result: 'New SAML cert installed and tested on staging' },
  ...['REDCap upgrade 15.2', 'claude-fleet', 'EM security review', 'Data dictionary diff'].map((name, i) => ({ ...row(`w${i}`, 'Working'), name, status: 'working', result: 'Running the migration tests' })),
  ...['redcap-deploy-gcp-8e', 'PICD SOW', 'MLM Lexie questions', 'Alerts cron audit', 'Helm chart bump', 'Old export cleanup', 'Cloud Armor prod preview'].map((name, i) => ({ ...row(`i${i}`), name })),
]
const HEADER = 'Fleet · 15 · 3 need you · 1 to review'
const dockInput = (bodyRows: number, width: number, extra: Partial<Parameters<typeof planDock>[0]> = {}) => {
  const items = listItems(RIG_FLEET)
  const target = extra.target === undefined ? RIG_FLEET[0]! : extra.target
  return {
    bodyRows, width, header: HEADER, focusButton: true, filterRows: 0, hasSelf: false, target, note: '', items,
    selectedIdx: target === null ? -1 : items.findIndex(i => i.kind === 'row' && i.row.sessionId === target.sessionId),
    ...extra,
  }
}
/** Rows a plan draws: what is above the list, the list window it gets, and the bar. */
const drawn = (x: ReturnType<typeof dockInput>) => {
  const p = planDock(x)
  const above = headerRows(x.header, x.width, p.buttons, x.focusButton) + (x.filterRows > 0 ? x.filterRows : p.hint ? 1 : 0) + (x.hasSelf ? (p.selfFramed ? 3 : 1) : 0)
  const s = sizeItems(x.items, p.density)
  const list = p.stepper ? 0 : listWindow(s, ensureVisible(s, 0, x.selectedIdx, p.listRows), Math.max(0, p.listRows)).rows
  return { p, rows: above + list + barHeight(x.target, x.width, { textLines: p.textLines, hint: p.barHint, note: x.note }), shown: planRows(p, x).shown }
}

test('the height budget: at every size the bar is whole and nothing overflows; what gives way first', () => {
  const targets = [RIG_FLEET[0]!, RIG_FLEET[1]!, RIG_FLEET[3]!, RIG_FLEET[14]!, null]
  const note = { note: 'Copied: claude attach 1ab7a221. Paste it in a new terminal tab to open it.' }
  const busy = { filterRows: 2, hasSelf: true }
  // The fewest rows from which the whole bar is drawn (the pane can act), by width: plain, after a press (a note), and
  // filtered with the brain's own wait above. 80x24 gives the pane 6 rows at 74 wide.
  const fewest: [number, number, number, number][] = [[22, 9, 10, 12], [40, 7, 8, 10], [58, 6, 7, 9], [74, 6, 7, 9], [108, 5, 6, 8], [120, 5, 6, 8]]
  for (const [width, plain, noted, filtered] of fewest) {
    for (let bodyRows = 4; bodyRows <= 60; bodyRows++) {
      for (const target of targets) {
        for (const [extra, from] of [[{}, plain], [note, noted], [busy, filtered]] as const) {
          const d = drawn(dockInput(bodyRows, width, { target, ...extra }))
          if (d.p.listRows >= 0) expect(d.rows).toBeLessThanOrEqual(bodyRows)
          if (bodyRows >= from) expect(d.p.listRows).toBeGreaterThanOrEqual(0)
        }
      }
    }
  }
  // 80x24 (6 rows, 74 wide): no list, a stepper; the header keeps Focus and New on one line.
  const tiny = planDock(dockInput(6, 74))
  expect(tiny).toMatchObject({ stepper: true, buttons: 'noGroup', barHint: false, textLines: 1, listRows: 0 })
  // 80x40 (11 rows): a list of at least MIN_SHOWN, rows on one line.
  const short = drawn(dockInput(11, 74))
  expect(short.p.stepper).toBe(false)
  expect(short.shown).toBeGreaterThanOrEqual(MIN_SHOWN)
  // 140x45 dock (39 rows, 60 wide): every session shown, the rows that don't need you on one line, chrome kept.
  const laptop = drawn(dockInput(39, 60))
  expect(laptop.shown).toBe(15)
  expect(laptop.p).toMatchObject({ density: 1, hint: true, buttons: 'all', barHint: true })
  // 200x60 dock (54 rows, 120 wide): 15 roomy rows need 48 of the 46 left, so the calm ones take one line and all show
  // (the old pane cut 2); 8 sessions stay roomy.
  const wide = drawn(dockInput(54, 120))
  expect([wide.shown, wide.p.density]).toEqual([15, 1])
  const eight = listItems(RIG_FLEET.slice(0, 8))
  expect(planDock({ ...dockInput(54, 120), items: eight, selectedIdx: 1 })).toMatchObject({ density: 0, hint: true, buttons: 'all', barHint: true, stepper: false })
  // No sessions: nothing to trim.
  expect(planDock({ ...dockInput(6, 74), items: [], target: null, selectedIdx: -1 }).density).toBe(0)
})

test("when Open or Read can't switch, the bar says plainly what happened and what to do; Read says it stays", () => {
  expect(reachNote({ kind: 'copied', shortId: 'ff4f69aa', stays: false })).toBe('Copied: claude attach ff4f69aa. Paste it in a new terminal tab to open it.')
  expect(reachNote({ kind: 'copied', shortId: 'ff4f69aa', stays: true })).toBe(
    'Copied: claude attach ff4f69aa. Paste it in a new terminal tab to open it. It stays in Review until you open it.',
  )
  expect(reachNote({ kind: 'run', shortId: 'ff4f69aa', stays: false })).toBe("Couldn't copy. In a new terminal tab, run: claude attach ff4f69aa")
  expect(reachNote({ kind: 'window', shortId: 'x', stays: false })).toBe('It runs in its own Terminal window: switch to that window.')
})

test("the bar's height counts its lines as drawn: border, title, result, hint or note, buttons", () => {
  const r = { ...row('a'), result: 'Raising the memory limit' }
  // Docked at 110: border 2, title, one result line, the hint, one button row.
  expect(barHeight(r, 110)).toBe(2 + 1 + 1 + 1 + 1)
  expect(barHeight(r, 110, { note: 'x '.repeat(60) })).toBe(2 + 1 + 1 + 2 + 1) // a note on two lines
  expect(barHeight({ ...r, result: '' }, 110, { inPreview: true })).toBe(2 + 0 + 0 + 1 + 1) // under the preview: no title
  expect(barHeight(null, 110)).toBe(3)
  // Trimmed for a short pane: no hint, Latest on one line, a note on one line.
  expect(barHeight({ ...r, result: 'word '.repeat(60) }, 110, { textLines: 1, hint: false })).toBe(2 + 1 + 1 + 0 + 1)
  expect(barHeight(r, 110, { hint: false, note: 'x '.repeat(60) })).toBe(2 + 1 + 1 + 1 + 1)
})

test('a question row: the bar says what it asks and that Open answers it; the preview leaves that to its bar', () => {
  const q = { ...row('q'), needsReason: 'question' as const, status: 'question · 11m', result: 'Planning the prod apply', ask: 'Apply rule 1500? [Yes / No]' }
  expect(barText(q)).toBe('Asks: Apply rule 1500? [Yes / No]')
  expect(barText({ ...q, ask: '' })).toBe('Latest: Planning the prod apply')
  expect(barText({ ...q, ask: '', result: '' })).toBe('')
  expect(openHint(q, 104)).toBe('Open answers it here: this terminal switches to it; ← then Esc comes back · or: claude attach q')
  expect(openHint(q, 44)).toBe('Open answers it here (← then Esc returns)')
  expect(openHint(q, 30)).toBe('Open answers it here')
  // The preview's bar says "Asks: …"; its fields don't repeat it.
  expect(previewLines(q)[0]).toEqual({ label: 'Status', value: 'question · 11m' })
  expect(previewLines(q).some(f => f.value.includes('Apply rule 1500'))).toBe(false)
  // The bar's height counts its lines: border 2, title, text, hint, one button row.
  expect(barHeight(q, 110)).toBe(2 + 1 + 1 + 1 + 1)
  expect(barHeight(null, 110)).toBe(3)
})

test('text is cut by whole parts: no stubs like "· ⎇…", the wait never cut, the summaries of one-line rows aligned', () => {
  const parts = ['Asked which survey queue setting to keep', 'redcap', '⎇ main', 'window']
  expect(fitParts(parts, 100)).toBe('Asked which survey queue setting to keep · redcap · ⎇ main · window')
  expect(fitParts(parts, 54)).toBe('Asked which survey queue setting to keep · redcap') // ⎇ main left out whole
  expect(fitParts(parts, 30)).toBe('Asked which survey queue sett…') // only the first part is ever cut
  expect(fitParts(parts, 3)).toBe('')
  // The status takes the longest wording that fits beside the whole name: the tool goes before the name is cut.
  const fits = ['permission: Bash · 12m', 'permission · 12m', '12m']
  expect(rowHead('OOM restarts on som-prod', fits, 46)).toEqual({ name: 'OOM restarts on som-prod', status: 'permission · 12m', statusBelow: false })
  expect(rowHead('OOM restarts on som-prod', fits, 39).status).toBe('12m') // 44 columns: the wait, never "1…"
  expect(rowHead('OOM restarts on som-prod', fits, 39).name).toBe('OOM restarts on som-prod')
  // A one-line row: the name padded to the column, then what it does, the status right.
  const r = { name: 'claude-fleet', status: 'working · 3m', statusFits: ['working · 3m', '3m'], summary: 'Making the pane rows roomier' }
  // In a 60-cell dock the summary keeps its room and the status says only for how long.
  expect(oneLine(r, 59, 22)).toEqual({ name: 'claude-fleet'.padEnd(22), summary: 'Making the pane rows roomier', status: '3m' })
  expect(oneLine(r, 119, 22).status).toBe('working · 3m') // room for both
  expect(oneLine(r, 30, 22).summary).toBe('') // under 10 cells for it: no summary
  expect(oneLine({ ...r, name: 'EM security review', summary: 'Psalm taint scan, 3 of 9 hooks done' }, 46, 18)).toEqual({ name: 'EM security review', summary: 'Psalm taint scan, 3…', status: '3m' })
  // The bar's title: whole parts only.
  expect(barTitle({ name: 'OOM restarts on som-prod', status: fits[0]!, statusFits: fits, folder: 'redcap-deploy-gcp' }, 62)).toEqual({ name: 'OOM restarts on som-prod', suffix: '· permission: Bash · 12m' })
  expect(barTitle({ name: 'OOM restarts on som-prod', status: fits[0]!, statusFits: fits, folder: 'redcap-deploy-gcp' }, 80).suffix).toBe('· permission: Bash · 12m · redcap-deploy-gcp')
})

test('the keys line names what o does for the selected session, and shortens to fit', () => {
  expect(keysHint(80)).toBe('Keys: o Open · m Message · h Hand off · r Rename · n Next · Esc back')
  expect(keysHint(80, 'Read')).toBe('Keys: o Read · m Message · h Hand off · r Rename · n Next · Esc back')
  expect(keysHint(58)).toBe('Keys: o Open · m Message · h Hand off · r Rename · n Next')
  expect(keysHint(40)).toBe('Keys: o m h r · n Next · Esc back')
})
