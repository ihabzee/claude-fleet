import { expect, test } from 'claude-code/testing'

import type { PaneRow } from '../types'
import { hostApp } from './app'
import {
  LIST_PANES,
  MIN_SPLIT_COLUMNS,
  closePane,
  focusPane,
  isShortId,
  leftColumns,
  listColumns,
  markLeft,
  nextLabel,
  nextWaiting,
  openLeft,
  paneTitle,
  parsePanes,
  replaceLeft,
  splitSocket,
  type Split,
} from './split'

const HOME = '/Users/me/claude-brain'
const CLAUDE = '/Users/me/.local/bin/claude'
const alone: Split = { brain: '%0', left: null, width: 186, claude: CLAUDE }
const both = { ...alone, left: { pane: '%3', sessionId: 'aaaa1111-x', isDead: false } }
const shown = { sessionId: 'bbbb2222-x', shortId: 'bbbb2222', name: 'OOM restarts' }

test("the window's tmux server is named after the brain's own background id, and only a real one", () => {
  expect(splitSocket('/Users/me/.claude/jobs/5eed0002')).toBe('fleet-5eed0002')
  expect(splitSocket('/Users/me/.claude/jobs/5eed0002/')).toBe('fleet-5eed0002')
  for (const no of [undefined, '', '/', '/Users/me/.claude/jobs/', '/tmp/x; rm -rf ~', '/jobs/5EED0002', '/jobs/5eed00021']) expect(splitSocket(no)).toBeNull()
  expect(isShortId('ab12cd34')).toBe(true)
  for (const no of ['', 'ab12cd3', 'ab12cd345', 'AB12CD34', 'ab12cd3;', '-b12cd34']) expect(isShortId(no)).toBe(false)
})

test('each side is known by its mark, never by its place; without a marked brain there is no split', () => {
  expect(LIST_PANES).toContain('-F')
  expect(parsePanes(`%0 186 0 brain  ${CLAUDE}\n`)).toEqual(alone)
  // Two sides, in either order.
  const left = `%3 186 0 left aaaa1111-x ${CLAUDE}`
  const brain = `%0 186 0 brain  ${CLAUDE}`
  expect(parsePanes(`${left}\n${brain}\n`)).toEqual(both)
  expect(parsePanes(`${brain}\n${left}\n`)).toEqual(both)
  // One that could not open stays, with what it said: tmux calls its pane dead.
  expect(parsePanes(`${brain}\n%3 186 1 left aaaa1111-x ${CLAUDE}\n`)?.left).toEqual({ ...both.left, isDead: true })
  // A path with a space, and none at all: claude from the PATH.
  expect(parsePanes('%0 186 0 brain  /Users/a b/claude\n')?.claude).toBe('/Users/a b/claude')
  expect(parsePanes('%0 186 0 brain  \n')?.claude).toBe('claude')
  // A pane nobody marked is nobody's: it is never taken for the brain or for the left.
  expect(parsePanes(`%7 186 0   ${CLAUDE}\n${brain}\n`)).toEqual(alone)
  for (const none of ['', 'no server running on /tmp/x', `%7 186 0   ${CLAUDE}\n`, `${left}\n`, '%0 0 0 brain  claude\n']) expect(parsePanes(none)).toBeNull()
})

test('the session keeps the wider half at every width, and both sides fit', () => {
  expect([listColumns(186), leftColumns(186)]).toEqual([79, 106])
  expect([listColumns(110), leftColumns(110)]).toEqual([47, 62])
  for (let w = MIN_SPLIT_COLUMNS; w <= 320; w++) {
    expect(leftColumns(w) + 1 + listColumns(w)).toBe(w)
    expect(leftColumns(w)).toBeGreaterThan(listColumns(w))
    expect(listColumns(w)).toBeGreaterThanOrEqual(34)
    expect(listColumns(w)).toBeLessThanOrEqual(80)
  }
})

test('another session takes the left pane there is, or a new one opens beside the brain; ids and argv only', () => {
  expect(replaceLeft(both, shown, HOME)).toEqual([
    'respawn-pane', '-k', '-t', '%3', '-c', HOME, CLAUDE, 'attach', 'bbbb2222', ';',
    'set-option', '-p', '-t', '%3', '@session', 'bbbb2222-x', ';',
    'set-option', '-p', '-t', '%3', '@title', 'OOM restarts', ';',
    'select-pane', '-t', '%3',
  ])
  expect(openLeft(alone, shown, HOME)).toEqual([
    'set-option', '-w', '-t', '%0', 'pane-border-status', 'top', ';',
    'split-window', '-h', '-b', '-P', '-F', '#{pane_id}', '-l', '106', '-t', '%0', '-c', HOME, CLAUDE, 'attach', 'bbbb2222',
  ])
  expect(markLeft('%4\n', alone, shown)).toEqual([
    'set-option', '-p', '-t', '%4', '@fleet', 'left', ';',
    'set-option', '-p', '-t', '%4', '@session', 'bbbb2222-x', ';',
    'set-option', '-p', '-t', '%4', '@title', 'OOM restarts',
  ])
  // The brain's own pane can never get the left's mark, whatever tmux answers.
  for (const no of ['', '%0\n', 'error', '%4 %5']) expect(markLeft(no, alone, shown)).toBeNull()
  expect(focusPane('%3')).toEqual(['select-pane', '-t', '%3'])
  expect(closePane('%3')).toEqual(['kill-pane', '-t', '%3'])
})

test("a session's name can't style the title or start another tmux command", () => {
  expect(paneTitle('#[fg=red]Deploy #{pane_pid}; kill-server;')).toBe('[fg=red]Deploy {pane_pid} kill-server')
  expect(paneTitle('a\n\tb\u001b[31m')).toBe('a b [31m')
  expect(paneTitle(' # ; ')).toBe('Session')
  expect(paneTitle('x'.repeat(200)).length).toBeLessThanOrEqual(60)
  for (const arg of replaceLeft(both, { ...shown, name: 'x ;' }, HOME).filter(a => a !== ';')) expect(arg.endsWith(';')).toBe(false)
})

const row = (id: string, needsReason: PaneRow['needsReason'], kind: PaneRow['kind'] = 'background') => ({ sessionId: id, needsReason, kind })

test('Next question counts and opens who waits on the person, questions before finishes, never the one on the left', () => {
  const rows = [row('done', 'finished'), row('perm', 'permission'), row('ask', 'question'), row('win', 'question', 'interactive'), row('err', 'error'), row('busy', null)]
  expect(nextLabel(rows, '', [])).toBe('Next question (3)') // not the window: it can't open on the left
  expect(nextLabel(rows, 'ask', ['ask'])).toBe('Next question (2)')
  expect(nextLabel([rows[0]!, rows[5]!], '', [])).toBe('Next to review (1)')
  expect(nextLabel([rows[0]!], 'done', ['done'])).toBe('')
  expect(nextLabel([rows[3]!, rows[5]!], '', [])).toBe('')
  // Pressed again and again with nothing answered: each once, in order, then the round starts over and does so again.
  const press = (times: number, from: string, shown: string[], waits = rows) => {
    const opened: string[] = []
    for (let i = 0; i < times; i++) {
      const label = nextLabel(waits, from, shown)
      const next = nextWaiting(waits, from, shown)
      if (next === null) break
      // The button names what it opens: never a question that turns out to be a finish, or the other way round.
      expect(label.startsWith(next.row.needsReason === 'finished' ? 'Next to review (' : 'Next question (')).toBe(true)
      ;({ sessionId: from } = next.row)
      shown = next.shown
      opened.push(from)
    }
    return opened
  }
  expect(press(8, '', [])).toEqual(['perm', 'ask', 'err', 'done', 'perm', 'ask', 'err', 'perm'])
  // One the person opened by hand counts as shown: Next goes on to the others first.
  expect(press(3, 'perm', ['perm'])).toEqual(['ask', 'err', 'done'])
  expect(press(3, 'ask', ['ask'])).toEqual(['perm', 'err', 'done'])
  // Answered, but its row not refreshed yet: never the one on the left. Nobody else waits: nothing to open.
  expect(nextWaiting([row('ask', 'question')], 'ask', ['ask'])).toBeNull()
  expect(nextWaiting([row('busy', null)], '', [])).toBeNull()
})

test("a session with its own window: the app that holds it, by its process's parents", () => {
  const ps = [
    '    1     0 /sbin/launchd',
    ' 1319     1 /Users/me/Applications/PhpStorm.app/Contents/MacOS/phpstorm',
    ' 2070  1319 (zsh)',
    '55690  2070 claude',
    '  700     1 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
    '  701   700 login',
    '  702   701 -zsh',
    '  703   702 /Users/me/.local/bin/claude',
    '  800     1 /Applications/Some Editor.app/Contents/Frameworks/Some Editor Helper.app/Contents/MacOS/Some Editor Helper',
    '  801   800 claude',
    '  900   901 a',
    '  901   900 b',
  ].join('\n')
  expect(hostApp(ps, 55690)).toEqual({ name: 'PhpStorm', path: '/Users/me/Applications/PhpStorm.app' })
  expect(hostApp(ps, 703)).toEqual({ name: 'Terminal', path: '/System/Applications/Utilities/Terminal.app' })
  expect(hostApp(ps, 801)).toEqual({ name: 'Some Editor', path: '/Applications/Some Editor.app' })
  expect(hostApp(ps, 900)).toBeNull() // a loop ends
  expect(hostApp(ps, 4242)).toBeNull()
  expect(hostApp('', 1)).toBeNull()
})
