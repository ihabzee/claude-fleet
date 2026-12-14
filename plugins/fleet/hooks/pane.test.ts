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
  REMOVE,
  actionNote,
  removeLabel,
  removeStoppedLabel,
  headerLayout,
  headerRows,
  HEADER_BUTTONS,
  DISMISS,
  READ,
  REVIEW_HINT,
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
  itemHeight,
  listItems,
  maxOffset,
  scrollStep,
  windowCount,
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
} from './pane'

const row = (id: string, group = 'Idle', kind: PaneRow['kind'] = 'background'): PaneRow => ({
  sessionId: id, shortId: id.slice(0, 8), name: `session ${id}`, kind, folder: 'redcap', branch: null,
  status: 'idle', line: 'redcap', needsReason: null, group, result: '', isStopped: false, isRemovable: false, ask: '',
  preview: { hasCard: false, title: '', topic: '', who: null, ticket: null, pids: [], ledgerOpen: 0, worktree: null, startedAgo: '', updatedAgo: '' },
})

test('the bar keeps every line inside the pane, Remove apart, at every width, with or without Read', () => {
  for (const width of [MIN_WIDTH, 28, 34, 40, 45, 50, 55, 56, 59, 60, 62, 64, 67, 68, 70, 72, 80, 110, MAX_WIDTH]) {
    for (const tail of [buttonWidth(REMOVE.label), buttonWidth(REMOVE.long), WINDOW_NOTE.length]) {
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

test('the bar is one row at the usual widths: roomy when it fits, tight before it wraps, Remove apart', () => {
  const stop = buttonWidth(REMOVE.label)
  const one = (ids: string[], gap: number) => ({ lines: [ids], stopOwnLine: false, gap })
  const four = ['open', 'msg', 'hand', 'ren']
  expect(barLayout(80, stop)).toEqual(one(four, 2))
  expect(barLayout(64, stop)).toEqual(one(four, 2))
  expect(barLayout(63, stop)).toEqual(one(four, 1))
  expect(barLayout(61, stop)).toEqual(one(four, 1))
  expect(barLayout(60, stop)).toEqual({ lines: [four], stopOwnLine: true, gap: 2 }) // narrow: Remove on its own line
  expect(barLayout(40, stop).lines).toEqual([['open', 'msg', 'hand'], ['ren']])
  // `Stop & remove` keeps one row from 68 columns, roomy from 71.
  const long = buttonWidth(REMOVE.long)
  expect(barLayout(71, long)).toEqual(one(four, 2))
  expect(barLayout(68, long)).toEqual(one(four, 1))
  expect(barLayout(67, long).stopOwnLine).toBe(true)
  // A Review row has Read in Open's place: the same widths, one row from 61, roomy from 64.
  const review = actionsFor({ needsReason: 'finished' })
  const readFour = ['read', 'msg', 'hand', 'ren']
  expect(barLayout(80, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(64, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(61, stop, review)).toEqual(one(readFour, 1))
  expect(barLayout(60, stop, review).stopOwnLine).toBe(true)
  // The dock asks for room for `Stop & remove` on one roomy row.
  expect(WANTED_COLUMNS - 2).toBeGreaterThanOrEqual(71)
  expect(barTail({ kind: 'interactive', isStopped: false, needsReason: null }, 80)).toBe(WINDOW_NOTE.length)
  expect(barRows(80)).toBe(8)
  expect(barRows(58)).toBe(9)
})

test('Remove says Stop & remove on a running session when that costs no line, and Remove on a stopped one', () => {
  const live = { isStopped: false, needsReason: null }
  const stopped = { isStopped: true, needsReason: null }
  // Wide: one row either way, so the running one says what happens to it.
  expect(removeLabel(live, 80)).toBe('Stop & remove')
  expect(removeLabel(live, 68)).toBe('Stop & remove')
  // 61 to 67: `Stop & remove` would wrap where `Remove` keeps one row.
  for (const w of [61, 64, 67]) expect(removeLabel(live, w)).toBe('Remove')
  // Narrower, Remove has its own line anyway, and the longer label fits on it.
  for (const w of [MIN_WIDTH, 40, 59]) expect(removeLabel(live, w)).toBe('Stop & remove')
  // A stopped session has nothing to stop: Remove at every width, and it has the button (a window has none).
  for (const w of [MIN_WIDTH, 40, 64, 80, MAX_WIDTH]) {
    expect(removeLabel(stopped, w)).toBe('Remove')
    expect(barTail({ ...stopped, kind: 'background' }, w)).toBe(buttonWidth('Remove'))
  }
  expect(removeLabel({ isStopped: false, needsReason: 'finished' }, 80)).toBe('Stop & remove')
})

test('the header puts Remove stopped (N) beside the others when it fits, else under them, else on its own line', () => {
  const header = 'Fleet · 14 · 1 needs you · 2 to review' // 38
  expect(removeStoppedLabel(10)).toBe('Remove stopped (10)')
  // No stopped session: no button, the header as before.
  expect(headerLayout(header.length, header.length + HEADER_BUTTONS, false, 0)).toEqual({ inline: true, removeOwnLine: false })
  expect(headerLayout(header.length, header.length + HEADER_BUTTONS - 1, false, 0)).toEqual({ inline: false, removeOwnLine: false })
  // With one: 3 cells apart plus `[ Remove stopped (10) ]` (23).
  expect(headerLayout(header.length, 200, false, 10)).toEqual({ inline: true, removeOwnLine: false })
  expect(headerLayout(header.length, header.length + HEADER_BUTTONS + 26, false, 10)).toEqual({ inline: true, removeOwnLine: false })
  expect(headerLayout(header.length, header.length + HEADER_BUTTONS + 25, false, 10).inline).toBe(false)
  expect(headerLayout(header.length, 78, false, 10)).toEqual({ inline: false, removeOwnLine: false }) // the dock: under
  expect(headerLayout(header.length, 59, false, 10)).toEqual({ inline: false, removeOwnLine: true }) // 140-col dock
  expect(headerRows({ inline: true, removeOwnLine: false })).toBe(1)
  expect(headerRows({ inline: false, removeOwnLine: false })).toBe(2)
  expect(headerRows({ inline: false, removeOwnLine: true })).toBe(3)
  // The focus view has no Focus button, so it fits sooner.
  expect(headerLayout(header.length, 59, true, 10).removeOwnLine).toBe(false)
  // The person's fleet has 10+ stopped: at the narrowest dock the label drops its brackets and still fits.
  expect(removeStoppedLabel(10, 23)).toBe('Remove stopped (10)')
  expect(removeStoppedLabel(10, MIN_WIDTH)).toBe('Remove 10 stopped')
  for (const n of [1, 9, 10, 99, 100]) expect(buttonWidth(removeStoppedLabel(n, MIN_WIDTH))).toBeLessThanOrEqual(MIN_WIDTH)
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
  expect(REVIEW_HINT).toBe('done: Read to open the result')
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

test("the focus view's list window: what fits, how far it goes, a scroll's step, keeping a pick in view", () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ ...row(id, i < 2 ? 'Needs you' : 'Idle') }))
  const items = listItems(rows)
  expect(items.map(i => (i.kind === 'group' ? `#${i.label}` : i.row.sessionId))).toEqual(['#Needs you', 'a', 'b', '#Idle', 'c', 'd', 'e', 'f'])
  const h = items.map(itemHeight)
  expect(h).toEqual([2, 2, 3, 2, 2, 3, 3, 3])
  expect(windowCount(h, 0, 10)).toBe(4) // 2+2+3+2 = 9; the next (2) would make 11
  expect(windowCount(h, 0, 1)).toBe(1) // always at least one
  expect(maxOffset(h, 10)).toBe(5) // 3+3+3 = 9 from item 5 fits; from 4 it would be 11
  expect(maxOffset(h, 100)).toBe(0)
  expect(ensureVisible(h, 0, 7, 10)).toBe(5) // the last row: move as little as needed
  expect(ensureVisible(h, 5, 1, 10)).toBe(0) // above: back to it, with its heading
  expect(ensureVisible(h, 0, 2, 10)).toBe(0) // already in view: no move
  expect(ensureVisible(h, 3, -1, 10)).toBe(3)
  expect([scrollStep(1), scrollStep(-1), scrollStep(30), scrollStep(-30), scrollStep(0)]).toEqual([1, -1, 10, -10, 0])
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
  expect(barHeight(r, 110, false)).toBe(2 + 1 + 1 + 1 + 1)
  expect(barHeight(r, 110, false, 2)).toBe(2 + 1 + 1 + 2 + 1) // a note on two lines
  expect(barHeight({ ...r, result: '' }, 110, true)).toBe(2 + 0 + 0 + 1 + 1) // under the preview: no title
  expect(barHeight(null, 110, false)).toBe(3)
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
  expect(barHeight(q, 110, false)).toBe(2 + 1 + 1 + 1 + 1)
  expect(barHeight(null, 110, false)).toBe(3)
})

test("a click's outcome in the pane's voice: first line only, a decline reads as Cancelled", () => {
  expect(actionNote('Removed "test-a" (aaaa1111).')).toBe('Removed "test-a" (aaaa1111).')
  expect(actionNote('The person declined. Nothing was done.')).toBe('Cancelled: nothing removed.')
  expect(actionNote('The person declined. Nothing was removed. Skipped 1: "x" (1), refused by policy: y.')).toBe('Cancelled: nothing removed. Skipped 1: "x" (1), refused by policy: y.')
  expect(actionNote('Refused: removing "t" would delete its worktree /w, which has work that would be lost:\n  • 2 uncommitted change(s): a, b\nAsk the person: …')).toBe(
    'Refused: removing "t" would delete its worktree /w, which has work that would be lost.',
  )
  expect(actionNote('Refused by policy: "x" is outside targetPattern ^test-.')).toBe('Refused by policy: "x" is outside targetPattern ^test-.')
})
