import { expect, test } from 'claude-code/testing'

import type { HostApp, PaneRow } from '../types'
import {
  ACTIONS,
  barHeight,
  reachNote,
  BACK,
  BAR_BORDER,
  BAR_CHROME,
  MAX_WIDTH,
  MIN_WIDTH,
  NOTHING_ELSE,
  REMOVE,
  actionNote,
  removeLabel,
  removeStoppedLabel,
  headerLayout,
  headerRows,
  DISMISS,
  READ,
  REVIEW_CLICK_HINT,
  REVIEW_HINT,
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
  barTextLines,
  ensureVisible,
  flow,
  groupLabel,
  lineWidth,
  listHint,
  itemHeight,
  listItems,
  maxOffset,
  scrollStep,
  windowCount,
  openHint,
  primaryAction,
  resultLabel,
  rowHead,
  selectedRow,
  WANTED_COLUMNS,
  wantedRows,
  windowNote,
  wrapText,
  type Where,
} from './pane'

const row = (id: string, group = 'Idle', kind: PaneRow['kind'] = 'background'): PaneRow => ({
  sessionId: id, shortId: id.slice(0, 8), name: `session ${id}`, kind, folder: 'webapp', branch: null,
  status: 'idle', line: 'webapp', needsReason: null, group, result: '', isStopped: false, isRemovable: false, ask: '', app: null,
})

/** A brain whose own terminal switches to a session (an interactive one). */
const SWITCH: Where = { isSplit: false, isOnLeft: false, canSwitch: true }
/** A background brain in a plain `claude attach`: Open can only copy the command. */
const COPY: Where = { ...SWITCH, canSwitch: false }
/** The brain's split window, the session not on its left; and there. */
const SPLIT: Where = { ...COPY, isSplit: true }
const ON_LEFT: Where = { ...SPLIT, isOnLeft: true }
const PHPSTORM: HostApp = { name: 'PhpStorm', path: '/Users/me/Applications/PhpStorm.app' }
/** What the layout of a bar reads of a row. */
const plain = { kind: 'background' as const, needsReason: null, isStopped: false, app: null }

test('the bar keeps every line inside the pane, what ends it apart, at every width, for every kind of row', () => {
  for (const width of [MIN_WIDTH, 28, 34, 40, 45, 50, 55, 56, 59, 60, 62, 64, 67, 68, 70, 72, 80, 110, MAX_WIDTH]) {
    for (const r of [plain, { ...plain, needsReason: 'finished' as const }, { ...plain, kind: 'interactive' as const }, { ...plain, kind: 'interactive' as const, app: PHPSTORM }]) {
      for (const w of [SPLIT, ON_LEFT]) {
        const actions = actionsFor(r, w, width)
        const tail = barTail(r, width, w)
        const b = barLayout(width, tail, actions)
        expect(b.lines.flat()).toEqual(actions.map(a => a.id)) // all of them, in order, once
        b.lines.forEach((ids, i) => {
          const line = actions.filter(a => ids.includes(a.id))
          const withTail = i === b.lines.length - 1 && !b.stopOwnLine
          expect(barLineWidth(line, withTail ? Math.min(tail, width - BAR_CHROME) : 0, b.gap)).toBeLessThanOrEqual(width - BAR_CHROME)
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
  const review = actionsFor({ ...plain, needsReason: 'finished' }, SPLIT, 80)
  const readFour = ['read', 'msg', 'hand', 'ren']
  expect(barLayout(80, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(64, stop, review)).toEqual(one(readFour, 2))
  expect(barLayout(61, stop, review)).toEqual(one(readFour, 1))
  expect(barLayout(60, stop, review).stopOwnLine).toBe(true)
  // The dock asks for room for `Stop & remove` on one roomy row.
  expect(WANTED_COLUMNS - 2).toBeGreaterThanOrEqual(71)
  expect(barRows(80)).toBe(8)
  expect(barRows(58)).toBe(9)
})

test('Remove says Stop & remove on a running session when that costs no line, and Remove on a stopped one', () => {
  const stopped = { ...plain, isStopped: true }
  // Wide: one row either way, so the running one says what happens to it.
  expect(removeLabel(plain, 80, SPLIT)).toBe('Stop & remove')
  expect(removeLabel(plain, 68, SPLIT)).toBe('Stop & remove')
  // 61 to 67: `Stop & remove` would wrap where `Remove` keeps one row.
  for (const w of [61, 64, 67]) expect(removeLabel(plain, w, SPLIT)).toBe('Remove')
  // Narrower, Remove has its own line anyway, and the longer label fits on it.
  for (const w of [MIN_WIDTH, 40, 59]) expect(removeLabel(plain, w, SPLIT)).toBe('Stop & remove')
  // The one on the left has no Open: three buttons, so the long label keeps one row there.
  expect(removeLabel(plain, 61, ON_LEFT)).toBe('Stop & remove')
  // A stopped session has nothing to stop: Remove at every width, and it has the button (a window has none).
  for (const w of [MIN_WIDTH, 40, 64, 80, MAX_WIDTH]) {
    expect(removeLabel(stopped, w, SPLIT)).toBe('Remove')
    expect(barTail(stopped, w, SPLIT)).toBe(buttonWidth('Remove'))
  }
  expect(removeLabel({ ...plain, needsReason: 'finished' }, 80, SPLIT)).toBe('Stop & remove')
})

test('a session with a window of its own: Show brings its app forward, and a note stands where Remove would', () => {
  const win = { ...plain, kind: 'interactive' as const, app: PHPSTORM }
  const label = (width: number) => actionsFor(win, SPLIT, width)[0]?.label
  expect(actionsFor(win, SPLIT, 80).map(a => a.id)).toEqual(['show', 'msg', 'hand', 'ren'])
  expect(label(80)).toBe('Show PhpStorm')
  expect(label(MIN_WIDTH)).toBe('Show PhpStorm') // 17 cells in the 18 the bar has
  expect(actionsFor({ ...win, app: { name: 'IntelliJ IDEA Ultimate', path: '/x.app' } }, SPLIT, MIN_WIDTH)[0]?.label).toBe('Show it')
  expect(primaryAction(win)).toBe('show')
  expect(windowNote(win)).toBe('close it in PhpStorm to stop')
  expect(barTail(win, 80, SPLIT)).toBe('close it in PhpStorm to stop'.length)
  // Its app isn't known: nothing to show, and nothing to press for it.
  const unknown = { ...win, app: null }
  expect(actionsFor(unknown, SPLIT, 80).map(a => a.id)).toEqual(['msg', 'hand', 'ren'])
  expect(windowNote(unknown)).toBe('close its window to stop')
})

test('the header puts Remove stopped (N) beside the others when it fits, else under them, else on its own line', () => {
  const header = 'Fleet · 14 · 1 needs you · 2 to review'.length // 38
  const two = ['New', groupLabel('status')]
  const buttons = 2 + lineWidth(['New', groupLabel('project')]) // `[ New ]  [ Group: project ]`, two cells after the count
  expect(buttons).toBe(29)
  expect(removeStoppedLabel(10)).toBe('Remove stopped (10)')
  const inline = { inline: true, lines: [two], removeOwnLine: false }
  const under = { ...inline, inline: false }
  // No stopped session: no button, the header as before.
  expect(headerLayout(header, header + buttons, two, 0)).toEqual(inline)
  expect(headerLayout(header, header + buttons - 1, two, 0)).toEqual(under)
  // With one: 3 cells apart plus `[ Remove stopped (10) ]` (23).
  expect(headerLayout(header, 200, two, 10)).toEqual(inline)
  expect(headerLayout(header, header + buttons + 26, two, 10)).toEqual(inline)
  expect(headerLayout(header, header + buttons + 25, two, 10)).toEqual(under)
  expect(headerLayout(header, 78, two, 10)).toEqual(under) // the dock: under
  // 27 for the two, then 3 cells and `[ Remove stopped (10) ]` 23: 53 is the least for one line.
  expect(headerLayout(header, 53, two, 10)).toEqual(under)
  expect(headerLayout(header, 52, two, 10)).toEqual({ ...under, removeOwnLine: true })
  expect([inline, under, { ...under, removeOwnLine: true }].map(headerRows)).toEqual([1, 2, 3])
  // With Next question before them: one line under the count in the dock, more where it is narrow, each inside the pane.
  const three = ['Next question (12)', ...two]
  expect(headerLayout(header, 78, three, 10)).toEqual({ inline: false, lines: [three], removeOwnLine: false })
  expect(headerLayout(header, 45, three, 10)).toEqual({ inline: false, lines: [three.slice(0, 2), three.slice(2)], removeOwnLine: false })
  for (let width = MIN_WIDTH; width <= MAX_WIDTH; width++) {
    for (const by of ['status', 'project'] as const) {
      const labels = ['Next question (12)', 'New', groupLabel(by)]
      const l = headerLayout(header, width, labels, 10)
      expect(l.lines.flat()).toEqual(labels)
      const last = l.lines.length - 1
      l.lines.forEach((line, i) => {
        const beside = (l.inline ? header + 2 : 0) + (i === last && !l.removeOwnLine ? 3 + buttonWidth(removeStoppedLabel(10, width)) : 0)
        expect(lineWidth(line) + beside).toBeLessThanOrEqual(width)
      })
      // Grouping by the other thing moves no button.
      expect(headerLayout(header, width, ['Next question (12)', 'New', groupLabel('project')], 10)).toMatchObject({
        inline: l.inline,
        removeOwnLine: l.removeOwnLine,
      })
    }
  }
  // The person's fleet has 10+ stopped: at the narrowest dock the label drops its brackets and still fits.
  expect(removeStoppedLabel(10, 23)).toBe('Remove stopped (10)')
  expect(removeStoppedLabel(10, MIN_WIDTH)).toBe('Remove 10 stopped')
  for (const n of [1, 9, 10, 99, 100]) expect(buttonWidth(removeStoppedLabel(n, MIN_WIDTH))).toBeLessThanOrEqual(MIN_WIDTH)
})

test('buttons fall into lines that fit; what stands in for Next takes about its room, so the way back stays put', () => {
  expect(flow(['Next question (3)', BACK], 44)).toEqual([['Next question (3)', BACK]])
  expect(flow(['Next question (3)', BACK], 43)).toEqual([['Next question (3)'], [BACK]])
  expect(flow([], 40)).toEqual([])
  expect(flow([BACK], 5)).toEqual([[BACK]]) // never an empty line, whatever the width
  // Plain text, without a button's brackets.
  expect(lineWidth([NOTHING_ELSE])).toBe(NOTHING_ELSE.length)
  for (const next of ['Next question (3)', 'Next question (12)', 'Next to review (3)']) {
    expect(Math.abs(lineWidth([next, BACK]) - lineWidth([NOTHING_ELSE, BACK]))).toBeLessThanOrEqual(1)
  }
})

test("the docked list's line says what a click does here, or how to get the window where it opens a session", () => {
  expect(listHint(SPLIT, true, 78)).toBe('Click a session to open it on the left')
  expect(listHint(SPLIT, true, 78, true)).toBe('To open sessions here, make this window wider')
  expect(listHint(COPY, true, 78)).toBe('Sessions open here when you start the brain with: brain')
  expect(listHint(COPY, false, 78)).toBe('To open sessions here, install tmux and run: brain') // no circles: brain alone can't help
  expect(listHint(SWITCH, true, 78)).toBe('') // Open switches this terminal: nothing to say
  for (const w of [SPLIT, COPY]) {
    for (const hasTmux of [true, false]) for (const isNarrow of [true, false]) expect(listHint(w, hasTmux, MIN_WIDTH, isNarrow).length).toBeLessThanOrEqual(MIN_WIDTH)
  }
})

test('the bar frame is one neutral colour in every state; the primary button is Read for Review, else Open', () => {
  expect(BAR_BORDER).not.toBe('error')
  expect(BAR_BORDER).not.toBe('claude')
  expect(primaryAction({ kind: 'background', needsReason: 'finished' })).toBe('read')
  for (const needsReason of [null, 'permission', 'question', 'error'] as const) expect(primaryAction({ kind: 'background', needsReason })).toBe('open')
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
  const r = { name: 'OOM restarts on web-prod', status: 'permission: Bash · 12m', folder: 'webapp-deploy-gcp' }
  expect(barTitle(r, 120)).toEqual({ name: r.name, suffix: '· permission: Bash · 12m · webapp-deploy-gcp' })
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
  const name = 'OOM restarts on web-prod'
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
  expect(rowHead('Kim request', 'question · 40m', 37)).toEqual({ name: 'Kim request', status: 'question · 40m', statusBelow: false })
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
  expect(actionsFor({ ...plain, needsReason: 'finished' }, SWITCH, 80).map(a => a.id)).toEqual(['read', 'msg', 'hand', 'ren'])
  expect(actionsFor({ ...plain, needsReason: 'question' }, SWITCH, 80)).toEqual(ACTIONS)
  expect(actionsFor(plain, SWITCH, 80)).toEqual(ACTIONS)
  expect([READ.label, DISMISS.label]).toEqual(['Read', 'Dismiss'])
  expect([REVIEW_HINT, REVIEW_CLICK_HINT]).toEqual(['done: Read to open the result', 'done: click one to read it'])
  expect([resultLabel({ needsReason: 'finished' }), resultLabel({ needsReason: null })]).toEqual(['Result', 'Latest'])
  const bg = { ...plain, shortId: '1ab7a221', ask: '' }
  expect(openHint(bg, 104, SWITCH)).toBe('Open: this terminal switches to it; ← then Esc comes back here · or: claude attach 1ab7a221')
  expect(openHint(bg, 70, SWITCH)).toBe('Open: this terminal switches to it; ← then Esc comes back here')
  expect(openHint(bg, 50, SWITCH)).toBe('Open: switches this terminal to it')
  expect(openHint(bg, 30, SWITCH).length).toBeLessThanOrEqual(30)
  const done = { ...bg, needsReason: 'finished' as const }
  expect(openHint(done, 104, SWITCH)).toBe('Read: this terminal switches to it and marks it seen; ← then Esc comes back here')
  expect(openHint(done, 76, SWITCH)).toBe('Read: opens it here, marks it seen; ← then Esc returns')
  expect(openHint(done, 52, SWITCH)).toBe('Read: opens it here and marks it seen') // a narrow dock: a whole sentence
  expect(openHint(done, 30, SWITCH).length).toBeLessThanOrEqual(30)
})

test("in the brain's split window the hint says a session shows on the left, and nothing for the one there", () => {
  const bg = { ...plain, shortId: '1ab7a221', ask: '' }
  const done = { ...bg, needsReason: 'finished' as const }
  const stopped = { ...bg, isStopped: true }
  const asks = { ...bg, needsReason: 'question' as const, ask: 'Apply rule 1500? [Yes / No]' }
  const win = { ...bg, kind: 'interactive' as const, app: PHPSTORM }
  expect(openHint(bg, 74, SPLIT)).toBe('Open shows it on the left; so does a click on it in the list')
  expect(openHint(bg, 40, SPLIT)).toBe('Open shows it on the left')
  expect(openHint(asks, 74, SPLIT)).toBe('Open answers it on the left; so does a click on it in the list')
  expect(openHint(done, 74, SPLIT)).toBe('Read shows it on the left; it leaves Review once you move on')
  expect(openHint(stopped, 74, SPLIT)).toBe('Stopped: Open resumes it on the left; Message and Hand off need it running')
  expect(openHint(stopped, 40, SPLIT)).toBe('Stopped: Open resumes it on the left')
  expect(openHint({ ...stopped, needsReason: 'finished' }, 40, SPLIT)).toBe('Stopped: Read resumes it on the left')
  expect(openHint(win, 74, SPLIT)).toBe("It runs in PhpStorm, so it can't open here.")
  expect(openHint({ ...win, app: null }, 74, SPLIT)).toBe("It has a window of its own, so it can't open here.")
  for (const r of [bg, done, stopped, asks]) expect(openHint(r, 74, ON_LEFT)).toBe('') // it is there to see
  for (const r of [bg, done, stopped, asks, win]) {
    for (let room = MIN_WIDTH - BAR_CHROME; room <= 116; room++) {
      const hint = openHint(r, room, SPLIT)
      expect(hint.length).toBeLessThanOrEqual(room)
      expect(hint).not.toMatch(/attach|terminal tab|Esc/) // never the ways of the other windows
    }
  }
})

test("where this terminal can't switch, the hint says Open and Read copy the attach command, at every width", () => {
  const bg = { ...plain, shortId: '1ab7a221', ask: '' }
  expect(openHint(bg, 104, COPY)).toBe('Open: copies claude attach 1ab7a221 to paste in a new terminal tab')
  expect(openHint(bg, 40, COPY)).toBe('Open: copies claude attach 1ab7a221')
  expect(openHint(bg, 34, COPY)).toBe('Open: copies its attach command')
  const done = { ...bg, needsReason: 'finished' as const }
  expect(openHint(done, 104, COPY)).toBe('Read: copies claude attach 1ab7a221 to paste in a new terminal tab')
  const stopped = { ...bg, isStopped: true }
  expect(openHint(stopped, 120, COPY)).toBe('Stopped: Open copies claude attach 1ab7a221 to resume it in a new terminal tab; Message and Hand off need it running')
  expect(openHint(stopped, 104, COPY)).toBe('Stopped: Open copies claude attach 1ab7a221 to resume it in a new terminal tab')
  expect(openHint({ ...stopped, needsReason: 'finished' as const }, 50, COPY)).toBe('Stopped: Read copies claude attach 1ab7a221')
  for (const w of [20, 30, 44, 60, 80, 104]) for (const r of [bg, done, stopped]) expect(openHint(r, w, COPY).length).toBeLessThanOrEqual(w)
  // Never the switch wording, never the arrow-and-Esc way back.
  for (const r of [bg, done, stopped]) expect(openHint(r, 104, COPY)).not.toMatch(/switch|\u2190|Esc/)
  // A question waiting in a dialog is answered in that new tab.
  expect(openHint({ ...bg, needsReason: 'question' as const, ask: 'Apply rule 1500? [Yes / No]' }, 104, COPY)).toBe(
    'Open: copies claude attach 1ab7a221 to answer it in a new terminal tab',
  )
  // A window of its own is the same either way.
  for (const w of [COPY, SWITCH, SPLIT]) expect(openHint({ ...bg, kind: 'interactive', app: PHPSTORM }, 104, w)).toBe("It runs in PhpStorm, so it can't open here.")
})

test('a stopped session says Open (or Read) resumes it and why Message and Hand off wait, at every width', () => {
  const stopped = { ...plain, shortId: 'ee211aa1', isStopped: true, ask: '' }
  expect(openHint(stopped, 104, SWITCH)).toBe('Stopped: Open resumes it here (\u2190 then Esc returns); Message and Hand off need it running')
  expect(openHint(stopped, 70, SWITCH)).toBe('Stopped: Open resumes it; Message and Hand off need it running')
  expect(openHint(stopped, 44, SWITCH)).toBe('Stopped: Open first to Message, Hand off') // a narrow dock keeps the why
  expect(openHint(stopped, 36, SWITCH)).toBe('Stopped: Open resumes it')
  const review = { ...stopped, needsReason: 'finished' as const }
  expect(openHint(review, 90, SWITCH)).toBe('Stopped: Read resumes it and marks it seen; Message and Hand off need it running')
  expect(openHint(review, 50, SWITCH)).toBe('Stopped: Read resumes it and marks it seen')
  for (const w of [22, 30, 50, 80, 120]) {
    expect(openHint(review, w, SWITCH).length).toBeLessThanOrEqual(w)
    expect(openHint(stopped, w, SWITCH).length).toBeLessThanOrEqual(w)
  }
})

test('on a stopped session Message and Hand off are disabled; stopped has its own look, never red or idle grey', () => {
  expect([...disabledActions({ isStopped: true })]).toEqual(['msg', 'hand'])
  expect([...disabledActions({ isStopped: false })]).toEqual([])
  expect(STOPPED_STYLE.color).not.toBe('error')
  expect(STOPPED_STYLE.italic).toBe(true)
})

test("the list window: what fits, how far it goes, a scroll's step, keeping a pick in view", () => {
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
})

test("the bar's height counts its lines as drawn: border, title, result, hint or note, buttons", () => {
  const r = { ...row('a'), result: 'Raising the memory limit' }
  // At 110: border 2, title, one result line, the hint, one button row.
  expect(barHeight(r, 110, 1, SPLIT)).toBe(2 + 1 + 1 + 1 + 1)
  expect(barHeight(r, 110, 2, SPLIT)).toBe(2 + 1 + 1 + 2 + 1) // a note on two lines
  expect(barHeight({ ...r, result: '' }, 110, 1, SPLIT)).toBe(2 + 1 + 0 + 1 + 1)
  expect(barHeight(null, 110, 1, SPLIT)).toBe(3)
  // The one on the left: what it last said is there to read, and so is how it looks. Title and buttons only.
  expect(barTextLines(r, 110, ON_LEFT)).toEqual([])
  expect(barHeight(r, 110, 0, ON_LEFT)).toBe(2 + 1 + 1)
})

test('a question row: the bar says what it asks and that Open answers it', () => {
  const q = { ...row('q'), needsReason: 'question' as const, status: 'question · 11m', result: 'Planning the prod apply', ask: 'Apply rule 1500? [Yes / No]' }
  expect(barText(q)).toBe('Asks: Apply rule 1500? [Yes / No]')
  expect(barText({ ...q, ask: '' })).toBe('Latest: Planning the prod apply')
  expect(barText({ ...q, ask: '', result: '' })).toBe('')
  expect(openHint(q, 104, SWITCH)).toBe('Open answers it here: this terminal switches to it; ← then Esc comes back · or: claude attach q')
  expect(openHint(q, 44, SWITCH)).toBe('Open answers it here (← then Esc returns)')
  expect(openHint(q, 30, SWITCH)).toBe('Open answers it here')
  // The bar's height counts its lines: border 2, title, text, hint, one button row.
  expect(barHeight(q, 110, 1, SPLIT)).toBe(2 + 1 + 1 + 1 + 1)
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
