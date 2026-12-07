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

test('a finished turn banners in the background only, and sets the fallback state line', async ($, on) => {
  const w = world(on, { kind: undefined })
  await $.session.start(START)
  await $.turn.complete(turnDone('answer'))
  expect(stored(w).needsMe?.reason).toBe('finished')
  expect(stored(w).state).toBe('Done.')
  expect(w.banners).toEqual([])
  await $.turn.complete(turnDone('error'))
  expect(w.banners).toEqual([['hit an error', 'fleet · repo']])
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
