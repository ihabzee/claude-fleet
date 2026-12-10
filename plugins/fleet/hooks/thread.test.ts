import { expect, test } from 'claude-code/testing'

import { emptyThread, envelopeSender, filterLine, isGroupShown, isOwnPrompt, isShown, parseThread, senderId, tagTurn, THREAD_CAP } from './thread'

const ENVELOPE = '<cross-session-message from="uds:/tmp/cc-socks/67553.sock" from-name="test-open3" from-mode="prompting">\nmigration step 2 finished'

test("a peer's envelope gives its sender's socket pid and name, from the opening tag only", () => {
  expect(envelopeSender(ENVELOPE)).toEqual({ pid: 67553, name: 'test-open3' })
  expect(envelopeSender('  <cross-session-message from-name="x">body from="uds:/tmp/cc-socks/9.sock"')).toEqual({ pid: null, name: 'x' })
  expect(envelopeSender('what needs me?')).toBe(null)
  expect(envelopeSender('quoted: <cross-session-message from-name="x">')).toBe(null) // not at the start: the person's text
})

test('the sender is the live agent with that pid; else the one session of that name; else nobody', () => {
  const agents = [
    { sessionId: 'a-x', pid: 67553 },
    { sessionId: 'b-x', pid: 4 },
  ]
  const rows = [
    { sessionId: 'a-x', name: 'test-open3' },
    { sessionId: 'b-x', name: 'Jen request' },
    { sessionId: 'c-x', name: 'twin' },
    { sessionId: 'd-x', name: 'Twin' },
  ]
  expect(senderId({ pid: 67553, name: 'renamed since' }, agents, rows)).toBe('a-x') // a pid beats a name
  expect(senderId({ pid: 999, name: 'JEN REQUEST' }, agents, rows)).toBe('b-x') // gone pid: by name, case aside
  expect(senderId({ pid: null, name: 'twin' }, agents, rows)).toBe(null) // two of that name: nobody, not a guess
  expect(senderId({ pid: null, name: '' }, agents, rows)).toBe(null)
})

test("a turn the person typed joins the filter; a peer's, a task notice's and a continuation's don't", () => {
  expect(isOwnPrompt('tell it to rerun the tests')).toBe(true)
  expect(isOwnPrompt(ENVELOPE)).toBe(false)
  expect(isOwnPrompt('<task-notification>done</task-notification>')).toBe(false)
  expect(isOwnPrompt('   ')).toBe(false)
})

test("a turn's rows are tagged with its sessions, a row can be about several, each session counts its turns", () => {
  let t = tagTurn(emptyThread(), ['t1', 'u1', 'a1', 'tu1'], ['a-x'])
  t = tagTurn(t, ['t2', 'a2'], ['b-x', 'a-x'])
  t = tagTurn(t, ['a2'], ['c-x']) // tagged again: keeps its sessions, gains the new one
  t = tagTurn(t, ['t3', 'a3'], []) // about nobody: nothing tagged, nothing counted
  const tags = new Map(t.tags)
  expect(tags.get('a1')).toEqual(['a-x'])
  expect(tags.get('a2')).toEqual(['b-x', 'a-x', 'c-x'])
  expect(tags.has('a3')).toBe(false)
  expect(t.turns).toEqual({ 'a-x': 2, 'b-x': 1, 'c-x': 1 })
})

test('the kept rows stop at the cap, the oldest going first; a bad stored value reads as empty', () => {
  let t = emptyThread()
  for (let i = 0; i < THREAD_CAP + 5; i++) t = tagTurn(t, [`r${i}`], ['a-x'])
  expect(t.tags.length).toBe(THREAD_CAP)
  expect(t.tags[0]?.[0]).toBe('r5')
  expect(t.tags.at(-1)?.[0]).toBe(`r${THREAD_CAP + 4}`)
  expect(parseThread(JSON.parse(JSON.stringify(t)))).toEqual(t)
  expect(parseThread(undefined)).toEqual(emptyThread())
  expect(parseThread({ v: 2, tags: [['x', ['a']]] })).toEqual(emptyThread())
  expect(parseThread({ v: 1, tags: [['ok', ['a']], ['bad', 'a'], [3, ['a']]], turns: { a: 2, b: -1, c: 'x' } })).toEqual({
    v: 1,
    tags: [['ok', ['a']]],
    turns: { a: 2 },
  })
})

test("filtered, a row shows when it is about that session: peers by sender, tagged rows by tag, the running turn's live", () => {
  const ctx = {
    tags: new Map([['a1', ['a-x']], ['a2', ['b-x']]]),
    running: new Set(['a-x']),
    peerId: (name: string) => ({ 'test-open3': 'a-x', 'Jen request': 'b-x' })[name] ?? null,
  }
  const row = (component: string, requestId: string, peerName?: string) => ({ component, requestId, peerName })
  // Nothing filtered: everything draws.
  expect(isShown(row('Welcome', 'w'), '', ctx)).toBe(true)
  expect(isShown(row('AssistantMessage', 'a2'), '', ctx)).toBe(true)
  // Filtered to a-x.
  expect(isShown(row('Welcome', 'w'), 'a-x', ctx)).toBe(false)
  expect(isShown(row('UserMessage', 'p1', 'test-open3'), 'a-x', ctx)).toBe(true)
  expect(isShown(row('UserMessage', 'p2', 'Jen request'), 'a-x', ctx)).toBe(false)
  expect(isShown(row('AssistantMessage', 'a1'), 'a-x', ctx)).toBe(true)
  expect(isShown(row('AssistantMessage', 'a2'), 'a-x', ctx)).toBe(false)
  expect(isShown(row('ToolUse', 'live'), 'a-x', ctx)).toBe(true) // untagged, in the running turn about a-x
  expect(isShown(row('ToolUse', 'live'), 'b-x', ctx)).toBe(false)
  expect(isShown(row('AssistantMessage', 'old'), 'a-x', { ...ctx, running: null })).toBe(false) // untagged, no turn
})

test('the filter line: how to filter, or what it shows and what came elsewhere, in the longest wording that fits', () => {
  const none = { name: '', turns: 0, elsewhere: 0 }
  expect(filterLine(none, 80)).toEqual({ lead: 'Click a session to show only its messages on the left', tail: '', below: null })
  expect(filterLine(none, 44).lead).toBe('Click a session to show only its messages')
  expect(filterLine(none, 30).lead).toBe('Click a session to filter')
  expect(filterLine(none, 12).lead.length).toBeLessThanOrEqual(12)
  const one = { name: 'test-open3', turns: 1, elsewhere: 0 }
  expect(filterLine(one, 80)).toEqual({ lead: 'Filtered: test-open3 \u00b7 1 message', tail: '', below: null })
  expect(filterLine({ ...one, turns: 3, elsewhere: 2 }, 80)).toEqual({
    lead: 'Filtered: test-open3 \u00b7 3 messages',
    tail: ' \u00b7 2 new elsewhere',
    below: null,
  })
  expect(filterLine({ ...one, turns: 0 }, 80).lead).toBe('Filtered: test-open3 \u00b7 nothing from it yet')
  // Narrower: two lines rather than drop a part; " · [ Show all ]" always has room on the second.
  expect(filterLine({ ...one, turns: 3, elsewhere: 2 }, 54)).toEqual({ lead: 'Filtered: test-open3', tail: '', below: '3 messages \u00b7 2 new elsewhere' })
  expect(filterLine({ ...one, turns: 3, elsewhere: 2 }, 36)).toEqual({ lead: 'Filtered: test-open3', tail: '', below: '2 new elsewhere' }) // the news before the count
  expect(filterLine({ ...one, turns: 3 }, 36)).toEqual({ lead: 'Filtered: test-open3', tail: '', below: '3 messages' })
  // A name that won't fit beside the button gets the line; the count, elsewhere and the button go below it.
  const long = { name: 'Fleet pane: clearer session rows', turns: 1, elsewhere: 2 }
  expect(filterLine(long, 37)).toEqual({ lead: 'Filtered: Fleet pane: clearer sessio\u2026', tail: '', below: '2 new elsewhere' })
  expect(filterLine({ ...long, elsewhere: 0 }, 37).below).toBe('1 message')
  expect(filterLine(long, 50)).toEqual({ lead: 'Filtered: Fleet pane: clearer session rows', tail: '', below: '1 message \u00b7 2 new elsewhere' })
  for (const room of [22, 26, 37, 54, 80]) {
    const l = filterLine({ name: 'OOM restarts on som-prod pods and memory', turns: 12, elsewhere: 3 }, room)
    const button = ' \u00b7 [ Show all ]'.length
    if (l.below === null) expect(l.lead.length + l.tail.length + button).toBeLessThanOrEqual(room)
    else {
      expect(l.lead.length).toBeLessThanOrEqual(room)
      expect(l.below.length + button).toBeLessThanOrEqual(room)
    }
  }
})

test("a folded run of tool calls draws while any of its calls would; by the row's id when the host gives none", () => {
  const ctx = { tags: new Map([['tu-a', ['a-x']], ['tu-b', ['b-x']], ['g-old', ['a-x']]]), running: null, peerId: () => null }
  expect(isGroupShown(['tu-a'], 'g1', 'a-x', ctx)).toBe(true)
  expect(isGroupShown(['tu-b'], 'g1', 'a-x', ctx)).toBe(false)
  expect(isGroupShown(['tu-b', 'tu-a'], 'g1', 'a-x', ctx)).toBe(true)
  expect(isGroupShown([], 'g-old', 'a-x', ctx)).toBe(true) // no call ids (an older host): the row's own
  expect(isGroupShown(['tu-b'], 'g1', '', ctx)).toBe(true) // nothing filtered
})
