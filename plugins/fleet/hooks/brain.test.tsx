import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Card } from '../types'
import { newCard } from './card'
import { launchedId, parseMarker, slug } from './brain'
import { SESSION_CONTROL } from './brain-hooks'
import { worktreeProblems } from './worktree'

const HOME = '/Users/me/claude-brain'
const NOW = Date.parse('2026-12-07T22:00:00Z')
const LONG = 'OOM restarts on som-prod pods and memory'
const AGENTS = [
  { id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'test-a', kind: 'background', state: 'blocked', cwd: '/Users/me/sandbox/plain', startedAt: NOW - 60_000 },
  { id: 'bbbb2222', sessionId: 'bbbb2222-x', name: LONG, kind: 'background', state: 'working', cwd: '/Users/me/php/redcap-deploy-gcp', startedAt: NOW },
  { sessionId: 'cccc3333-x', name: 'Jen request', kind: 'interactive', status: 'idle', pid: 4, cwd: '/Users/me/php/redcap', startedAt: NOW - 3_600_000 },
  { id: 'brain000', sessionId: 'brain-x', name: 'brain', kind: 'background', state: 'working', cwd: HOME, startedAt: NOW },
]
const POLICY = {
  mode: 'dispatcher',
  actions: { start: 'confirm', send: 'confirm', handoff: 'confirm', rename: 'confirm', stop: 'confirm', migrate: 'confirm' },
  alwaysConfirm: ['prod', 'stop'],
  prodPatterns: ['kubectl', '\\bprod\\b', 'som-prod'],
}

type World = { files: Map<string, string>; sent: unknown[]; asked: string[]; options: string[][]; argv: string[][]; store: Map<string, unknown> }

function world(on: On, opts: { answer?: string; policy?: unknown } = {}): World {
  const files = new Map<string, string>([
    [`${HOME}/.fleet-brain`, '{"pluginDirs": []}'],
    [`${HOME}/policy.json`, JSON.stringify(opts.policy ?? POLICY)],
  ])
  const store = new Map<string, unknown>()
  const card: Card = {
    ...newCard('aaaa1111-x', 'background', { cwd: '/Users/me/sandbox/plain', repoRoot: null, branch: 'main', worktree: null }, '2026-12-07T21:00:00Z'),
    title: 'test-a',
    needsMe: { reason: 'permission', since: '2026-12-07T21:48:00Z', tool: 'Bash' },
  }
  store.set('card:aaaa1111-x', card)
  const w: World = { files, sent: [], asked: [], options: [], argv: [], store }
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'brain-x' }))
  on('session.root', () => ({ value: HOME }))
  on('session.cwd', () => ({ value: HOME }))
  on('env.get', () => ({ value: 'bg' }))
  on('fs.exists', ($, e) => ({ value: files.has(e.path as string) }) as never)
  on('fs.stat', ($, e) => ({ value: { kind: 'file', size: (files.get(e.path as string) ?? '').length, mtimeMs: 0, isLink: false } }) as never)
  on('fs.rename', ($, e) => {
    const from = (e as { from: string }).from
    files.set((e as { to: string }).to, files.get(from) ?? '')
    files.delete(from)
    return { value: undefined } as never
  })
  on('fs.read', ($, e) => {
    const text = files.get(e.path as string)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('fs.write', ($, e) => {
    files.set(e.path as string, (e as { text?: string }).text ?? '')
    return { value: undefined } as never
  })
  on('process.run', ($, e) => {
    const argv = e.argv as string[]
    w.argv.push(argv)
    if (argv[0] === 'claude' && argv[1] === 'agents') return { value: { exitCode: 0, stdout: JSON.stringify(AGENTS), stderr: '' } } as never
    if (argv[0] === 'claude' && (argv[1] === 'stop' || argv[1] === 'rm')) return { value: { exitCode: 0, stdout: 'ok', stderr: '' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  on('store.get', ($, e) => ({ value: store.get(e.key) }) as never)
  on('store.set', ($, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('store.delete', ($, e) => {
    store.delete(e.key)
    return { value: undefined } as never
  })
  on('store.keys', () => ({ value: [...store.keys()] }) as never)
  on('tool.register', () => ({ value: { tool: 'x' } }) as never)
  on('command.register', () => ({ value: { command: 'fleet' } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.send', ($, e) => {
    w.sent.push(e)
    return { isDelivered: true } as never
  })
  on('tool.call', ($, e) => {
    if (e.tool !== 'AskUserQuestion') return { result: 'ran' } as never
    const q = (e as unknown as { questions: { question: string; options: { label: string }[] }[] }).questions[0]!
    w.asked.push(q.question)
    w.options.push(q.options.map(o => o.label))
    if (opts.answer === undefined) return { deny: 'dismissed' } as never
    return { result: { questions: [q], answers: { [q.question]: opts.answer } } } as never
  })
  mock.clock(on, { now: NOW })
  return w
}

const START = { cwd: HOME, surface: 'terminal' as const, isInteractive: true }
const fleetTool = (name: string, args: Record<string, unknown> = {}) => ({ tool: `mcp__fleet__${name}`, tool_use_id: `tu-${name}`, ...args }) as never
const auditLines = (w: World) => (w.files.get(`${HOME}/log/actions.jsonl`) ?? '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))

test('fleet_list gives the digest and table, leaving out the brain itself', async ($, on) => {
  world(on)
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_list'))
  const text = String(r.result)
  expect(text.startsWith('Fleet · 3 sessions · 1 needs you')).toBe(true)
  expect(text).toContain('test-a (permission: Bash, 12m) · plain')
  expect(text).not.toContain('brain000')
})

test('a confirmed send asks the exact question, delivers, and logs a hash, not the text', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_send', { target: 'test-a', text: 'run the unit tests' }))
  expect(String(r.result)).toContain('Queued for "test-a"')
  expect(w.asked).toEqual(['Send this to "test-a" (aaaa1111, plain, background): "run the unit tests"?'])
  expect(w.options).toEqual([['Cancel', 'Do it']])
  expect(w.sent.length).toBe(1)
  const [entry] = auditLines(w)
  expect(entry).toMatchObject({ action: 'send', target: 'test-a', verdict: 'confirm', outcome: 'approved', by: 'user' })
  expect(JSON.stringify(entry)).not.toContain('unit tests')
})

test('a declined or dismissed confirmation does nothing and is logged as declined', async ($, on) => {
  const w = world(on) // ui.ask rejects: dismissed
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_send', { target: 'test-a', text: 'hi' }))
  expect(r.result).toBe('The person declined. Nothing was done.')
  expect(w.sent.length).toBe(0)
  expect(auditLines(w)[0]).toMatchObject({ outcome: 'declined' })
})

test('a prod payload is labelled PROD in the question', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  await $.tool.call(fleetTool('fleet_send', { target: 'test-a', text: 'kubectl rollout restart deploy/redcap' }))
  expect(w.asked[0]?.startsWith('PROD · Send this to')).toBe(true)
  expect(auditLines(w)[0]).toMatchObject({ isProd: true })
})

test('ambiguous or unknown targets are refused before any question', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_send', { target: 'test', text: 'hi' }))
  expect(String(r.result)).toContain('Did you mean')
  expect(w.asked).toEqual([])
})

test('stop refuses interactive sessions, and asks then stops and removes a background one', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  const refused = await $.tool.call(fleetTool('fleet_stop', { target: 'Jen request' }))
  expect(String(refused.result)).toContain("can't stop it")
  const r = await $.tool.call(fleetTool('fleet_stop', { target: 'test-a' }))
  expect(String(r.result)).toContain('Stopped and removed "test-a"')
  expect(w.argv.filter(a => a[0] === 'claude' && (a[1] === 'stop' || a[1] === 'rm')).map(a => a.slice(1))).toEqual([
    ['stop', 'aaaa1111'],
    ['rm', 'aaaa1111'],
  ])
  expect(w.store.has('card:aaaa1111-x')).toBe(false)
})

test('stop is confirmed even in orchestrator mode with stop set to auto', async ($, on) => {
  const w = world(on, { answer: 'Cancel', policy: { ...POLICY, mode: 'orchestrator', actions: { stop: 'auto' } } })
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_stop', { target: 'test-a' }))
  expect(r.result).toBe('The person declined. Nothing was done.')
  expect(w.asked.length).toBe(1)
})

test('in the brain the model cannot SendMessage or run claude --bg/stop on the shell', async ($, on) => {
  world(on)
  await $.session.start(START)
  const sendMsg = await $.tool.call({ tool: 'SendMessage', to: 'test-a', message: 'hi' } as never)
  expect(String(sendMsg.text ?? sendMsg.deny ?? '')).toContain('fleet_send')
  const bash = await $.tool.call({ tool: 'Bash', command: 'cd x && claude stop aaaa1111' } as never)
  expect(String(bash.text ?? bash.deny ?? '')).toContain('fleet_start / fleet_stop')
  const fine = await $.tool.call({ tool: 'Bash', command: 'claude agents --json' } as never)
  expect(fine.result).toBe('ran')
})

test('a hand-off brief with PHI is refused; a clean one is sent and saved', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  const bad = await $.tool.call(fleetTool('fleet_handoff', { action: 'deliver', brief: 'Goal: call 650-555-0134', target: 'test-a' }))
  expect(String(bad.result)).toContain('phone')
  const ok = await $.tool.call(fleetTool('fleet_handoff', { action: 'deliver', brief: 'Goal: finish OOM fix\nNext step: roll out', target: 'test-a' }))
  expect(String(ok.result)).toContain('Brief sent to "test-a" and saved to')
  expect([...w.files.keys()].some(k => k.startsWith(`${HOME}/handoffs/`) && k.endsWith('-test-a.md'))).toBe(true)
})

test('a hand-off into a new folder is decided and logged as handoff, not start', async ($, on) => {
  const w = world(on, { answer: 'Do it', policy: { ...POLICY, mode: 'orchestrator', actions: { start: 'auto', handoff: 'deny' } } })
  w.files.set('/Users/me/sandbox/new', '') // the folder exists
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_handoff', { action: 'deliver', brief: 'Goal: x', folder: '/Users/me/sandbox/new', title: 'test-new' }))
  expect(String(r.result)).toContain('Refused by policy: policy denies handoff')
  expect(auditLines(w)[0]).toMatchObject({ action: 'handoff', outcome: 'denied' })
})

test('the audit log moves a large file aside instead of losing it', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  w.files.set(`${HOME}/log/actions.jsonl`, 'x'.repeat(1024 * 1024 + 1))
  await $.session.start(START)
  await $.tool.call(fleetTool('fleet_send', { target: 'test-a', text: 'hi' }))
  const aside = [...w.files.keys()].filter(k => /\/log\/actions-.+\.jsonl$/.test(k))
  expect(aside.length).toBe(1)
  expect(w.files.get(aside[0]!)?.length).toBe(1024 * 1024 + 1)
  expect(auditLines(w).length).toBe(1)
})

test('migrate run refuses while the window is still open', async ($, on) => {
  const w = world(on, { answer: 'Do it' })
  await $.session.start(START)
  const listed = await $.tool.call(fleetTool('fleet_migrate', { action: 'list' }))
  expect(String(listed.result)).toContain('Jen request — cccc3333-x')
  const r = await $.tool.call(fleetTool('fleet_migrate', { action: 'run', sessionId: 'cccc3333-x', name: 'Jen request' }))
  expect(String(r.result)).toContain('still open in its window')
  expect(w.asked).toEqual([])
})

test('the pane fits 110, 144 and 200 columns without cutting names', async ($, on) => {
  world(on)
  await $.session.start(START)
  for (const columns of [110, 144, 200]) {
    const ui = await $.ui.mount({
      plugin: 'fleet',
      component: 'Pane',
      requestId: 'fleet',
      surface: 'terminal',
      props: { title: 'Fleet', isFocused: true, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
    } as never)
    const texts = await ui.findAll({ type: 'Text' })
    for (const t of texts) {
      for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(columns)
    }
    expect(texts.some(t => t.text.includes(LONG))).toBe(true)
    expect(texts.some(t => t.text.startsWith('Fleet · 3 · 1 needs you'))).toBe(true)
    await ui.unmount()
  }
})

test('helpers: launch output, marker, slugs, the shell pattern, worktree problems', () => {
  expect(launchedId('Starting background service…\nbackgrounded · e2181fcb · test-a\n')).toBe('e2181fcb')
  expect(launchedId('Workspace not trusted.')).toBe(null)
  expect(parseMarker('{"pluginDirs": ["/a"]}')).toEqual(['/a'])
  expect(parseMarker('plain text marker')).toEqual([])
  expect(slug('Jen request: survey queue!')).toBe('jen-request-survey-queue')
  expect(SESSION_CONTROL.test('claude --bg -n x "hi"')).toBe(true)
  expect(SESSION_CONTROL.test('ls && claude rm 1234')).toBe(true)
  expect(SESSION_CONTROL.test('claude agents --json')).toBe(false)
  expect(SESSION_CONTROL.test('echo claude-fleet stop')).toBe(false)
  expect(SESSION_CONTROL.test('~/.local/bin/claude stop ab12')).toBe(true)
  expect(worktreeProblems(' M a.ts\n?? b.ts\n', 'abc123 wip\n')).toEqual([
    '2 uncommitted change(s): a.ts, b.ts',
    '1 commit(s) on no other branch and no remote: abc123 wip',
  ])
  expect(worktreeProblems('', '')).toEqual([])
})
