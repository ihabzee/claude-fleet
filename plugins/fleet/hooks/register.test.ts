import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Card } from '../types'
import { cardKey, TOOL } from './register'

const CWD = '/Users/me/claude-fleet/sandbox/repo'
const START = { cwd: CWD, surface: 'terminal' as const, isInteractive: true }
const card = (args: Record<string, unknown>) => ({ tool: TOOL, tool_use_id: 'tu-card', ...args }) as never
const turnDone = (reason: 'answer' | 'error' | 'aborted', answer = 'Done.\nDetails follow.') =>
  ({ reason, answer, durationMs: 10, isAborted: reason === 'aborted', turnId: 't1' }) as never

type World = {
  store: Map<string, unknown>
  banners: string[][]
  context: () => readonly string[] | undefined
  setId: (id: string) => void
}

function world(on: On, opts: { kind?: string; ledger?: { stage: string }[] } = {}): World {
  const store = new Map<string, unknown>()
  const banners: string[][] = []
  let id = 'sid-1'
  let context: readonly string[] | undefined
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.attach', ($, e) => ({ clientId: e.clientId }))
  on('session.id', () => ({ value: id }))
  on('session.cwd', () => ({ value: CWD }))
  on('env.get', () => ({ value: opts.kind }))
  on('tool.register', () => ({ value: { tool: TOOL } }) as never)
  on('state.get', () => ({ value: { value: opts.ledger, version: 1 } }) as never)
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-channel' } }) as never)
  on('process.run', ($, e) => {
    const argv = e.argv as string[]
    if (argv[0] === 'osascript') {
      banners.push(argv.slice(-2))
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    const out: Record<string, string> = {
      '--show-toplevel': CWD,
      '--abbrev-ref': 'main',
      '--absolute-git-dir': `${CWD}/.git`,
      '--path-format=absolute': `${CWD}/.git`,
    }
    const flag = argv.find(a => a in out)
    return { value: { exitCode: flag ? 0 : 1, stdout: flag ? `${out[flag]}\n` : '', stderr: '' } } as never
  })
  on('store.get', ($, e) => ({ value: store.get(e.key) }) as never)
  on('store.set', ($, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('session.state', ($, e) => ({ status: e.status }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }) as never)
  on('prompt.submit', ($, e) => {
    context = e.context
    return { text: e.text } as never
  })
  mock.clock(on, { now: Date.parse('2026-12-07T21:00:00Z') })
  return { store, banners, context: () => context, setId: next => (id = next) }
}

const stored = (w: World, id = 'sid-1') => w.store.get(cardKey(id)) as Card

test('a session start writes a card with where, kind and open ledger items', async ($, on) => {
  const w = world(on, { kind: 'bg', ledger: [{ stage: 'pushed' }, { stage: 'verified-prod' }] })
  await $.session.start(START)
  const c = stored(w)
  expect(c.kind).toBe('background')
  expect(c.where).toEqual({ cwd: CWD, repoRoot: CWD, branch: 'main', worktree: null })
  expect(c.ledgerOpen).toBe(1)
  expect(c.source).toBe('fallback')
})

test('a permission wait marks needs-me with the tool name and raises one banner', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  await $.tool.call(card({ title: 'OOM restarts', topic: 'Investigate OOM restarts', state: 'Reading pod events' }))
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' } as never)
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' } as never)
  expect(stored(w).needsMe?.reason).toBe('permission')
  expect(w.banners).toEqual([['needs permission', 'fleet · OOM restarts']])
  await $.session.state({ status: 'busy' } as never)
  expect(stored(w).needsMe).toBe(null)
})

test('an interactive answer is not needs-me; a peer-started one is, with a banner', async ($, on) => {
  const w = world(on, { kind: undefined })
  await $.session.start(START)
  await $.turn.complete(turnDone('answer'))
  expect(stored(w).needsMe).toBe(null)
  expect(stored(w).state).toBe('Done.')
  expect(w.banners).toEqual([])
  await $.prompt.submit({ text: '<cross-session-message from="uds:x" from-name="brain">\nRun the tests', wait: false, origin: { kind: 'composer' } } as never)
  await $.turn.complete(turnDone('answer'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  expect(w.banners).toEqual([['is done', 'fleet · Run the tests']])
  await $.turn.complete(turnDone('error'))
  expect(w.banners.at(-1)).toEqual(['hit an error', 'fleet · Run the tests'])
})

test('an answer ending in a question is needs-me question with one banner, interactive too, and outlasts the idle', async ($, on) => {
  const w = world(on, { kind: undefined }) // interactive
  await $.session.start(START)
  await $.prompt.submit({ text: 'Fix the alerts cron', wait: false, origin: { kind: 'composer' } } as never)
  await $.session.state({ status: 'busy' } as never)
  await $.turn.complete(turnDone('answer', 'Found the bad schedule.\n\nShould I deploy the fix to staging?'))
  await $.session.state({ status: 'idle' } as never) // comes right after turn.complete
  expect(stored(w).needsMe?.reason).toBe('question')
  expect(w.banners).toEqual([['has a question', 'fleet · Fix the alerts cron']])
  expect(JSON.stringify(stored(w))).not.toContain('deploy the fix') // the question's text stays out of the card
  // Asked again before an answer: still one banner (the same reason doesn't ping twice).
  await $.turn.complete(turnDone('answer', 'Still waiting: should I deploy it?'))
  expect(w.banners.length).toBe(1)
  // The person answers: cleared.
  await $.prompt.submit({ text: 'yes', wait: false, origin: { kind: 'composer' } } as never)
  expect(stored(w).needsMe).toBe(null)
})

test("a peer's message doesn't wipe a question still waiting on the person; the person's answer does", async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  await $.prompt.submit({ text: 'Check the alerts cron', wait: false, origin: { kind: 'composer' } } as never)
  await $.session.state({ status: 'busy' } as never)
  await $.turn.complete(turnDone('answer', 'Found it.\n\nShould I deploy the fix?'))
  await $.session.state({ status: 'idle' } as never)
  const since = stored(w).needsMe?.since
  expect(stored(w).needsMe?.reason).toBe('question')
  // Another session messages this one before the person answers: a turn the peer started, ending plainly.
  await $.prompt.submit({ text: '<cross-session-message from="uds:x" from-name="test-b">\nstatus?', wait: false, origin: { kind: 'composer' } } as never)
  await $.session.state({ status: 'busy' } as never)
  expect(stored(w).needsMe?.reason).toBe('question')
  await $.turn.complete(turnDone('answer', 'Replied to test-b.'))
  await $.session.state({ status: 'idle' } as never)
  expect(stored(w).needsMe).toEqual({ reason: 'question', since })
  expect(w.banners.length).toBe(1) // still the one question
  // The person answers: cleared.
  await $.prompt.submit({ text: 'yes, deploy it', wait: false, origin: { kind: 'composer' } } as never)
  expect(stored(w).needsMe).toBe(null)
})

test('a subagent finishing does not touch the card', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  await $.turn.complete({ ...(turnDone('answer') as object), agentId: 'a1' } as never)
  expect(stored(w).needsMe).toBe(null)
})

test('the card tool refuses PHI without storing it, and stores a clean report', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  const refused = await $.tool.call(card({ title: 'Fix', topic: 'Patient 123-45-6789 record', state: 'ok' }))
  expect(String(refused.result)).toContain('topic looks like it holds ssn')
  expect(JSON.stringify(stored(w))).not.toContain('6789')
  const ok = await $.tool.call(card({ title: 'Jen request', topic: 'Survey queue for PID 279', state: 'Testing', who: 'Jen', pids: [279] }))
  expect(ok.result).toBe('Card updated: Jen request')
  expect(stored(w).source).toBe('self')
  expect(stored(w).pids).toEqual([279])
})

test('a prompt clears needs-me, feeds the fallback title, and carries the reminder until a self report', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.turn.complete(turnDone('answer'))
  await $.prompt.submit({ text: 'Check the OOM restarts on som-prod', wait: false, origin: { kind: 'composer' } } as never)
  expect(stored(w).needsMe).toBe(null)
  expect(stored(w).title).toBe('Check the OOM restarts on som-prod')
  expect(w.context()?.some(c => c.startsWith('[fleet]'))).toBe(true)
  await $.tool.call(card({ title: 'OOM', topic: 'OOM restarts', state: 'Started' }))
  await $.prompt.submit({ text: 'next step', wait: false, origin: { kind: 'composer' } } as never)
  expect(w.context()).toBe(undefined)
  expect(stored(w).title).toBe('OOM')
})

test('session end keeps the card marked ended; a /clear starts a fresh card under the new id', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.tool.call(card({ title: 'Old topic', topic: 'Old', state: 'Old' }))
  await $.session.end({ reason: 'clear', sessionId: 'sid-1' } as never)
  expect(stored(w).activity).toBe('ended')
  w.setId('sid-2')
  await $.prompt.submit({ text: 'A new topic', wait: false, origin: { kind: 'composer' } } as never)
  const fresh = stored(w, 'sid-2')
  expect(fresh.title).toBe('A new topic')
  expect(fresh.source).toBe('fallback')
  expect(fresh.where.cwd).toBe(CWD)
})

test('a /clear that keeps the session id still starts a fresh card', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await $.tool.call(card({ title: 'Old topic', topic: 'Old', state: 'Old' }))
  await $.session.end({ reason: 'clear', sessionId: 'sid-1' } as never)
  await $.prompt.submit({ text: 'Fresh work', wait: false, origin: { kind: 'composer' } } as never)
  const c = stored(w)
  expect(c.title).toBe('Fresh work')
  expect(c.source).toBe('fallback')
  expect(c.activity).not.toBe('ended')
  expect(c.endedAt).toBe(null)
  // Only the first card after the clear is fresh: the next prompt keeps it.
  await $.tool.call(card({ title: 'New', topic: 'New', state: 'New' }))
  await $.prompt.submit({ text: 'more', wait: false, origin: { kind: 'composer' } } as never)
  expect(stored(w).title).toBe('New')
})

test('a stop mid-turn: the end is written after the queued change, so the card stays ended', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  const turn = $.turn.complete(turnDone('answer'))
  const end = $.session.end({ reason: 'other', sessionId: 'sid-1' } as never)
  await Promise.all([turn, end])
  expect(stored(w).activity).toBe('ended')
})

// The order seen in the rig: a message queued into a running turn raises its prompt.submit before that turn ends.
const peerText = (body: string) => `<cross-session-message from="uds:/tmp/cc-socks/42.sock" from-name="test-b">\n${body}`
const ended = (turnId: string, answer = 'Done.\nDetails follow.') => ({ reason: 'answer', answer, durationMs: 10, isAborted: false, turnId }) as never

test("a peer's message queued into the person's turn doesn't make that turn the peer's; its own turn is", async ($, on) => {
  const w = world(on, { kind: undefined }) // interactive: the person watches their own turns
  on('turn.start', ($, e) => ({ turnId: e.turnId }) as never)
  await $.session.start(START)
  await $.prompt.submit({ text: 'Check the alerts cron', wait: false, origin: { kind: 'composer' } } as never)
  await $.turn.start({ text: 'Check the alerts cron', turnId: 't1' } as never)
  await $.session.state({ status: 'busy' } as never)
  // test-b's message arrives while t1 runs: its prompt.submit comes first, with t1's id.
  await $.prompt.submit({ text: peerText('status?'), wait: false, turnId: 't1', origin: { kind: 'peer' } } as never)
  await $.turn.complete(ended('t1'))
  expect(stored(w).needsMe).toBe(null) // the person's own turn, watched: nothing to flag
  expect(w.banners).toEqual([])
  // Then test-b's own turn: a peer started it, so its end needs the person, with a banner.
  await $.turn.start({ text: peerText('status?'), turnId: 't2' } as never)
  await $.turn.complete(ended('t2'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  expect(w.banners.length).toBe(1)
})

test("the person typing while a peer's turn runs doesn't make that turn the person's", async ($, on) => {
  const w = world(on, { kind: undefined })
  on('turn.start', ($, e) => ({ turnId: e.turnId }) as never)
  await $.session.start(START)
  await $.prompt.submit({ text: peerText('run the tests'), wait: false, origin: { kind: 'peer' } } as never)
  await $.turn.start({ text: peerText('run the tests'), turnId: 't1' } as never)
  // The person types over it (queued, with t1's id): t1 is still the peer's.
  await $.prompt.submit({ text: 'and then show me the diff', wait: false, turnId: 't1', origin: { kind: 'composer' } } as never)
  await $.turn.complete(ended('t1'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  expect(w.banners.length).toBe(1)
})

test("a background task's notice never names the session and doesn't answer its question", async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  const notice = '<task-notification>\nplan-progress: its classic.PermissionRequest hook was skipped.\n</task-notification>'
  await $.prompt.submit({ text: notice, wait: false, origin: { kind: 'task-notification' } } as never)
  expect(stored(w).title).toBe('') // seen: "<task-notification> plan-progress: its…" became a card's title
  expect(stored(w).topic).toBe('')
  // A question the session asked the person stays through a notice; the person's own prompt answers it.
  await $.prompt.submit({ text: 'Fix the cron', wait: false, origin: { kind: 'composer' } } as never)
  await $.turn.complete(turnDone('answer', 'Found it.\n\nShould I deploy the fix?'))
  expect(stored(w).needsMe?.reason).toBe('question')
  await $.prompt.submit({ text: notice, wait: false, origin: { kind: 'task-notification' } } as never)
  expect(stored(w).needsMe?.reason).toBe('question')
  expect(stored(w).title).toBe('Fix the cron')
  await $.prompt.submit({ text: 'yes, deploy it', wait: false, origin: { kind: 'composer' } } as never)
  expect(stored(w).needsMe).toBe(null)
})

test('an AskUserQuestion dialog puts what it asks on the card while it waits, checked; answering clears it', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  let during: unknown
  on('tool.call', { tool: 'AskUserQuestion' }, async () => {
    // The dialog is up: the session waits on it.
    await $.session.state({ status: 'waiting', waitingFor: 'dialog open' } as never)
    during = (w.store.get(cardKey('sid-1')) as Card).needsMe
    return { result: 'answered' } as never
  })
  await $.session.start(START)
  const ask = (question: string) =>
    $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'tu-ask', questions: [{ question, header: 'h', options: [{ label: 'Apply both' }, { label: 'Cancel' }] }] } as never)
  await ask('Apply rule 1500 to prod (preview) and dev?')
  expect(during).toMatchObject({ reason: 'question', tool: 'AskUserQuestion', ask: 'Apply rule 1500 to prod (preview) and dev? [Apply both / Cancel]' })
  await $.session.state({ status: 'busy' } as never)
  expect(stored(w).needsMe).toBe(null)
  // A question holding PHI: only the hidden label reaches the card.
  await ask('Update the record for MRN 12345678?')
  expect(during).toMatchObject({ reason: 'question', ask: '(hidden: looks sensitive)' })
  expect(JSON.stringify(w.store.get(cardKey('sid-1')))).not.toContain('12345678')
})

test('opening a finished session from any tab takes it out of Review; a question waits for its answer', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  await $.turn.complete(turnDone('answer'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  // `claude attach <id>` from another terminal tab joins the session's roster: the finish has been looked at.
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:tab-2' } as never)
  expect(stored(w).needsMe).toBe(null)
  // A reply that asks: opening it doesn't answer it.
  await $.turn.complete(turnDone('answer', 'Two ways to do it.\n\nShall I apply the first one?'))
  expect(stored(w).needsMe?.reason).toBe('question')
  await $.session.attach({ surface: 'terminal', clientId: 'terminal:tab-3' } as never)
  expect(stored(w).needsMe?.reason).toBe('question')
})

/** Lets a write the code started without awaiting it land. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

test("a background session's finish leaves Review once its reply is on screen in an attached tab; a window's doesn't", async ($, on) => {
  const w = world(on, { kind: 'bg' })
  await $.session.start(START)
  await $.turn.complete(turnDone('answer'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  const reply = (onScreen: unknown) =>
    ({ plugin: 'fleet', component: 'AssistantMessage', requestId: 'r1', surface: 'terminal', props: { text: 'Done.', isFirstOfReply: true, onScreen } }) as never
  // Drawn but scrolled out of view: not seen yet.
  const away = await $.ui.mount(reply(null))
  await away.unmount()
  await settle()
  expect(stored(w).needsMe?.reason).toBe('finished')
  // On screen in the attached tab: seen.
  const shown = await $.ui.mount(reply({ first: 0, last: 1 }))
  await shown.unmount()
  await settle()
  expect(stored(w).needsMe).toBe(null)
})

test('after a reload (the module has written nothing yet), a reply on screen still takes the finish out of Review', async ($, on) => {
  const w = world(on, { kind: 'bg' })
  // The card a finished session wrote before its plugin reloaded; no session.start since.
  w.store.set('card:sid-1', {
    v: 1, sessionId: 'sid-1', kind: 'background', title: 'x', source: 'fallback', topic: '', state: 'Done.',
    needsMe: { reason: 'finished', since: '2026-12-07T21:00:00Z' }, activity: 'idle',
    where: { cwd: CWD, repoRoot: CWD, branch: 'main', worktree: null }, who: null, ticket: null, pids: [], ledgerOpen: 0,
    startedAt: '2026-12-07T20:00:00Z', updatedAt: '2026-12-07T21:00:00Z', selfReportedAt: null, endedAt: null,
  })
  const shown = await $.ui.mount({ plugin: 'fleet', component: 'AssistantMessage', requestId: 'r1', surface: 'terminal', props: { text: 'Done.', isFirstOfReply: true, onScreen: { first: 0, last: 1 } } } as never)
  await shown.unmount()
  await settle()
  expect(stored(w).needsMe).toBe(null)
})
