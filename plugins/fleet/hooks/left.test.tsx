// A session on the left of the brain's window: what a press does to that window, and what the right side then shows
// (DECISIONS "Session on the left"). tmux is the one of brain-world.ts; split.test.ts has the argv themselves.
import { expect, test } from 'claude-code/testing'

import type { Card } from '../types'
import { typesForPerson } from './brain-hooks'
import {
  AGENTS, FLEET14, HOME, LONG, START, actions, allText, finishedCard, fleetTool, paneAt, paneProps, rowsOf, world, type World,
} from './brain-world'
import { newCard } from './card'
import { TOO_NARROW } from './left'
import { ASK, BACK, NOTHING_ELSE, REPLIED, SELF_ASKS } from './pane'

type Drawn = { find: (q: { key?: string; type?: string; text?: string | RegExp }) => Promise<{ props: Record<string, unknown>; children: unknown[] } | undefined> }
/** The left side: the session it is marked with, what runs there, its title, and whether it has the keyboard. */
const leftOf = (w: World) => {
  const p = w.tmux?.panes.find(p => p.mark === 'left')
  return p === undefined ? null : { session: p.session, runs: p.runs, title: p.title, hasKeys: w.tmux?.active === p.id }
}
/** The list's own click gave the keyboard to its side, as tmux does before the plugin hears of the press. */
const clickedRight = (w: World) => void (w.tmux!.active = '%0')
const labelOf = async (ui: Drawn, key: string) => (await ui.find({ key }))?.props['label']
const barOf = async (ui: Drawn) => allText((await ui.find({ key: 'bar' }))?.children ?? '')
/** How the pane was last asked to sit: over the chat, or wherever the host seats it. */
const seatAsked = (w: World) => (w.opened.at(-1)?.['placement'] === 'full' ? 'full' : 'ordinary')
const SPLIT14 = { agents: FLEET14, split: 186 }

test('a click on a session opens it on the left with the keyboard, and the whole list takes the right side', async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  expect(await ui.find({ type: 'Text', text: 'Click a session to open it on the left' })).toBeDefined()
  expect(await barOf(ui)).toContain('Open shows it on the left; so does a click on it in the list')
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(leftOf(w)).toEqual({ session: 'bbbb2222-x', runs: '/bin/claude attach bbbb2222', title: LONG, hasKeys: true })
  expect(w.opened.at(-1)).toMatchObject({ id: 'fleet', placement: 'full', focus: true })
  // An attach like any other: nothing sent, asked, filled in, stopped or copied.
  expect([w.sent, w.asked, w.filled, w.toasts]).toEqual([[], [], [], []])
  expect(w.argv.some(a => a[0] === 'claude' && a[1] !== 'agents')).toBe(false)

  // The list over the brain's chat: the way on and the way back first, every session, the box for the brain last.
  await ui.redraw(paneProps(79, 120, 'full'))
  expect(await labelOf(ui, 'next')).toBe('Next question (2)')
  expect(await labelOf(ui, 'back')).toBe(BACK)
  expect(await labelOf(ui, 'ask')).toBe(ASK)
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.filter(b => b.key?.startsWith('row-')).length).toBe(14)
  expect(buttons[0]?.key).toBe('next')
  expect(buttons.at(-1)?.key).toBe('ask')
  // It is there to see: no Open, no hint how to open it, no copy of what it last said.
  expect(actions(buttons)).toEqual([['msg', 'bbbb2222-x'], ['hand', 'bbbb2222-x'], ['ren', 'bbbb2222-x'], ['remove', 'bbbb2222-x']])
  for (const key of ['hint', 'result', 'strip-0']) expect(await ui.find({ key })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Click a session/ })).toBeUndefined()

  // The brain's chat (Esc, typed text or a dialog brought it back): a line of buttons, no list, Next last.
  await ui.redraw(paneProps(79, 6, 'inline'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.props['label'])).toEqual(['Fleet list', 'Close left side', 'Next question (2)'])
  await ui.unmount()
})

test('both views stay inside the right side at every width it can have', async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-dddd4444-x' })
  for (const placement of ['full', 'inline'] as const) {
    for (const columns of [34, 40, 47, 60, 70, 79, 80]) {
      await ui.redraw(paneProps(columns, 120, placement))
      for (const t of await ui.findAll({ type: 'Text' })) for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(columns - 2)
      for (const b of await ui.findAll({ type: 'Box' })) {
        if (typeof b.props['width'] === 'number') expect(b.props['width'] as number).toBeLessThanOrEqual(columns - 2)
      }
    }
  }
  await ui.unmount()
})

test('another session takes the same left side; a finished one counts as read once it leaves it, not before', async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  expect(await ui.find({ type: 'Text', text: 'Review · 1 · done: click one to read it' })).toBeDefined()
  await ui.press({ key: 'row-dddd4444-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  const pane = w.tmux!.panes[0]!.id
  expect(w.store.get('seen')).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Review · 1/ })).toBeDefined()
  // Its own row again: it only gets the keyboard back, and what the person typed there stays.
  await w.clock.advance(1000)
  clickedRight(w)
  w.tmux!.ran.length = 0
  await ui.press({ key: 'row-dddd4444-x' })
  expect(w.tmux!.ran).toEqual([['select-pane', '-t', pane]])
  await ui.press({ key: 'row-eeee5555-x' })
  expect(w.tmux!.panes.map(p => [p.id, p.mark, p.session, p.runs])).toEqual([
    [pane, 'left', 'eeee5555-x', '/bin/claude attach eeee5555'],
    ['%0', 'brain', '', ''],
  ])
  expect(w.store.get('seen')).toEqual({ 'dddd4444-x': '2026-12-07T21:15:00Z' })
  expect(await ui.find({ type: 'Text', text: /^Review/ })).toBeUndefined()
  await ui.unmount()
})

test('Next question walks through everyone who waits on you, questions first, and its label names what comes', async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  const next = async () => {
    const label = await labelOf(ui, 'next')
    clickedRight(w)
    await ui.press({ key: 'next' })
    await ui.redraw(paneProps(79, 120, 'full'))
    return [label, leftOf(w)?.session, leftOf(w)?.hasKeys]
  }
  expect(await next()).toEqual(['Next question (2)', 'aaaa1111-x', true])
  // The other half of a double click skips nobody, and the session has the keyboard again once that is over.
  expect(await next()).toEqual(['Next question (1)', 'aaaa1111-x', false])
  await w.clock.advance(700)
  expect(leftOf(w)?.hasKeys).toBe(true)
  expect(await next()).toEqual(['Next question (1)', 'abab7777-x', true])
  await w.clock.advance(700)
  expect(await next()).toEqual(['Next to review (1)', 'dddd4444-x', true])
  await w.clock.advance(700)
  expect(await next()).toEqual(['Next question (2)', 'aaaa1111-x', true]) // nothing answered: the round starts over
  // The bar and the list follow: the one on the left is the one selected.
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'aaaa1111-x')).toBe(true)
  await ui.unmount()
})

test('once nobody else waits, a line says so where Next was, and the way back keeps its place', async ($, on) => {
  const w = world(on, { agents: AGENTS, split: 186 }) // one waits: test-a
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'next' })
  await ui.redraw(paneProps(79, 120, 'full'))
  expect(leftOf(w)?.session).toBe('aaaa1111-x')
  expect(await ui.find({ key: 'next' })).toBeUndefined()
  expect(allText((await ui.find({ key: 'nav-0' }))?.children)).toBe(NOTHING_ELSE)
  expect(await labelOf(ui, 'back')).toBe(BACK)
  await ui.redraw(paneProps(79, 6, 'inline'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.props['label'])).toEqual(['Fleet list', 'Close left side'])
  await ui.unmount()
})

test('Back to the brain closes the left side and the list docks again; the session runs on', async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  await w.clock.advance(700)
  await ui.press({ key: 'back' })
  expect(w.tmux!.panes.map(p => p.id)).toEqual(['%0'])
  expect(seatAsked(w)).toBe('ordinary')
  expect(w.argv.some(a => a[1] === 'stop' || a[1] === 'rm')).toBe(false)
  await ui.redraw(paneProps(82))
  for (const key of ['nav-0', 'ask', 'strip-0']) expect(await ui.find({ key })).toBeUndefined()
  expect((await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('row-')).length).toBe(14)
  expect(await labelOf(ui, 'open-bbbb2222-x')).toBe('Open') // still selected, and it can open again
  await ui.unmount()
})

test("a left side that closed by itself gives the list back at once, and its finished session counts as read", async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-dddd4444-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  // Ctrl+Z over there, or the session was removed: its pane goes, and the brain's side is wide again.
  w.tmux!.panes = w.tmux!.panes.filter(p => p.mark === 'brain')
  await ui.redraw(paneProps(82, 120, 'full'))
  await w.clock.settle()
  expect(seatAsked(w)).toBe('ordinary')
  await ui.redraw(paneProps(82))
  expect(await ui.find({ key: 'nav-0' })).toBeUndefined()
  expect(w.store.get('seen')).toEqual({ 'dddd4444-x': '2026-12-07T21:15:00Z' })
  await ui.unmount()
})

test('a session that could not open keeps saying why on the left: not read, and its row tries again', async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-dddd4444-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  const pane = w.tmux!.panes[0]!
  pane.isDead = true // `claude attach` failed: tmux keeps its last words there
  await w.clock.advance(5000)
  expect(leftOf(w)?.session).toBe('dddd4444-x')
  w.tmux!.ran.length = 0
  await ui.press({ key: 'row-dddd4444-x' })
  expect(w.tmux!.ran[0]?.slice(0, 4)).toEqual(['respawn-pane', '-k', '-t', pane.id])
  pane.isDead = true
  await ui.press({ key: 'row-eeee5555-x' })
  expect(leftOf(w)?.session).toBe('eeee5555-x')
  expect(w.store.get('seen')).toBeUndefined() // its result was never on screen: still to review
  expect(await ui.find({ type: 'Text', text: /^Review · 1/ })).toBeDefined()
  await ui.unmount()
})

/** The pane above the prompt, as the terminal seats it in a window of that many columns. */
const above = (columns: number, bodyRows: number) => ({ ...(paneAt(columns - 4, bodyRows, 'inline') as object), viewport: { columns, rows: 40, isFullscreen: true } }) as never

test('in a window too narrow for two sides the header says so, and a click only selects', async ($, on) => {
  const w = world(on, { agents: FLEET14, split: 79 })
  await $.session.start(START)
  const ui = await $.ui.mount(above(79, 120))
  expect(await ui.find({ type: 'Text', text: 'To open sessions here, make this window wider' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Click a session/ })).toBeUndefined()
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(w.tmux!.panes.length).toBe(1)
  expect(w.tmux!.ran).toEqual([])
  expect(await barOf(ui)).toContain(TOO_NARROW)
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'bbbb2222-x')).toBe(true)
  // Nothing moved, so the next click counts at once.
  await ui.press({ key: 'row-eeee5555-x' })
  expect(await barOf(ui)).toContain('IT security review')
  // Next opens nobody either, so the one it named still comes next in a wider window.
  await ui.press({ key: 'next' })
  expect(await barOf(ui)).toContain(TOO_NARROW)
  w.tmux!.width = 186
  await w.clock.advance(1000)
  await ui.press({ key: 'next' })
  expect(leftOf(w)?.session).toBe('aaaa1111-x')
  await ui.unmount()
})

test("in a seat too short for everything the bar's buttons stay in view", async ($, on) => {
  const w = world(on, { agents: FLEET14, split: 78 })
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(above(78, 120))
  for (const id of ['bbbb2222-x', 'dddd4444-x', 'eeee5555-x', 'abab7777-x']) {
    await ui.redraw(paneProps(74, 120, 'inline'))
    await ui.press({ key: `row-${id}` }) // each also has a line to say why it didn't open
    // The terminal keeps a height the person once dragged it to: 13 rows there leave the pane 11.
    for (const bodyRows of [11, 12, 14, 16, 40]) {
      await ui.redraw(paneProps(74, bodyRows, 'inline'))
      expect(rowsOf((await ui.findAll({ type: 'Box' }))[0])).toBeLessThanOrEqual(bodyRows)
      expect(await barOf(ui)).toContain(TOO_NARROW)
      const open = id === 'dddd4444-x' ? 'read' : 'open'
      for (const button of [open, 'msg', 'hand', 'ren', 'remove']) expect(await ui.find({ key: `${button}-${id}` })).toBeDefined()
    }
  }
  await ui.unmount()
})

test("when tmux can't open it the bar says why, and no side is left behind without a name", async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  w.tmux!.failing = { isIt: c => c[0] === 'split-window', says: 'no space for new pane' }
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(await barOf(ui)).toContain("It didn't open on the left: no space for new pane")
  // It opened but can't be marked: nobody could close it by name again, so it goes at once. The brain's pane never does.
  w.tmux!.failing = { isIt: c => c.includes('@session'), says: 'no server' }
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(w.tmux!.panes.map(p => p.id)).toEqual(['%0'])
  expect(seatAsked(w)).toBe('ordinary')
  await ui.unmount()
})

test("a press on the phone selects or copies the command, and moves nothing on the Mac", async ($, on) => {
  const w = world(on, SPLIT14)
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const phone = await $.ui.mount({ ...(paneAt(60) as object), surface: 'mobile' } as never)
  await phone.press({ key: 'row-bbbb2222-x' })
  for (const key of ['next', 'back', 'ask']) expect(await phone.find({ key })).toBeUndefined()
  expect(actions(await phone.findAll({ type: 'Button' })).every(a => a[1] === 'bbbb2222-x')).toBe(true)
  // Open and Read there do what their hint says, whatever window the Mac has.
  await phone.press({ key: 'open-bbbb2222-x' })
  expect(await barOf(phone)).toContain('Copied: claude attach bbbb2222')
  await phone.press({ key: 'row-dddd4444-x' })
  await phone.press({ key: 'read-dddd4444-x' })
  expect(await barOf(phone)).toContain('Copied: claude attach dddd4444')
  expect(w.tmux!.ran).toEqual([])
  expect(leftOf(w)).toBeNull()
  await phone.unmount()
})

test('words for the brain start in its own prompt: the list gives way to the chat first', async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  const filled: string[] = []
  for (const key of ['ask', 'msg-bbbb2222-x', 'hand-bbbb2222-x', 'ren-bbbb2222-x', 'new']) {
    await $.command.run({ command: 'fleet', args: '' } as never) // the whole list again: the person asked
    expect(seatAsked(w)).toBe('full')
    await w.clock.advance(700)
    await ui.press({ key })
    expect(seatAsked(w)).toBe('ordinary')
    filled.push(w.filled.at(-1) ?? '')
  }
  expect(filled).toEqual(['', `Tell "${LONG}": `, `Hand off from "${LONG}" to `, `Rename "${LONG}" to `, 'Start a session in @/Users/me/'])
  expect(leftOf(w)?.session).toBe('bbbb2222-x') // the session stays where it is
  await ui.unmount()
})

test("the person's own words in the prompt stay there: the list stands over them, and Message goes before them", async ($, on) => {
  const w = world(on, SPLIT14)
  on('prompt.submit', ($, e) => e as never)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  // The host gives a pane the whole side only while the prompt is empty.
  w.prompt = 'look at the export again'
  await ui.press({ key: 'row-bbbb2222-x' })
  expect([seatAsked(w), w.prompt]).toEqual(['ordinary', 'look at the export again'])
  await ui.redraw(paneProps(79, 30, 'inline'))
  expect(await labelOf(ui, 'next')).toBe('Next question (2)')
  expect(await ui.find({ key: 'bar' })).toBeDefined()
  expect(await ui.find({ key: 'ask' })).toBeUndefined() // the prompt itself is right under it
  // Message: they are what to tell it. For another session, only the name changes.
  await w.clock.advance(700)
  await ui.press({ key: 'msg-bbbb2222-x' })
  expect(w.prompt).toBe(`Tell "${LONG}": look at the export again`)
  expect(await ui.find({ key: 'strip-0' })).toBeDefined()
  await w.clock.advance(700)
  await ui.press({ key: 'to-list' })
  expect(await ui.find({ key: 'nav-0' })).toBeDefined()
  await w.clock.advance(700)
  await ui.press({ key: 'row-eeee5555-x' })
  await w.clock.advance(700)
  await ui.press({ key: 'msg-eeee5555-x' })
  expect(w.prompt).toBe('Tell "IT security review": look at the export again')
  // Sent: the answer comes in the chat, so the chat gets the room.
  await w.clock.advance(700)
  await ui.press({ key: 'to-list' })
  await $.prompt.submit({ text: w.prompt } as never)
  expect(await ui.find({ key: 'strip-0' })).toBeDefined()
  await ui.unmount()
})

test("fleet's own words in the prompt, untouched, never keep the list away", async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  for (const key of ['msg-bbbb2222-x', 'new']) {
    await w.clock.advance(700)
    await ui.redraw(paneProps(79, 120, 'full'))
    await ui.press({ key })
    expect(w.prompt).not.toBe('')
    await w.clock.advance(700)
    await ui.redraw(paneProps(79, 6, 'inline'))
    await ui.press({ key: 'to-list' })
    expect([seatAsked(w), w.prompt]).toEqual(['full', ''])
  }
  await ui.unmount()
})

test('a session with a window of its own: a click only selects it, and Show brings the app it runs in forward', async ($, on) => {
  const w = world(on, SPLIT14)
  w.ps = ['    1     0 /sbin/launchd', '  500     1 /Users/me/Applications/PhpStorm.app/Contents/MacOS/phpstorm', '    4   500 claude'].join('\n')
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  expect(allText((await ui.find({ key: 'row-cccc3333-x' }))?.children)).toContain('webapp · PhpStorm')
  await ui.press({ key: 'row-cccc3333-x' })
  expect(w.tmux!.ran).toEqual([])
  expect(await barOf(ui)).toContain("It runs in PhpStorm, so it can't open here.")
  expect(await barOf(ui)).toContain('close it in PhpStorm to stop')
  expect(await labelOf(ui, 'show-cccc3333-x')).toBe('Show PhpStorm')
  await ui.press({ key: 'show-cccc3333-x' })
  expect(w.argv.filter(a => a[0] === 'open')).toEqual([['open', '-a', '/Users/me/Applications/PhpStorm.app']])
  expect(await barOf(ui)).toContain('PhpStorm is in front: this session is in its terminal.')
  // Looked up once per process, not at every refresh.
  await w.clock.advance(20_000)
  expect(w.argv.filter(a => a[0] === 'ps').length).toBe(1)
  await ui.unmount()
})

test('the other half of a double click does nothing, whatever stands under the pointer by then', async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  for (const key of ['remove-bbbb2222-x', 'row-eeee5555-x', 'back', 'ask', 'new']) {
    clickedRight(w) // a slow double click: to tmux its second half is a click of its own
    await ui.press({ key })
    expect(leftOf(w)?.session).toBe('bbbb2222-x')
  }
  expect([w.asked, w.filled]).toEqual([[], []])
  expect(seatAsked(w)).toBe('full')
  // The session gets the keyboard back even where the click hit no button at all, or the host kept it to itself.
  await w.clock.advance(700)
  expect(leftOf(w)?.hasKeys).toBe(true)
  // Only then: a click on the list later on keeps the keyboard there.
  clickedRight(w)
  await w.clock.advance(3000)
  expect(leftOf(w)?.hasKeys).toBe(false)
  // In the list itself no row moves: two quick clicks on two rows both count, and the last one stays.
  await ui.press({ key: 'row-eeee5555-x' })
  await ui.press({ key: 'row-ffff6666-x' })
  expect(leftOf(w)).toMatchObject({ session: 'ffff6666-x', hasKeys: true })
  // The box and the strip's button stand in the same place: the second half of a click on one is not a click on the other.
  await w.clock.advance(700)
  await ui.press({ key: 'ask' })
  await ui.redraw(paneProps(79, 6, 'inline'))
  await ui.press({ key: 'to-list' })
  expect(seatAsked(w)).toBe('ordinary')
  await w.clock.advance(700)
  await ui.press({ key: 'to-list' })
  expect(seatAsked(w)).toBe('full')
  await ui.unmount()
})

test('of clicks that come faster than a session opens, only the last one opens', async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await Promise.all(['row-bbbb2222-x', 'row-eeee5555-x', 'row-ffff6666-x'].map(key => ui.press({ key })))
  expect(leftOf(w)?.session).toBe('ffff6666-x')
  expect(w.tmux!.ran.filter(c => c[0] === 'split-window').length).toBe(1)
  expect(w.tmux!.ran.some(c => c[0] === 'respawn-pane')).toBe(false) // the others were never started
  await ui.unmount()
})

const done = { reason: 'answer', answer: 'All quiet.', durationMs: 10, isAborted: false, turnId: 't1' } as never

test("the box under the list says when the brain replied or needs you, until its chat is in view", async ($, on) => {
  const w = world(on, SPLIT14)
  on('turn.complete', ($, e) => ({ text: e.answer }))
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await $.turn.complete(done) // the chat is in view: no news
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(79, 120, 'full'))
  expect(await labelOf(ui, 'ask')).toBe(ASK)
  await $.turn.complete(done)
  expect(await labelOf(ui, 'ask')).toBe(REPLIED)
  await ui.redraw(paneProps(79, 6, 'inline')) // the chat, and with it the reply
  await ui.redraw(paneProps(79, 120, 'full'))
  expect(await labelOf(ui, 'ask')).toBe(ASK)
  // Its own question waits: that goes first.
  const own: Card = { ...newCard('brain-x', 'background', { cwd: HOME, repoRoot: null, branch: null, worktree: null }, '2026-12-07T21:00:00Z'), needsMe: { reason: 'question', since: '2026-12-07T21:57:00Z' } }
  w.store.set('card:brain-x', own)
  await w.clock.advance(5000) // the next refresh reads it
  expect(await labelOf(ui, 'ask')).toBe(SELF_ASKS)
  expect(await ui.find({ key: 'self' })).toBeUndefined() // said once
  await ui.unmount()
})

test('off the fullscreen layout, where no pane covers the chat, the list and the strip follow what was asked for', async ($, on) => {
  const w = world(on, SPLIT14)
  on('prompt.submit', ($, e) => e as never)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...(paneAt(182, 40, 'inline') as object), viewport: { columns: 186, rows: 46, isFullscreen: false } } as never)
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.redraw(paneProps(77, 40, 'inline')) // the full seat there is an inline one, over the prompt
  expect(await ui.find({ key: 'ask' })).toBeUndefined()
  expect(await ui.find({ key: 'nav-0' })).toBeDefined()
  await $.prompt.submit({ text: 'what is waiting?' } as never)
  expect(await ui.find({ key: 'strip-0' })).toBeDefined()
  await w.clock.advance(700)
  await ui.press({ key: 'to-list' })
  expect(await ui.find({ key: 'nav-0' })).toBeDefined()
  await ui.unmount()
})

test("the window opened again offers the left side from its first picture; only a press that finds no window takes that back", async ($, on) => {
  const w = world(on, SPLIT14)
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  const window = w.tmux!.panes
  const offers = async () => [
    (await ui.findAll({ type: 'Text' })).map(t => t.text).find(t => /^(Click a session|To open sessions|Sessions open)/.test(t)),
    await labelOf(ui, 'next'),
  ]
  const HERE = ['Click a session to open it on the left', 'Next question (2)']
  const ELSEWHERE = ['Sessions open here when you start the brain with: brain', undefined]
  expect(await offers()).toEqual(HERE)
  // Closed, and nothing tells a plugin when a terminal opens: what is drawn meanwhile is what `brain` shows first.
  w.tmux!.panes = []
  await w.clock.advance(11_000)
  expect(await offers()).toEqual(HERE)
  // Seen with a bare `claude attach` instead: a press selects, and says how to get the window.
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(leftOf(w)).toBeNull()
  expect((await ui.findAll({ type: 'Button' })).some(b => b.key === 'open-bbbb2222-x')).toBe(true)
  expect(await offers()).toEqual(ELSEWHERE)
  // Then opened with `brain`: it knows within a second.
  w.tmux!.panes = window
  await w.clock.advance(1000)
  expect(await offers()).toEqual(HERE)
  // Known, it isn't asked for every second any more.
  const looks = () => w.argv.filter(a => a.includes('list-panes')).length
  const before = looks()
  await w.clock.advance(4000)
  expect(looks() - before).toBeLessThanOrEqual(1)
  // Next pressed where nothing can open has shown nobody: that session still comes first once there is a window.
  w.tmux!.panes = []
  await ui.press({ key: 'next' })
  expect([leftOf(w), ...(await offers())]).toEqual([null, ...ELSEWHERE])
  w.tmux!.panes = window
  await w.clock.advance(1000)
  await ui.press({ key: 'next' })
  expect(leftOf(w)?.session).toBe('aaaa1111-x')
  await ui.unmount()
})

test('a Mac without tmux: a click selects, Open copies the command, and the line names what is missing', async ($, on) => {
  const w = world(on, { agents: FLEET14, split: 0 })
  w.tmux = null
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  expect(await ui.find({ type: 'Text', text: 'To open sessions here, install tmux and run: brain' })).toBeDefined()
  await ui.press({ key: 'row-bbbb2222-x' })
  await ui.press({ key: 'open-bbbb2222-x' })
  expect(await barOf(ui)).toContain('Copied: claude attach bbbb2222. Paste it in a new terminal tab to open it.')
  await ui.unmount()
})

test("in the brain nothing can type into a session's screen: words there would count as the person's own", async ($, on) => {
  world(on, SPLIT14)
  await $.session.start(START)
  const denied = async (tool: string, command: string) => {
    const r = await $.tool.call({ tool, command } as never)
    return String(r.text ?? r.deny ?? '')
  }
  expect(await denied('Bash', 'tmux -L fleet-b0b0b0b0 send-keys -t fleet "yes" Enter')).toContain('fleet_send')
  expect(await denied('Monitor', 'tmux -L fleet-b0b0b0b0 list-panes')).toContain('fleet_send') // any tool that runs a command
  expect(await denied('Bash', 'claude attach bbbb2222')).toContain('fleet_start / fleet_stop')
  expect((await $.tool.call(fleetTool('fleet_list'))).result).toContain('test-a')

  for (const typing of [
    'tmux send-keys x', '/opt/homebrew/bin/tmux ls', '"/opt/homebrew/bin/tmux" ls', 'cd x && tmux ls', 'x=$(tmux ls)', 'sh -c "tmux ls"', "/bin/zsh -lc 'tmux ls'",
    'env -u TMUX tmux ls', 'A=1 B=2 tmux ls', 'sleep 1; tmux ls', 'if tmux ls; then x; fi', 'if true; then tmux ls; fi', 'echo x | xargs tmux send-keys', 'true\ntmux ls',
    '(tmux ls)', '{ tmux ls; }', '`tmux ls`', '! tmux ls', 'nohup tmux ls &', 'time tmux ls', "'tmux' ls",
    `osascript -e 'tell application "System Events" to keystroke "yes"'`, `osascript -e 'tell application "Terminal" to do script "x"'`,
    `osascript <<'X'\ntell application "iTerm"\n  tell current session to write text "yes"\nX`,
  ]) expect(typesForPerson(typing), typing).toBe(true)
  for (const fine of [
    'grep -rn tmux docs', 'cat scripts/brain.tmux.conf', 'ls ~/.tmux.conf', 'cat docs/tmux.md', 'git log --grep tmux', 'brew info tmux', 'rg "tmux" .', 'grep -c "tmux" x',
    'echo tmux', 'grep "do not use tmux" docs', 'git commit -m "tmux: titles"',
    `osascript -e 'display notification "done"'`, 'git commit -m "Open sessions beside the list"',
  ]) expect(typesForPerson(fine), fine).toBe(false)
})
