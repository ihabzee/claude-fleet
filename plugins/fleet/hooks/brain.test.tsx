import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Card } from '../types'
import { newCard } from './card'
import { launchedId, newSessionPrompt, parseMarker, slug } from './brain'
import { SESSION_CONTROL } from './brain-hooks'
import { ownWorktree, worktreeProblems } from './worktree'

const HOME = '/Users/me/claude-brain'
const USER_HOME = '/Users/me'
const NOW = Date.parse('2026-12-07T22:00:00Z')
const LONG = 'OOM restarts on som-prod pods and memory'
// As `claude agents --json --all` gives them: a live background session has its process (`pid`) and a `status`.
const AGENTS = [
  { id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'test-a', kind: 'background', state: 'blocked', status: 'idle', pid: 11, cwd: '/Users/me/sandbox/plain', startedAt: NOW - 60_000 },
  { id: 'bbbb2222', sessionId: 'bbbb2222-x', name: LONG, kind: 'background', state: 'working', status: 'busy', pid: 12, cwd: '/Users/me/php/redcap-deploy-gcp', startedAt: NOW },
  { sessionId: 'cccc3333-x', name: 'Jen request', kind: 'interactive', status: 'idle', pid: 4, cwd: '/Users/me/php/redcap', startedAt: NOW - 3_600_000 },
  { id: 'brain000', sessionId: 'brain-x', name: 'brain', kind: 'background', state: 'working', status: 'busy', pid: 13, cwd: HOME, startedAt: NOW },
]
/** A background session that idled out: its process is gone (no `pid`, no `status`), its last `state` kept. */
const GONE = { id: 'ee211aa1', sessionId: 'ee211aa1-x', name: 'Cloud Armor prod preview', kind: 'background', state: 'done', cwd: '/Users/me/php/redcap-deploy-gcp', startedAt: NOW - 7_200_000 }
const POLICY = {
  mode: 'dispatcher',
  actions: { start: 'confirm', send: 'confirm', handoff: 'confirm', rename: 'confirm', stop: 'confirm', migrate: 'confirm' },
  alwaysConfirm: ['prod', 'stop'],
  prodPatterns: ['kubectl', '\\bprod\\b', 'som-prod'],
}

type World = {
  files: Map<string, string>; sent: unknown[]; asked: string[]; options: string[][]; argv: string[][]; store: Map<string, unknown>
  agents: unknown[]; filled: string[]; toasts: string[]; attachExit: number; opened: Record<string, unknown>[]
  clock: ReturnType<typeof mock.clock>
  /** Runs while a question is open, before it is answered: what changes while the person reads it. */
  onAsk?: () => void
  /** Lines the brain wrote to its transcript with $.ui.log (not sent to the model). */
  logs: string[]
}

type WorldOpts = { answer?: string; policy?: unknown; agents?: unknown[]; attachExit?: number; brainKind?: string; marker?: string; dirs?: string[] }
function world(on: On, opts: WorldOpts = {}): World {
  const files = new Map<string, string>([
    [`${HOME}/.fleet-brain`, opts.marker ?? '{"pluginDirs": []}'],
    [`${HOME}/policy.json`, JSON.stringify(opts.policy ?? POLICY)],
    ...(opts.dirs ?? []).map(d => [d, ''] as [string, string]),
  ])
  const store = new Map<string, unknown>()
  const card: Card = {
    ...newCard('aaaa1111-x', 'background', { cwd: '/Users/me/sandbox/plain', repoRoot: null, branch: 'main', worktree: null }, '2026-12-07T21:00:00Z'),
    title: 'test-a',
    needsMe: { reason: 'permission', since: '2026-12-07T21:48:00Z', tool: 'Bash' },
  }
  store.set('card:aaaa1111-x', card)
  const w: World = { files, sent: [], asked: [], options: [], argv: [], store, agents: opts.agents ?? AGENTS, filled: [], toasts: [], attachExit: opts.attachExit ?? 1, opened: [], clock: undefined as never, logs: [] }
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'brain-x' }))
  on('session.root', () => ({ value: HOME }))
  on('session.cwd', () => ({ value: HOME }))
  on('env.get', ($, e) => {
    const name = (e as { name?: string }).name
    if (name === 'HOME') return { value: USER_HOME } as never
    return { value: name === 'CLAUDE_CODE_SESSION_KIND' ? (opts.brainKind ?? 'bg') : 'bg' } as never
  })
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
    if (argv[0] === 'claude' && argv[1] === 'agents') return { value: { exitCode: 0, stdout: JSON.stringify(w.agents), stderr: '' } } as never
    if (argv[0] === 'claude' && argv[1] === '--bg') return { value: { exitCode: 0, stdout: 'backgrounded · 5eed0001 · x', stderr: '' } } as never
    if (argv[0] === 'claude' && (argv[1] === 'stop' || argv[1] === 'rm')) return { value: { exitCode: 0, stdout: 'ok', stderr: '' } } as never
    // `claude attach` returns when the person comes back; exit 0 means it really attached.
    // -1: no terminal to hand over (a background brain), as the host rejects `terminal: true` there.
    if (argv[0] === 'claude' && argv[1] === 'attach' && w.attachExit === -1) throw new Error('no terminal to hand over')
    if (argv[0] === 'claude' && argv[1] === 'attach') return { value: { exitCode: w.attachExit, stdout: '', stderr: '' } } as never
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
  on('ui.open', ($, e) => {
    w.opened.push(e as unknown as Record<string, unknown>)
    return { value: { isPlaced: true } } as never
  })
  on('ui.toast', ($, e) => {
    w.toasts.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined } as never
  })
  on('ui.copy', () => ({ value: { isCopied: true } }) as never)
  on('ui.log', ($, e) => {
    w.logs.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined } as never
  })
  on('prompt.fill', ($, e) => {
    w.filled.push((e as { text: string }).text)
    return { isFilled: true } as never
  })
  on('session.send', ($, e) => {
    w.sent.push(e)
    return { isDelivered: true } as never
  })
  on('tool.call', ($, e) => {
    if (e.tool !== 'AskUserQuestion') return { result: 'ran' } as never
    const q = (e as unknown as { questions: { question: string; options: { label: string }[] }[] }).questions[0]!
    w.asked.push(q.question)
    w.options.push(q.options.map(o => o.label))
    w.onAsk?.()
    if (opts.answer === undefined) return { deny: 'dismissed' } as never
    return { result: { questions: [q], answers: { [q.question]: opts.answer } } } as never
  })
  w.clock = mock.clock(on, { now: NOW })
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

// --- the pane: layout and click targets (DECISIONS "pane rows") -----------------------------

const MORE = [
  ['dddd4444', 'REDCap upgrade 15.2', 'working', 'redcap'],
  ['eeee5555', 'EM security review', 'working', 'em-autonotify'],
  ['ffff6666', 'Data dictionary diff', 'working', 'dd-tools'],
  ['abab7777', 'Survey invite bounce', 'blocked', 'redcap-mailer'],
  ['acac8888', 'SSO renewal', 'idle', 'redcapcloud'],
  ['adad9999', 'MLM Lexie questions', 'idle', 'mlm'],
  ['aeae0000', 'Alerts cron audit', 'idle', 'redcap-deploy-gcp'],
  ['afaf1111', 'Helm chart bump', 'idle', 'redcap-helm'],
  ['baba2222', 'Old export cleanup', 'idle', 'exports'],
  ['bcbc3333', 'redcap-deploy-gcp-8e', 'idle', 'redcap-deploy-gcp'],
  ['bdbd4444', 'PICD SOW', 'idle', 'picd'],
].map(([id, name, state, folder], i) => ({ id, sessionId: `${id}-x`, name, kind: 'background', state, status: state === 'working' ? 'busy' : 'idle', pid: 100 + i, cwd: `/Users/me/php/${folder}`, startedAt: NOW - i * 60_000 }))
const FLEET14 = [...AGENTS, ...MORE] // 14 sessions and the brain

// Tall by default, so the whole list is drawn; a short one tests the list window.
const paneAt = (columns: number, bodyRows = 120) =>
  ({
    plugin: 'fleet',
    component: 'Pane',
    requestId: 'fleet',
    surface: 'terminal',
    props: { title: 'Fleet', isFocused: true, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} },
  }) as never

type Found = { key: string | undefined }
const ACTION_KEY = /^(dismiss|read|open|msg|hand|ren|remove)-(?!stopped$)(.+)$/
/** The action bar's buttons, as [action, session id]. */
const actions = (buttons: Found[]): string[][] =>
  buttons.flatMap(b => {
    const m = ACTION_KEY.exec(b.key ?? '')
    return m === null ? [] : [[m[1] ?? '', m[2] ?? '']]
  })
/** Every string under an element's children, in order. */
const allText = (children: unknown): string => {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(allText).join('')
  if (children !== null && typeof children === 'object') {
    const el = children as { children?: unknown; props?: { children?: unknown } }
    return allText(el.children ?? el.props?.children ?? '')
  }
  return ''
}
const refreshPane = async (ui: { press: (t: { key: string }) => Promise<unknown> }) => {
  await ui.press({ key: 'group' }) // to project, refreshed
  await ui.press({ key: 'group' }) // back to status, refreshed
}

test('with 14 sessions the pane fits 24 to 200 columns: no line too wide, names whole, one row button each', async ($, on) => {
  world(on, { agents: FLEET14 })
  await $.session.start(START)
  for (const columns of [24, 30, 42, 62, 82, 110, 144, 200]) {
    const ui = await $.ui.mount(paneAt(columns))
    const texts = await ui.findAll({ type: 'Text' })
    for (const t of texts) for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(columns)
    for (const b of await ui.findAll({ type: 'Box' })) {
      if (typeof b.props['width'] === 'number') expect(b.props['width'] as number).toBeLessThanOrEqual(columns - 2)
    }
    if (columns >= 30) expect(texts.some(t => t.text.startsWith('Fleet · 14 · 2 need you'))).toBe(true)
    if (columns >= 82) expect(texts.some(t => t.text.includes(LONG))).toBe(true)
    const rowButtons = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('row-'))
    expect(rowButtons.length).toBe(14)
    expect(new Set(rowButtons.map(b => b.key)).size).toBe(14)
    // Only the selected row is marked, and the bar's title carries the same mark.
    const marked = rowButtons.map(b => allText(b.children).trimStart().startsWith('▶ '))
    expect(marked.filter(Boolean).length).toBe(1)
    expect(rowButtons.map(b => b.key).indexOf('row-aaaa1111-x')).toBe(marked.indexOf(true))
    await ui.unmount()
  }
})

test('the list only selects: the bar alone holds actions, all for the selected session, one Remove, last', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  // Nothing picked yet: the top of "Needs you" is selected.
  expect(actions(await ui.findAll({ type: 'Button' }))).toEqual([
    ['open', 'aaaa1111-x'], ['msg', 'aaaa1111-x'], ['hand', 'aaaa1111-x'], ['ren', 'aaaa1111-x'], ['remove', 'aaaa1111-x'],
  ])
  // Picking a row moves the whole bar to it and does nothing else.
  await ui.press({ key: 'row-bbbb2222-x' })
  expect(w.filled).toEqual([])
  const acts = actions(await ui.findAll({ type: 'Button' }))
  expect(acts.map(a => a[1])).toEqual(Array(5).fill('bbbb2222-x'))
  expect(acts.map(a => a[0])).toEqual(['open', 'msg', 'hand', 'ren', 'remove'])
  // A running session: the bar says it stops it too, in red.
  expect((await ui.find({ key: 'remove-bbbb2222-x' }))?.props['label']).toBe('Stop & remove')
  expect((await ui.find({ type: 'Text', text: 'Stop & remove' }))?.props).toMatchObject({ color: 'error' })
  await ui.press({ key: 'msg-bbbb2222-x' })
  expect(w.filled).toEqual([`Tell "${LONG}": `]) // Message needs the text: it still fills the prompt
  // Remove acts at once: the policy's own question opens (no prompt to send); dismissed here, so nothing is removed.
  await ui.press({ key: 'remove-bbbb2222-x' })
  await w.clock.settle()
  expect(w.filled).toEqual([`Tell "${LONG}": `])
  expect(w.asked).toEqual([`PROD · Stop and remove "${LONG}" (bbbb2222, redcap-deploy-gcp, background)? Its conversation stays on disk.`])
  expect(w.options).toEqual([['Cancel', 'Do it']])
  expect(w.argv.some(a => a[0] === 'claude' && (a[1] === 'stop' || a[1] === 'rm'))).toBe(false)
  expect(auditLines(w).map(l => [l.target, l.outcome])).toEqual([[LONG, 'declined']])
  expect(await ui.find({ key: 'action' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Cancelled: nothing removed.' })).toBeDefined()
  expect(w.logs).toEqual(['Cancelled: nothing removed.']) // the host adds "fleet:" itself
  // Nothing in this fleet is stopped or finished: no "Remove stopped".
  expect(await ui.find({ key: 'remove-stopped' })).toBeUndefined()
  await ui.unmount()
})

test('a re-sort keeps the bar on its session; a closed session leaves no actions, never its neighbour', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  await ui.press({ key: 'row-eeee5555-x' })
  // EM security review starts waiting on a permission: it moves up into "Needs you".
  w.agents = FLEET14.map(a => (a.sessionId === 'eeee5555-x' ? { ...a, state: 'blocked' } : a))
  await refreshPane(ui)
  expect(await ui.find({ type: 'Text', text: /^Needs you · 3/ })).toBeDefined()
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'eeee5555-x')).toBe(true)
  // It closes: the bar empties and says how to pick one.
  w.agents = FLEET14.filter(a => a.sessionId !== 'eeee5555-x')
  await refreshPane(ui)
  expect(actions(await ui.findAll({ type: 'Button' }))).toEqual([])
  expect(await ui.find({ type: 'Text', text: /No session picked/ })).toBeDefined()
  // Still none after more refreshes, until the person picks.
  await refreshPane(ui)
  expect(actions(await ui.findAll({ type: 'Button' }))).toEqual([])
  await ui.press({ key: 'row-ffff6666-x' })
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'ffff6666-x')).toBe(true)
  await ui.unmount()
})

test("the brain's own question shows at the top of its pane; a finish doesn't; the bar says how to open", async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  const own = (needsMe: Card['needsMe']): Card => ({
    ...newCard('brain-x', 'background', { cwd: HOME, repoRoot: null, branch: null, worktree: null }, '2026-12-07T21:00:00Z'),
    needsMe,
  })
  w.store.set('card:brain-x', own({ reason: 'question', since: '2026-12-07T21:57:00Z' }))
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  expect((await ui.find({ key: 'self' }))?.text).toBe('This brain needs you (question, 3m): answer below.')
  // The bar says how to get to the selected session: from a background brain, Open copies the command.
  expect(await ui.find({ type: 'Text', text: 'Open: copies claude attach aaaa1111 to paste in a new terminal tab' })).toBeDefined()
  await ui.press({ key: 'row-cccc3333-x' })
  expect(await ui.find({ type: 'Text', text: 'A Terminal window: switch to it to answer.' })).toBeDefined()
  // The brain finished (every brain answer does): no line.
  w.store.set('card:brain-x', own({ reason: 'finished', since: '2026-12-07T21:59:00Z' }))
  await refreshPane(ui)
  expect(await ui.find({ key: 'self' })).toBeUndefined()
  await ui.unmount()
})

const REVIEW_RESULT = 'Log audit done: no legit traffic blocked in 24h; 3 bot IPs denied; frontend flipped at 11:40 and the 403 rate is flat'
const finishedCard = () => ({
  ...newCard('dddd4444-x', 'background', { cwd: '/Users/me/php/redcap', repoRoot: null, branch: null, worktree: null }, '2026-12-07T21:00:00Z'),
  title: 'REDCap upgrade 15.2',
  state: REVIEW_RESULT,
  needsMe: { reason: 'finished' as const, since: '2026-12-07T21:15:00Z' },
})
const attaches = (w: World) => w.argv.filter(a => a[0] === 'claude' && a[1] === 'attach').map(a => a[2])

test('a finished session is under Review with its whole result; Read is its one primary way in, Open is not there', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  expect(await ui.find({ type: 'Text', text: 'Fleet · 14 · 2 need you · 1 to review' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Review · 1 · done: Read to open the result' })).toBeDefined()
  await ui.press({ key: 'row-dddd4444-x' })
  const lines = (((await ui.find({ key: 'result' }))?.children ?? []) as unknown[]).map(allText)
  expect(lines.join(' ')).toBe(`Result: ${REVIEW_RESULT}`)
  for (const l of lines) expect(l.length).toBeLessThanOrEqual(80 - 4)
  // Read in Open's place, primary; Open not shown; one row with Remove apart; Dismiss quiet on the title line.
  expect(actions(await ui.findAll({ type: 'Button' })).map(a => a[0])).toEqual(['dismiss', 'read', 'msg', 'hand', 'ren', 'remove'])
  expect((await ui.find({ key: 'read-dddd4444-x' }))?.props['variant']).toBe('primary')
  expect(await ui.find({ key: 'open-dddd4444-x' })).toBeUndefined()
  expect((await ui.find({ key: 'dismiss-dddd4444-x' }))?.props).toMatchObject({ plain: true, dimColor: true })
  expect(await ui.find({ key: 'bar-stop' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Read: copies claude attach dddd4444 to paste in a new terminal tab' })).toBeDefined()
  // Other rows keep Open, primary.
  await ui.press({ key: 'row-aaaa1111-x' })
  expect((await ui.find({ key: 'open-aaaa1111-x' }))?.props['variant']).toBe('primary')
  expect(await ui.find({ key: 'read-aaaa1111-x' })).toBeUndefined()
  expect(await ui.find({ key: 'dismiss-aaaa1111-x' })).toBeUndefined()
  await ui.unmount()
})

test('Read opens the session here and marks it seen once back; a failed attach leaves it in Review and says so', async ($, on) => {
  const w = world(on, { agents: FLEET14, attachExit: 1 })
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-dddd4444-x' })
  // The attach fails: not seen, still in Review, the toast says why and that it stays.
  await ui.press({ key: 'read-dddd4444-x' })
  await w.clock.settle()
  expect(attaches(w)).toEqual(['dddd4444'])
  expect(w.store.get('seen')).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Review · 1/ })).toBeDefined()
  expect(w.toasts).toEqual([]) // said once, in the bar
  expect(allText((await ui.find({ key: 'bar' }))?.children ?? '')).toContain('Copied: claude attach dddd4444.')
  // It attaches (and returns when the person comes back): now seen, out of Review, still selected.
  w.attachExit = 0
  await ui.press({ key: 'read-dddd4444-x' })
  await w.clock.settle()
  expect(attaches(w)).toEqual(['dddd4444', 'dddd4444'])
  expect(w.store.get('seen')).toEqual({ 'dddd4444-x': '2026-12-07T21:15:00Z' })
  expect(await ui.find({ type: 'Text', text: /^Review/ })).toBeUndefined()
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'dddd4444-x')).toBe(true)
  expect(await ui.find({ key: 'open-dddd4444-x' })).toBeDefined() // idle now: Open again
  expect(w.argv.some(a => a[1] === 'stop' || a[1] === 'rm')).toBe(false)
  expect(w.filled).toEqual([])
  await ui.unmount()
})

test('Dismiss clears a finished one without opening it; the frame stays neutral in every state', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-dddd4444-x' })
  const frame = async () => (await ui.find({ key: 'bar' }))?.props['borderColor']
  expect(await frame()).toBe('suggestion')
  await ui.press({ key: 'dismiss-dddd4444-x' })
  expect(attaches(w)).toEqual([])
  expect(w.store.get('seen')).toEqual({ 'dddd4444-x': '2026-12-07T21:15:00Z' })
  expect(await ui.find({ type: 'Text', text: /^Review/ })).toBeUndefined()
  expect(await frame()).toBe('suggestion')
  for (const key of ['row-aaaa1111-x', 'row-bbbb2222-x', 'row-cccc3333-x']) {
    await ui.press({ key }) // permission, working, a window
    expect(await frame()).toBe('suggestion')
  }
  await ui.unmount()
})

test('a Terminal window gets no Stop button, a note in its place; project grouping keeps the selection', async ($, on) => {
  world(on, { agents: FLEET14 })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(82))
  await ui.press({ key: 'row-cccc3333-x' }) // Jen request, interactive
  expect(actions(await ui.findAll({ type: 'Button' })).map(a => a[0])).toEqual(['open', 'msg', 'hand', 'ren'])
  expect(await ui.find({ type: 'Text', text: 'close its window to stop' })).toBeDefined()
  await ui.press({ key: 'group' })
  expect(await ui.find({ key: 'group' })).toMatchObject({ props: { label: 'Group: project' } })
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'cccc3333-x')).toBe(true)
  await ui.unmount()
})

test('a background session whose process is gone shows stopped everywhere; a send says how to resume it', async ($, on) => {
  const w = world(on, { agents: [...AGENTS, GONE], answer: 'Do it' })
  // Its card still says idle: an idle-out writes no session end.
  w.store.set('card:ee211aa1-x', {
    ...newCard('ee211aa1-x', 'background', { cwd: GONE.cwd, repoRoot: null, branch: 'main', worktree: null }, '2026-12-07T20:00:00Z'),
    title: 'Cloud Armor prod preview',
    source: 'self',
    activity: 'idle',
  })
  await $.session.start(START)
  const listed = String((await $.tool.call(fleetTool('fleet_list'))).result)
  expect(listed).toContain('Idle: 2 (1 stopped)') // the digest counts idle sessions: the table names each
  expect(listed).toContain('Cloud Armor prod preview | ee211aa1 | background | /Users/me/php/redcap-deploy-gcp | stopped')
  // The send is refused up front with how to resume it: no question, nothing sent.
  const r = String((await $.tool.call(fleetTool('fleet_send', { target: 'ee211aa1', text: 'rerun the preview' }))).result)
  expect(r).toBe(
    '"Cloud Armor prod preview" is stopped (idle background sessions stop after about an hour; its process is gone). Resume it with: claude attach ee211aa1, then send again.',
  )
  expect(w.asked).toEqual([])
  expect(w.sent).toEqual([])
  // A hand-off request is refused the same way: the brief would have nobody to write it.
  const h = String((await $.tool.call(fleetTool('fleet_handoff', { action: 'request', source: 'ee211aa1' }))).result)
  expect(h).toContain('"Cloud Armor prod preview" is stopped')
  expect(h).toContain('Resume it with: claude attach ee211aa1, then ask it for a brief again.')
  expect(w.asked).toEqual([])
  expect(w.sent).toEqual([])
  // The pane: status stopped in its own look, and the bar says Open resumes it and why Message and Hand off wait.
  const ui = await $.ui.mount(paneAt(110))
  await ui.press({ key: 'row-ee211aa1-x' })
  expect((await ui.find({ type: 'Text', text: /^stopped$/ }))?.props).toMatchObject({ color: 'merged', italic: true })
  expect(await ui.find({ type: 'Text', text: /^Stopped: Open copies claude attach ee211aa1 to resume it in a new terminal tab/ })).toBeDefined()
  // Message and Hand off are disabled: plain dim text, no Button to press. Open (primary), Rename and Remove stay.
  const keys = actions(await ui.findAll({ type: 'Button' })).filter(a => a[1] === 'ee211aa1-x').map(a => a[0])
  expect(keys).toEqual(['open', 'ren', 'remove'])
  // Stopped: nothing to stop, so plain Remove. A click asks at once (no "Stop" in the question), and on yes removes it.
  expect((await ui.find({ key: 'remove-ee211aa1-x' }))?.props['label']).toBe('Remove')
  await ui.press({ key: 'remove-ee211aa1-x' })
  await w.clock.settle()
  expect(w.filled).toEqual([])
  expect(w.asked.at(-1)).toBe('PROD · Remove "Cloud Armor prod preview" (ee211aa1, redcap-deploy-gcp, background) (already stopped)? Its conversation stays on disk.')
  expect(w.argv.filter(a => a[0] === 'claude' && a[1] === 'rm').map(a => a[2])).toEqual(['ee211aa1'])
  expect(auditLines(w).at(-1)).toMatchObject({ action: 'stop', target: 'Cloud Armor prod preview', verdict: 'confirm', outcome: 'approved', by: 'user' })
  expect((await ui.find({ type: 'Text', text: 'Removed "Cloud Armor prod preview" (ee211aa1).' }))?.props).toMatchObject({ color: 'success' })
  w.asked.length = 0
  expect((await ui.find({ key: 'open-ee211aa1-x' }))?.props['variant']).toBe('primary')
  expect((await ui.find({ type: 'Text', text: '[ Message ]' }))?.props).toMatchObject({ dimColor: true })
  expect((await ui.find({ type: 'Text', text: '[ Hand off ]' }))?.props).toMatchObject({ dimColor: true })
  expect(w.filled).toEqual([])
  // A live one is not stopped: Message and Hand off are buttons again.
  await ui.press({ key: 'row-aaaa1111-x' })
  expect(await ui.find({ type: 'Text', text: /^Stopped:/ })).toBeUndefined()
  expect(await ui.find({ key: 'msg-aaaa1111-x' })).toBeDefined()
  expect(await ui.find({ key: 'hand-aaaa1111-x' })).toBeDefined()
  await ui.unmount()
})

const focusAt = (columns: number) =>
  ({
    plugin: 'fleet',
    component: 'Pane',
    requestId: 'fleet',
    surface: 'terminal',
    props: { title: 'Fleet', isFocused: true, bodyColumns: columns, placement: 'full', scroll: { offset: 0, bodyRows: 50 }, view: {} },
  }) as never

test('Focus opens the pane in the full window; there the left previews the picked session from its card only', async ($, on) => {
  const w = world(on, { agents: [...FLEET14, GONE] })
  w.store.set('card:dddd4444-x', finishedCard())
  w.store.set('card:ee211aa1-x', {
    ...newCard('ee211aa1-x', 'background', { cwd: GONE.cwd, repoRoot: null, branch: 'main', worktree: null }, '2026-12-07T20:00:00Z'),
    title: 'Cloud Armor prod preview', source: 'self', activity: 'idle', state: 'Preview policy staged; waiting for the go-ahead',
  })
  await $.session.start(START)
  // The docked pane has a Focus button; pressing it asks for the full window, focused.
  const dock = await $.ui.mount(paneAt(110))
  await dock.press({ key: 'focus' })
  expect(w.opened.at(-1)).toMatchObject({ id: 'fleet', placement: 'full', focus: true })
  await dock.unmount()
  // In the full window: two columns, the preview on the left, the list on the right (no Focus button there).
  const ui = await $.ui.mount(focusAt(200))
  expect((await ui.find({ key: 'preview' }))?.props['width']).toBe(120)
  expect((await ui.find({ key: 'focus-list' }))?.props['width']).toBe(64)
  expect(await ui.find({ key: 'focus' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^Previewing · card only/ })).toBeDefined()
  for (const t of await ui.findAll({ type: 'Text' })) for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(198)
  // Picking another row changes the left; it never attaches.
  await ui.press({ key: 'row-cccc3333-x' })
  expect(await ui.find({ type: 'Text', text: 'Jen request' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Terminal window' })).toBeDefined()
  // A Review item: its result shown, Read offered, and previewing it does not mark it seen.
  await ui.press({ key: 'row-dddd4444-x' })
  expect(await ui.find({ type: 'Text', text: 'REDCap upgrade 15.2' })).toBeDefined()
  expect(await ui.find({ key: 'read-dddd4444-x' })).toBeDefined()
  expect(w.store.get('seen')).toBeUndefined()
  // A stopped one: shown stopped, offered Open, not resumed.
  await ui.press({ key: 'row-ee211aa1-x' })
  expect((await ui.find({ type: 'Text', text: 'stopped (its process is gone; Open resumes it)' }))?.props).toMatchObject({ italic: true })
  expect((await ui.find({ key: 'open-ee211aa1-x' }))?.props['variant']).toBe('primary')
  expect(w.argv.some(a => a[0] === 'claude' && a[1] === 'attach')).toBe(false)
  expect(w.sent).toEqual([])
  await ui.unmount()
  // Narrow: the preview stacks above the list.
  const narrow = await $.ui.mount(focusAt(80))
  expect((await narrow.find({ key: 'preview' }))?.props['width']).toBe(78)
  expect(await narrow.find({ key: 'focus-list' })).toBeUndefined()
  for (const t of await narrow.findAll({ type: 'Text' })) for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(80)
  await narrow.unmount()
})

const focusShort = (columns: number, bodyRows: number) =>
  ({
    plugin: 'fleet',
    component: 'Pane',
    requestId: 'fleet',
    surface: 'terminal',
    props: { title: '· focus', isFocused: true, bodyColumns: columns, placement: 'full', scroll: { offset: 0, bodyRows }, view: {} },
  }) as never

test('focus view: one go-back hint (the host\'s), the title once, and a list window that keeps the pick in view', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  await $.session.start(START)
  // Focus asks for the full window titled "· focus" (the host puts "fleet" before it).
  const dock = await $.ui.mount(paneAt(110))
  await dock.press({ key: 'focus' })
  expect(w.opened.at(-1)).toMatchObject({ placement: 'full', title: '· focus' })
  await dock.unmount()
  // A 24-row window: the list doesn't fit, so it shows a window of it with marks; the preview stays whole.
  const ui = await $.ui.mount(focusShort(200, 24))
  expect(await ui.find({ type: 'Text', text: /goes back to the brain/ })).toBeUndefined() // the host's "Esc to go back" is the one hint
  expect(await ui.find({ type: 'Text', text: /^Previewing · card only/ })).toBeDefined()
  const shown = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('row-'))
  const first = await shown()
  expect(first.length).toBeGreaterThan(0)
  expect(first.length).toBeLessThan(14)
  expect(await ui.find({ type: 'Text', text: /^↓ \d+ more$/ })).toBeDefined()
  // Picking the last visible row keeps it; the selection drives the preview, and the window keeps it in view.
  const last = first.at(-1)!
  await ui.press({ key: last })
  expect(await shown()).toContain(last)
  // The mounted lines stay within the window's rows: header (2) + marks (2) + the rows shown.
  expect((await shown()).length).toBeLessThanOrEqual(first.length)
  await ui.unmount()
  // Stacked at 80 columns: the preview pinned on top, the list windowed below it, the pick still shown.
  const narrow = await $.ui.mount(focusShort(80, 40))
  expect(await narrow.find({ key: 'preview' })).toBeDefined()
  const keys = (await narrow.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('row-'))
  expect(keys).toContain(last)
  await narrow.unmount()
})

test('helpers: launch output, marker, slugs, the shell pattern, worktree problems', () => {
  expect(launchedId('Starting background service…\nbackgrounded · e2181fcb · test-a\n')).toBe('e2181fcb')
  expect(launchedId('Workspace not trusted.')).toBe(null)
  expect(parseMarker('{"pluginDirs": ["/a"]}')).toEqual({ pluginDirs: ['/a'], newFolder: null })
  expect(parseMarker('{"pluginDirs": [], "newFolder": " ~/php "}')).toEqual({ pluginDirs: [], newFolder: '~/php' })
  expect(parseMarker('{"newFolder": ""}')).toEqual({ pluginDirs: [], newFolder: null })
  expect(parseMarker('{"newFolder": 7}')).toEqual({ pluginDirs: [], newFolder: null })
  expect(parseMarker('plain text marker')).toEqual({ pluginDirs: [], newFolder: null })
  expect(newSessionPrompt('/Users/me/php')).toBe('Start a session in @/Users/me/php/')
  expect(newSessionPrompt('/Users/me/php/')).toBe('Start a session in @/Users/me/php/')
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
  // A worktree is a session's own only when the session runs at its root.
  expect(ownWorktree('/r/.claude/worktrees/w', '/r/.claude/worktrees/w')).toBe('/r/.claude/worktrees/w')
  expect(ownWorktree('/r/.claude/worktrees/w/', '/r/.claude/worktrees/w')).toBe('/r/.claude/worktrees/w')
  expect(ownWorktree('/r/.claude/worktrees/w/sandbox/peer', '/r/.claude/worktrees/w')).toBe(null)
  expect(ownWorktree('/r', null)).toBe(null)
})

// --- the conversation filter (DECISIONS "Filter") ---------------------------------------------------------------------

/** The brain's conversation as `$.session.messages` gives it, by uuid; `after` reads on from one, `last` the newest. */
function conversation(on: On) {
  const rows: { role: 'user' | 'assistant'; text: string; uuid: string; toolUses: { tool_use_id: string; tool: string }[] }[] = []
  on('prompt.submit', ($, e) => ({ text: e.text }) as never)
  on('turn.start', ($, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: 'ok' }) as never)
  on('session.messages', ($, e) => {
    const q = e as { after?: string; last?: number }
    if (q.after !== undefined) return { value: rows.slice(rows.findIndex(r => r.uuid === q.after) + 1) } as never
    return { value: rows.slice(-(q.last ?? rows.length)) } as never
  })
  return {
    rows,
    add: (role: 'user' | 'assistant', uuid: string, tools: string[] = []) =>
      rows.push({ role, text: 'not read', uuid, toolUses: tools.map(t => ({ tool_use_id: t, tool: 'Bash' })) }),
  }
}
const peer = (pid: number, name: string, body: string) => `<cross-session-message from="uds:/tmp/cc-socks/${pid}.sock" from-name="${name}">\n${body}`
/** A found element's text: a Text's own, else every string under it. */
const textOf = (el: unknown): string => {
  const e = el as { text?: unknown; children?: unknown } | undefined
  if (e === undefined) return ''
  if (typeof e.text === 'string') return e.text
  if (Array.isArray(e.children)) return e.children.map(textOf).join('')
  return allText(e.children ?? '')
}
const done = (turnId: string) => ({ turnId, reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false }) as never
type Kit = { ui: { mount: (t: never) => Promise<{ drawn: () => Promise<unknown>; unmount: () => Promise<unknown> }> } }
/** Whether a transcript row draws while filtered: a hidden one is an empty Box. */
async function draws($: Kit, component: string, requestId: string, props: Record<string, unknown> = {}) {
  const ui = await $.ui.mount({ plugin: 'fleet', component, requestId, surface: 'terminal', props: { text: 'x', ...props } } as never)
  const tree = (await ui.drawn()) as { type?: string; children?: unknown[] }
  await ui.unmount()
  return !(tree.type === 'Box' && (tree.children ?? []).length === 0)
}

test('a docked row press filters the conversation to that session; again, or Show all, shows everything', async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  const line = async () => textOf(await ui.find({ key: 'filter' }))
  const hint = async () => (await ui.find({ type: 'Text', text: 'Click a session to show only its messages on the left' })) !== undefined
  expect(await hint()).toBe(true)
  await ui.press({ key: 'row-eeee5555-x' })
  expect(await line()).toBe('Filtered: EM security review · nothing from it yet·Show all')
  expect(await ui.find({ key: 'show-all' })).toBeDefined()
  // The filtered row is selected and its bar shows; nothing opened in the full window.
  expect(actions(await ui.findAll({ type: 'Button' })).every(a => a[1] === 'eeee5555-x')).toBe(true)
  expect(w.opened.filter(o => o['placement'] === 'full')).toEqual([])
  // Its row again: everything.
  await ui.press({ key: 'row-eeee5555-x' })
  expect(await hint()).toBe(true)
  expect(await ui.find({ key: 'show-all' })).toBeUndefined()
  // Show all. (Esc on the pane, a ui.key event the kit can't raise, is checked in the rig: docs/TESTING.md.)
  await ui.press({ key: 'row-ffff6666-x' })
  await ui.press({ key: 'show-all' })
  expect(await ui.find({ key: 'show-all' })).toBeUndefined()
  // The bar's buttons don't filter.
  await ui.press({ key: 'msg-ffff6666-x' })
  expect(w.filled.at(-1)).toBe('Tell "Data dictionary diff": ')
  expect(await ui.find({ key: 'show-all' })).toBeUndefined()
  await ui.unmount()
})

test("filtered, the brain's rows show only that session's thread, tagged by turn, and the rest counts as elsewhere", async ($, on) => {
  const w = world(on, { agents: FLEET14, answer: 'Cancel' })
  const c = conversation(on)
  await $.session.start(START)
  // test-a (pid 11) messages the brain: its turn's reply and tool call join test-a's thread.
  await $.prompt.submit({ text: peer(11, 'test-a', 'tests pass'), wait: false, origin: { kind: 'peer' } } as never)
  await $.turn.start({ text: peer(11, 'test-a', 'tests pass'), turnId: 't1' } as never)
  c.add('assistant', 'a1', ['tu1'])
  await $.turn.complete(done('t1'))
  // Jen request (pid 4, a window) asks something: its own thread.
  await $.turn.start({ text: peer(4, 'Jen request', 'which queue?'), turnId: 't2' } as never)
  c.add('assistant', 'a2')
  await $.turn.complete(done('t2'))
  // The person's own question, unfiltered: about no one.
  await $.turn.start({ text: 'what needs me?', turnId: 't3' } as never)
  c.add('user', 'u3')
  c.add('assistant', 'a3')
  await $.turn.complete(done('t3'))
  // The person asks to message Jen: a turn that sends to it is about it.
  await $.turn.start({ text: 'tell Jen the queue is B', turnId: 't4' } as never)
  await $.tool.call(fleetTool('fleet_send', { target: 'Jen request', text: 'queue B' }))
  c.add('user', 'u4')
  c.add('assistant', 'a4', ['tu4'])
  await $.turn.complete(done('t4'))

  const ui = await $.ui.mount(paneAt(110))
  await ui.press({ key: 'row-aaaa1111-x' })
  const line = async () => textOf(await ui.find({ key: 'filter' }))
  expect(await line()).toBe('Filtered: test-a · 1 message·Show all')
  expect(await draws($, 'UserMessage', 'p1', { origin: { kind: 'peer' }, from: { name: 'test-a' } })).toBe(true)
  expect(await draws($, 'AssistantMessage', 'a1')).toBe(true)
  expect(await draws($, 'ToolUse', 'tu1', { tool: 'Bash', tool_use_id: 'tu1' })).toBe(true)
  expect(await draws($, 'UserMessage', 'p2', { origin: { kind: 'peer' }, from: { name: 'Jen request' } })).toBe(false)
  for (const id of ['a2', 'u3', 'a3', 'u4', 'a4']) expect(await draws($, 'AssistantMessage', id)).toBe(false)
  expect(await draws($, 'Welcome', 'welcome')).toBe(false)

  // While filtered to test-a, what the person types joins test-a's thread (live while it runs, then tagged).
  await $.turn.start({ text: 'ask it to rerun them', turnId: 't5' } as never)
  expect(await draws($, 'UserMessage', 'u5', { origin: { kind: 'composer' } })).toBe(true) // the prompt, mid-turn
  expect(await draws($, 'ToolUse', 'tu5-live', { tool: 'Bash', tool_use_id: 'tu5-live' })).toBe(true)
  c.add('user', 'u5')
  c.add('assistant', 'a5')
  await $.turn.complete(done('t5'))
  expect(await draws($, 'AssistantMessage', 'a5')).toBe(true)
  // Jen writes again: hidden, counted elsewhere. test-a's message delivered into Jen's running turn joins test-a too.
  await $.turn.start({ text: peer(4, 'Jen request', 'and the other one?'), turnId: 't6' } as never)
  await $.prompt.submit({ text: peer(11, 'test-a', 'rerun done'), wait: false, turnId: 't6', origin: { kind: 'peer' } } as never)
  c.add('assistant', 'a6')
  await $.turn.complete(done('t6'))
  expect(await draws($, 'AssistantMessage', 'a6')).toBe(true) // about both
  await $.turn.start({ text: peer(4, 'Jen request', 'thanks'), turnId: 't7' } as never)
  c.add('assistant', 'a7')
  await $.turn.complete(done('t7'))
  expect(await draws($, 'AssistantMessage', 'a7')).toBe(false)
  expect(await line()).toBe('Filtered: test-a · 3 messages · 1 new elsewhere·Show all')

  // Switched to Jen: its thread, the send to it included.
  await ui.press({ key: 'row-cccc3333-x' })
  for (const id of ['a2', 'u4', 'a4', 'tu4', 'a6', 'a7']) expect(await draws($, 'AssistantMessage', id)).toBe(true)
  for (const id of ['a1', 'a3', 'a5']) expect(await draws($, 'AssistantMessage', id)).toBe(false)
  // Show all: everything draws.
  await ui.press({ key: 'show-all' })
  for (const id of ['a1', 'a2', 'a3', 'welcome']) expect(await draws($, 'AssistantMessage', id)).toBe(true)

  // Kept for a reload: row and tool ids to session ids, and turn counts; never a message's text.
  const kept = JSON.stringify(w.store.get('thread:brain-x'))
  expect(kept).toContain('"a1",["aaaa1111-x"]')
  expect(kept).not.toContain('not read')
  expect(kept).not.toContain('tests pass')
  expect(kept).not.toContain('queue B')
  await ui.unmount()
})

test("in an attached brain Open and Read say in the bar what they did, docked and in the focus view; Read doesn't mark seen", async ($, on) => {
  const w = world(on, { agents: FLEET14, attachExit: 1 })
  w.store.set('card:dddd4444-x', finishedCard())
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  const bar = async () => allText((await ui.find({ key: 'bar' }))?.children ?? '')
  await ui.press({ key: 'row-eeee5555-x' })
  await ui.press({ key: 'open-eeee5555-x' })
  await w.clock.settle()
  expect(await bar()).toContain('Copied: claude attach eeee5555. Paste it in a new terminal tab to open it.')
  // Read on a finished one: copied, says it stays in Review, not seen.
  await ui.press({ key: 'row-dddd4444-x' })
  expect(await bar()).not.toContain('Copied')
  await ui.press({ key: 'read-dddd4444-x' })
  await w.clock.settle()
  expect(await bar()).toContain('Copied: claude attach dddd4444. Paste it in a new terminal tab to open it. It stays in Review until you')
  expect(w.store.get('seen')).toBeUndefined()
  await ui.unmount()
  // The focus view's bar says it too (a toast hid under it).
  const focus = await $.ui.mount(focusAt(200))
  expect(allText((await focus.find({ key: 'bar' }))?.children ?? '')).toContain('Paste it in a new terminal tab')
  await focus.unmount()
  // A few minutes on, the bar is back to its hint.
  await w.clock.advance(4 * 60 * 1000)
  const later = await $.ui.mount(paneAt(110))
  expect(allText((await later.find({ key: 'bar' }))?.children ?? '')).toContain('Read: copies claude attach dddd4444')
  expect(w.toasts).toEqual([]) // the bar said it, once
  await later.unmount()
})

test("the list window's marks count hidden sessions, docked and in the focus view", async ($, on) => {
  world(on, { agents: FLEET14 })
  await $.session.start(START)
  for (const mount of [paneAt(110, 30), focusShort(200, 24)]) {
    const ui = await $.ui.mount(mount)
    const shown = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('row-')).length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(14) // a short pane: the window hides some
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const below = texts.map(t => /^↓ (\d+) more$/.exec(t)?.[1]).find(Boolean)
    const above = texts.map(t => /^↑ (\d+) more$/.exec(t)?.[1]).find(Boolean)
    expect(below).toBeDefined()
    // Sessions, not lines: shown + above + below is the whole fleet.
    expect(shown + Number(above ?? 0) + Number(below ?? 0)).toBe(14)
    await ui.unmount()
  }
})

test('the filtered row has its own accent mark, wherever the selection is, docked and in the focus view', async ($, on) => {
  world(on, { agents: FLEET14 })
  await $.session.start(START)
  const marks = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }) =>
    (await ui.findAll({ type: 'Text' })).filter(t => t.text === '▶ ' || t.text === '» ').map(t => `${t.text}${t.props['color'] ?? ''}`)
  const dock = await $.ui.mount(paneAt(110))
  expect(await marks(dock)).toEqual(['▶ ']) // unfiltered: the selection
  await dock.press({ key: 'row-eeee5555-x' })
  expect(await marks(dock)).toEqual(['» suggestion']) // filtered and selected: the filter mark, in the accent
  await dock.unmount()
  // In the focus view another pick: ▶ there, and the filtered row keeps its mark.
  const focus = await $.ui.mount(focusAt(200))
  await focus.press({ key: 'row-ffff6666-x' })
  expect((await marks(focus)).sort()).toEqual(['» suggestion', '▶ '])
  await focus.unmount()
  const back = await $.ui.mount(paneAt(110))
  expect((await marks(back)).sort()).toEqual(['» suggestion', '▶ '])
  expect(textOf(await back.find({ key: 'filter' }))).toContain('Filtered: EM security review')
  await back.unmount()
})

test('the hint says what Open does: switch in an interactive brain, copy in a background one, as attaches show', async ($, on) => {
  const w = world(on, { agents: FLEET14, brainKind: 'interactive', attachExit: -1 })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  const hint = async (text: string | RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
  expect(await hint('Open: this terminal switches to it; ← then Esc comes back here · or: claude attach aaaa1111')).toBe(true)
  // An attach that can't hand over the terminal: copied, said once in the bar, and the hint says copy from then on.
  await ui.press({ key: 'open-aaaa1111-x' })
  await w.clock.settle()
  expect(w.toasts).toEqual([])
  expect(allText((await ui.find({ key: 'bar' }))?.children ?? '')).toContain('Copied: claude attach aaaa1111.')
  await ui.press({ key: 'row-eeee5555-x' })
  expect(await hint('Open: copies claude attach eeee5555 to paste in a new terminal tab')).toBe(true)
  // One that does switch: the switch wording is back.
  w.attachExit = 0
  await ui.press({ key: 'open-eeee5555-x' })
  await w.clock.settle()
  expect(await hint(/^Open: this terminal switches to it/)).toBe(true)
  await ui.unmount()
})

test("fleet_stop guards and deletes only the worktree a session created, never one it runs in a subfolder of", async ($, on) => {
  const tree = '/Users/me/fleet/.claude/worktrees/pane'
  // A session in a subfolder of someone's worktree (git status there fails in the stub: "work would be lost").
  const w = world(on, { agents: [{ ...AGENTS[0], cwd: `${tree}/sandbox/peer` }, ...AGENTS.slice(1)] })
  w.store.set('card:aaaa1111-x', {
    ...(w.store.get('card:aaaa1111-x') as Card),
    where: { cwd: `${tree}/sandbox/peer`, repoRoot: '/Users/me/fleet', branch: 'pane', worktree: tree },
  })
  await $.session.start(START)
  const sub = String((await $.tool.call(fleetTool('fleet_stop', { target: 'test-a' }))).result)
  expect(sub).not.toContain('Refused')
  expect(w.asked.at(-1)).toBe('Stop and remove "test-a" (aaaa1111, peer, background)? Its conversation stays on disk.')
  expect(w.asked.at(-1)).not.toContain('worktree')
  // The same session at the worktree's root: it created that worktree, so the guard reads it and refuses.
  w.store.set('card:aaaa1111-x', {
    ...(w.store.get('card:aaaa1111-x') as Card),
    where: { cwd: tree, repoRoot: '/Users/me/fleet', branch: 'pane', worktree: tree },
  })
  const root = String((await $.tool.call(fleetTool('fleet_stop', { target: 'test-a' }))).result)
  expect(root).toContain(`Refused: removing "test-a" would delete its worktree ${tree}`)
})

test("the digest rides on a prompt only when the fleet changed since the brain last saw one, compact; /fleet digest is whole", async ($, on) => {
  const w = world(on, { agents: FLEET14 })
  let context: readonly string[] | undefined
  on('prompt.submit', ($, e) => {
    context = e.context
    return { text: e.text } as never
  })
  await $.session.start(START)
  const digestOn = async (text: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } } as never)
    return context?.find(c => c.startsWith('[fleet] Current fleet digest'))
  }
  const first = await digestOn('what needs me?')
  expect(first).toContain('Idle: ')
  expect(first).not.toContain('PICD SOW') // idle sessions are counted, not named
  // Ten minutes on, nothing changed: not again.
  await w.clock.advance(11 * 60 * 1000)
  expect(await digestOn('anything new?')).toBeUndefined()
  // A session starts waiting on the person: the next prompt after ten minutes carries it.
  w.store.set('card:eeee5555-x', { ...(w.store.get('card:aaaa1111-x') as Card), sessionId: 'eeee5555-x', title: 'EM security review' })
  await w.clock.advance(11 * 60 * 1000)
  expect(await digestOn('and now?')).toContain('EM security review')
  // Within ten minutes, nothing rides, changed or not.
  expect(await digestOn('ok')).toBeUndefined()
  // The person asks for it: the whole digest, idle names and all.
  const asked = (await $.command.run({ command: 'fleet', args: 'digest' } as never)) as { text?: string }
  expect(asked.text).toContain('PICD SOW')
})

// --- Remove stopped: the header's bulk removal (DECISIONS "Remove") -------------------------

const TREE = '/Users/me/fleet/.claude/worktrees/old'
const stoppedAgent = (id: string, name: string, cwd = '/Users/me/sandbox/plain') =>
  ({ id, sessionId: `${id}-x`, name, kind: 'background', state: 'done', cwd, startedAt: NOW - 7_200_000 })
/**
 * Two stopped (one prod by name), one finished and still running, one stopped that still asks a question, one stopped
 * at the root of a worktree whose git check fails (unsaved work, as far as the guard knows), one idle, plus AGENTS:
 * a permission wait, a busy one, a window and the brain.
 */
const REMOVE_FLEET = [
  ...AGENTS,
  GONE,
  stoppedAgent('f0f0aaaa', 'test-old'),
  { id: 'dddd4444', sessionId: 'dddd4444-x', name: 'REDCap upgrade 15.2', kind: 'background', state: 'done', status: 'idle', pid: 21, cwd: '/Users/me/php/redcap', startedAt: NOW - 3_600_000 },
  stoppedAgent('f1f1bbbb', 'test-asks'),
  stoppedAgent('f2f2cccc', 'test-tree', TREE),
  { id: 'f3f3dddd', sessionId: 'f3f3dddd-x', name: 'test-idle', kind: 'background', state: 'done', status: 'idle', pid: 22, cwd: '/Users/me/sandbox/plain', startedAt: NOW },
]

function removeWorld(on: On, opts: { answer?: string; policy?: unknown } = {}): World {
  const w = world(on, { agents: REMOVE_FLEET, ...opts })
  w.store.set('card:dddd4444-x', finishedCard())
  w.store.set('card:f1f1bbbb-x', {
    ...newCard('f1f1bbbb-x', 'background', { cwd: '/Users/me/sandbox/plain', repoRoot: null, branch: null, worktree: null }, '2026-12-07T20:00:00Z'),
    needsMe: { reason: 'question', since: '2026-12-07T20:30:00Z', ask: 'Rename NOTE.txt?' },
  })
  w.store.set('card:f2f2cccc-x', {
    ...newCard('f2f2cccc-x', 'background', { cwd: TREE, repoRoot: '/Users/me/fleet', branch: 'old', worktree: TREE }, '2026-12-07T20:00:00Z'),
  })
  w.store.set('renames', { 'f0f0aaaa-x': 'test-old' })
  return w
}

const removals = (w: World) => w.argv.filter(a => a[0] === 'claude' && (a[1] === 'stop' || a[1] === 'rm')).map(a => `${a[1]} ${a[2]}`)

test('Remove stopped asks once, naming each one and what it skips, then removes only stopped or finished ones, each logged', async ($, on) => {
  const w = removeWorld(on, { answer: 'Do it' })
  await $.session.start(START)
  const r = String((await $.tool.call(fleetTool('fleet_remove_stopped'))).result)
  // ONE question, Cancel first, PROD because one name is prod.
  expect(w.asked.length).toBe(1)
  expect(w.options).toEqual([['Cancel', 'Do it']])
  const q = w.asked[0] ?? ''
  // One session per line; skips in a few words (a worktree's file list would bury the names; the answer has it whole).
  expect(q).toBe(
    [
      'PROD · Remove 3 stopped or finished background sessions from the fleet? Their conversations stay on disk.',
      '• "Cloud Armor prod preview" (ee211aa1)',
      '• "test-old" (f0f0aaaa)',
      '• "REDCap upgrade 15.2" (dddd4444) (finished, still running: stopped first)',
      'Skipped, not removed:',
      '• "test-tree" (f2f2cccc): its worktree has unsaved work',
    ].join('\n'),
  )
  // Never a permission wait, a question (even stopped), a busy one, an idle one, a window or the brain.
  for (const name of ['test-a', LONG, 'Jen request', 'test-asks', 'test-idle', 'brain']) expect(q).not.toContain(`"${name}"`)
  expect(removals(w)).toEqual(['stop ee211aa1', 'rm ee211aa1', 'stop f0f0aaaa', 'rm f0f0aaaa', 'stop dddd4444', 'rm dddd4444'])
  expect(r).toContain('Removed 3: "Cloud Armor prod preview" (ee211aa1), "test-old" (f0f0aaaa), "REDCap upgrade 15.2" (dddd4444).')
  expect(r).toContain(`Skipped 1: "test-tree" (f2f2cccc), its worktree ${TREE} has unsaved work: git status failed in ${TREE}.`)
  // Cards and the fleet rename of the removed ones are gone; the skipped and the asking ones keep theirs.
  expect(w.store.has('card:dddd4444-x')).toBe(false)
  expect(w.store.get('renames')).toEqual({})
  expect(w.store.has('card:f2f2cccc-x')).toBe(true)
  expect(w.store.has('card:f1f1bbbb-x')).toBe(true)
  // One audit line per removal, as a confirmed stop by the person; no payload text.
  const lines = auditLines(w)
  expect(lines.map(l => [l.target, l.action, l.verdict, l.outcome, l.by])).toEqual([
    ['Cloud Armor prod preview', 'stop', 'confirm', 'approved', 'user'],
    ['test-old', 'stop', 'confirm', 'approved', 'user'],
    ['REDCap upgrade 15.2', 'stop', 'confirm', 'approved', 'user'],
  ])
  expect(lines.every(l => l.detail === 'Remove stopped')).toBe(true)
  expect(lines[0]).toMatchObject({ isProd: true })
})

test('Remove stopped declined or dismissed removes nothing and logs each as declined; with nothing to remove it asks nothing', async ($, on) => {
  const w = removeWorld(on) // the dialog is dismissed
  await $.session.start(START)
  const r = String((await $.tool.call(fleetTool('fleet_remove_stopped'))).result)
  expect(r.startsWith('The person declined. Nothing was removed.')).toBe(true)
  expect(removals(w)).toEqual([])
  expect(auditLines(w).map(l => l.outcome)).toEqual(['declined', 'declined', 'declined'])
  // A fleet with no stopped or finished background session: no question at all.
  w.agents = AGENTS
  const none = String((await $.tool.call(fleetTool('fleet_remove_stopped'))).result)
  expect(none).toBe('No stopped or finished background sessions to remove.')
  expect(w.asked.length).toBe(1)
})

test('Remove stopped goes through the policy: a denied target is skipped and logged denied; auto still asks', async ($, on) => {
  const policy = { ...POLICY, mode: 'orchestrator', actions: { ...POLICY.actions, stop: 'auto' }, alwaysConfirm: [], targetPattern: '^test-' }
  const w = removeWorld(on, { answer: 'Do it', policy })
  await $.session.start(START)
  const r = String((await $.tool.call(fleetTool('fleet_remove_stopped'))).result)
  // Only test-old is left to remove: still one question, though the policy would let a stop run by itself.
  expect(w.asked).toEqual([
    expect.stringContaining('Remove 1 stopped or finished background session from the fleet? Its conversation stays on disk.\n• "test-old" (f0f0aaaa)\n') as unknown as string,
  ])
  expect(w.asked[0]).toContain('\n• "Cloud Armor prod preview" (ee211aa1): refused by policy')
  expect(r).toContain('"Cloud Armor prod preview" (ee211aa1), refused by policy: "Cloud Armor prod preview" is outside targetPattern ^test-')
  expect(removals(w)).toEqual(['stop f0f0aaaa', 'rm f0f0aaaa'])
  expect(r).toContain('Removed 1: "test-old" (f0f0aaaa).')
  const lines = auditLines(w)
  expect(lines.filter(l => l.outcome === 'denied').map(l => l.target)).toEqual(['Cloud Armor prod preview', 'REDCap upgrade 15.2'])
  expect(lines.filter(l => l.outcome === 'approved').map(l => l.target)).toEqual(['test-old'])
})

test('one that resumed after the question is skipped, not removed', async ($, on) => {
  const w = removeWorld(on, { answer: 'Do it' })
  // While the person reads the question, test-old is resumed (it has a process again).
  w.onAsk = () => {
    w.agents = REMOVE_FLEET.map(a => (a.sessionId === 'f0f0aaaa-x' ? { ...a, status: 'busy', pid: 30, state: 'working' } : a))
  }
  await $.session.start(START)
  const r = String((await $.tool.call(fleetTool('fleet_remove_stopped'))).result)
  expect(removals(w)).not.toContain('rm f0f0aaaa')
  expect(r).toContain('"test-old" (f0f0aaaa), it resumed or asks for you since the question')
  expect(removals(w)).toContain('rm ee211aa1')
})

test('the header shows Remove stopped (N) in red only when there are some, and a click opens its one confirmation at once', async ($, on) => {
  // N counts every stopped or finished background session; the worktree guard runs at removal (test-tree is in N).
  const w = removeWorld(on)
  await $.session.start(START)
  for (const columns of [24, 30, 42, 62, 82, 110, 144, 200]) {
    const ui = await $.ui.mount(paneAt(columns))
    const button = await ui.find({ key: 'remove-stopped' })
    expect(button?.props['label']).toBe('Remove stopped (4)')
    expect((await ui.find({ type: 'Text', text: 'Remove stopped (4)' }))?.props).toMatchObject({ color: 'error' })
    for (const t of await ui.findAll({ type: 'Text' })) for (const line of t.text.split('\n')) expect(line.length).toBeLessThanOrEqual(columns)
    await ui.unmount()
  }
  // The person's fleet: ten or more stopped. At the narrowest dock the label still fits.
  w.agents = [...REMOVE_FLEET, ...Array.from({ length: 8 }, (_, i) => stoppedAgent(`f9f9000${i}`, `test-gone-${i}`))]
  const narrow = await $.ui.mount(paneAt(24))
  await refreshPane(narrow)
  const label = String((await narrow.find({ key: 'remove-stopped' }))?.props['label'])
  expect(label).toBe('Remove 12 stopped')
  expect(label.length + 4).toBeLessThanOrEqual(24 - 2)
  await narrow.unmount()
  const wide = await $.ui.mount(paneAt(110))
  expect((await wide.find({ key: 'remove-stopped' }))?.props['label']).toBe('Remove stopped (12)')
  await wide.unmount()
  w.agents = REMOVE_FLEET
  const ui = await $.ui.mount(paneAt(110))
  await refreshPane(ui)
  await ui.press({ key: 'remove-stopped' })
  await w.clock.settle()
  expect(w.filled).toEqual([]) // never just the prompt
  expect(w.asked.length).toBe(1)
  expect(w.asked[0]?.startsWith('PROD · Remove 3 stopped or finished background sessions from the fleet?')).toBe(true)
  expect(removals(w)).toEqual([]) // dismissed
  expect(auditLines(w).map(l => l.outcome)).toEqual(['declined', 'declined', 'declined'])
  expect(await ui.find({ type: 'Text', text: /^Cancelled: nothing removed\. Skipped 1: "test-tree"/ })).toBeDefined()
  await ui.unmount()
})

test('a click on Remove always asks, even where the policy would run a stop by itself; one dialog at a time', async ($, on) => {
  const policy = { ...POLICY, mode: 'orchestrator', actions: { ...POLICY.actions, stop: 'auto' }, alwaysConfirm: [] }
  const w = removeWorld(on, { answer: 'Do it', policy })
  await $.session.start(START)
  const ui = await $.ui.mount(paneAt(110))
  await refreshPane(ui)
  await ui.press({ key: 'row-f0f0aaaa-x' })
  // A second click while the dialog is open does nothing: one question, one removal.
  w.onAsk = () => void ui.press({ key: 'remove-f0f0aaaa-x' })
  await ui.press({ key: 'remove-f0f0aaaa-x' })
  await w.clock.settle()
  expect(w.asked).toEqual(['Remove "test-old" (f0f0aaaa, plain, background) (already stopped)? Its conversation stays on disk.'])
  expect(removals(w)).toEqual(['stop f0f0aaaa', 'rm f0f0aaaa'])
  expect(auditLines(w)).toEqual([expect.objectContaining({ target: 'test-old', verdict: 'confirm', outcome: 'approved', by: 'user' })])
  // The same policy lets the brain's own fleet_stop run without a question (unchanged): only the click forces one.
  w.onAsk = undefined
  const r = String((await $.tool.call(fleetTool('fleet_stop', { target: 'ee211aa1' }))).result)
  expect(r).toBe('Removed "Cloud Armor prod preview" (ee211aa1).')
  expect(w.asked.length).toBe(1)
  await ui.unmount()
})

// --- New: the folder as an @ mention (DECISIONS "New") ---------------------------------------

const NEW_CASES: [string, string | undefined, string][] = [
  ['no newFolder: the home folder', undefined, `Start a session in @${USER_HOME}/`],
  ['newFolder ~/php', '{"pluginDirs": [], "newFolder": "~/php"}', `Start a session in @${USER_HOME}/php/`],
  ['newFolder with a trailing slash', '{"pluginDirs": [], "newFolder": "/srv/code/"}', 'Start a session in @/srv/code/'],
  ['an old plain-text marker', 'plain text marker', `Start a session in @${USER_HOME}/`],
]
for (const [name, marker, filled] of NEW_CASES) {
  test(`New fills the folder as an @ mention, caret after it (${name})`, async ($, on) => {
    const w = world(on, marker === undefined ? {} : { marker })
    await $.session.start(START)
    const ui = await $.ui.mount(paneAt(110))
    await ui.press({ key: 'new' })
    expect(w.filled).toEqual([filled])
    await ui.unmount()
  })
}

for (const folder of ['@/Users/me/php/newproj/', '@~/php/newproj', '~/php/newproj', '/Users/me/php/newproj']) {
  test(`fleet_start takes the folder ${folder}`, async ($, on) => {
    const w = world(on, { answer: 'Do it', dirs: ['/Users/me/php/newproj'] })
    await $.session.start(START)
    const r = await $.tool.call(fleetTool('fleet_start', { folder, title: 'test-new', prompt: 'look at the pods' }))
    expect(String(r.result)).toContain('Started "test-new" (5eed0001) in /Users/me/php/newproj.')
    expect(w.asked).toEqual(['Start a background session "test-new" in /Users/me/php/newproj, first prompt: "look at the pods"?'])
  })
}

test('fleet_start names the resolved folder when it is missing, not the @ text', async ($, on) => {
  world(on, { answer: 'Do it' })
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_start', { folder: '@/Users/me/php/nope', title: 'test-new', prompt: 'x' }))
  expect(r.result).toBe('No folder at /Users/me/php/nope.')
})

test('a hand-off into a new session takes an @ folder and asks with the resolved path', async ($, on) => {
  const w = world(on, { answer: 'Do it', dirs: ['/Users/me/php/redcap'] })
  await $.session.start(START)
  const r = await $.tool.call(fleetTool('fleet_handoff', { action: 'deliver', brief: 'Continue the pod check.', folder: '@~/php/redcap/', title: 'test-ho' }))
  expect(String(r.result)).toContain('in /Users/me/php/redcap.')
  expect(w.asked.at(-1)).toBe('Start a new background session "test-ho" in /Users/me/php/redcap with the hand-off brief (1 lines) as its first prompt?')
})
