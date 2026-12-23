// The fake world the brain's tests run in: a fleet as `claude agents` gives it, the card store, files, the person's
// answers, the pane, and the tmux server of the brain's own window. Not a test, and no part of the plugin itself.
import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Card } from '../types'
import { newCard } from './card'

export const HOME = '/Users/me/claude-brain'
export const USER_HOME = '/Users/me'
export const NOW = Date.parse('2026-12-07T22:00:00Z')
export const LONG = 'OOM restarts on web-prod pods and memory'
// As `claude agents --json --all` gives them: a live background session has its process (`pid`) and a `status`.
export const AGENTS = [
  { id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'test-a', kind: 'background', state: 'blocked', status: 'idle', pid: 11, cwd: '/Users/me/sandbox/plain', startedAt: NOW - 60_000 },
  { id: 'bbbb2222', sessionId: 'bbbb2222-x', name: LONG, kind: 'background', state: 'working', status: 'busy', pid: 12, cwd: '/Users/me/php/webapp-deploy-gcp', startedAt: NOW },
  { sessionId: 'cccc3333-x', name: 'Kim request', kind: 'interactive', status: 'idle', pid: 4, cwd: '/Users/me/php/webapp', startedAt: NOW - 3_600_000 },
  { id: 'brain000', sessionId: 'brain-x', name: 'brain', kind: 'background', state: 'working', status: 'busy', pid: 13, cwd: HOME, startedAt: NOW },
]
/** A background session that idled out: its process is gone (no `pid`, no `status`), its last `state` kept. */
export const GONE = { id: 'ee211aa1', sessionId: 'ee211aa1-x', name: 'Cloud Armor prod preview', kind: 'background', state: 'done', cwd: '/Users/me/php/webapp-deploy-gcp', startedAt: NOW - 7_200_000 }
export const POLICY = {
  mode: 'dispatcher',
  actions: { start: 'confirm', send: 'confirm', handoff: 'confirm', rename: 'confirm', stop: 'confirm', migrate: 'confirm' },
  alwaysConfirm: ['prod', 'stop'],
  prodPatterns: ['kubectl', '\\bprod\\b', 'web-prod'],
}

export type World = {
  files: Map<string, string>; sent: unknown[]; asked: string[]; options: string[][]; argv: string[][]; store: Map<string, unknown>
  agents: unknown[]; filled: string[]; toasts: string[]; attachExit: number; opened: Record<string, unknown>[]
  clock: ReturnType<typeof mock.clock>
  /** Runs while a question is open, before it is answered: what changes while the person reads it. */
  onAsk?: () => void
  /** Lines the brain wrote to its transcript with $.ui.log (not sent to the model). */
  logs: string[]
  /** The brain's split window, as the tmux on this brain's own socket has it; null: tmux isn't on this Mac. */
  tmux: FakeTmux | null
  /** `ps`'s answer: which app holds a session with a window of its own. */
  ps: string
  /** What stands in the brain's own prompt. */
  prompt: string
}

type FakePane = { id: string; mark: string; session: string; title: string; runs: string; isDead?: boolean }
export type FakeTmux = {
  width: number
  panes: FakePane[]
  /** The pane with the keyboard. */
  active: string
  /** Every tmux command that ran, without the bare looks. */
  ran: string[][]
  /** Which commands fail, and what tmux says then. */
  failing?: { isIt: (command: string[]) => boolean; says: string }
}

type WorldOpts = {
  answer?: string; policy?: unknown; agents?: unknown[]; attachExit?: number; brainKind?: string; marker?: string; dirs?: string[]
  /** The brain was opened with scripts/brain, in a window this many columns wide; 0: a background brain without one. */
  split?: number
}

/** The brain's background id, which names its window's tmux server. */
export const BRAIN_ID = 'b0b0b0b0'

/** Runs one tmux call, commands joined by `;` as tmux takes them: each only while the ones before it worked. */
function runTmux(t: FakeTmux, args: string[]): { exitCode: number; stdout: string; stderr: string } {
  const no = (stderr: string) => ({ exitCode: 1, stdout: '', stderr })
  if (args[0] !== '-L' || args[1] !== `fleet-${BRAIN_ID}`) return no(`no server running on ${args[1]}`)
  const commands: string[][] = [[]]
  for (const a of args.slice(2)) {
    if (a === ';') commands.push([])
    else commands.at(-1)!.push(a)
  }
  let stdout = ''
  for (const c of commands) {
    if (c[0] !== 'list-panes') t.ran.push(c)
    if (t.failing !== undefined && t.failing.isIt(c)) return no(t.failing.says)
    const target = c[c.indexOf('-t') + 1] ?? ''
    const pane = t.panes.find(p => p.id === target)
    // What a new or respawned pane runs: all that follows its folder.
    const runs = c.slice(c.indexOf('-c') + 2).join(' ')
    if (c[0] === 'list-panes') {
      if (t.panes.length === 0) return no("can't find session: fleet")
      stdout += t.panes.map(p => `${p.id} ${t.width} ${p.isDead === true ? 1 : 0} ${p.mark} ${p.session} /bin/claude\n`).join('')
    } else if (pane === undefined) return no(`can't find pane: ${target}`)
    else if (c[0] === 'set-option' && c.includes('-p')) {
      const [option, value = ''] = c.slice(-2)
      if (option === '@fleet') pane.mark = value
      if (option === '@session') pane.session = value
      if (option === '@title') pane.title = value
    } else if (c[0] === 'split-window') {
      const id = `%${t.ran.length + 10}`
      t.panes.unshift({ id, mark: '', session: '', title: '', runs })
      t.active = id
      stdout += `${id}\n`
    } else if (c[0] === 'respawn-pane') Object.assign(pane, { runs, isDead: false })
    else if (c[0] === 'select-pane') t.active = target
    else if (c[0] === 'kill-pane') {
      t.panes = t.panes.filter(p => p !== pane)
      t.active = t.panes[0]?.id ?? ''
    }
  }
  return { exitCode: 0, stdout, stderr: '' }
}

export function world(on: On, opts: WorldOpts = {}): World {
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
  const w: World = {
    files, sent: [], asked: [], options: [], argv: [], store, agents: opts.agents ?? AGENTS, filled: [], toasts: [],
    attachExit: opts.attachExit ?? 1, opened: [], clock: undefined as never, logs: [], ps: '', prompt: '',
    tmux: { width: opts.split ?? 0, panes: opts.split ? [{ id: '%0', mark: 'brain', session: '', title: 'Fleet brain', runs: '' }] : [], active: '%0', ran: [] },
  }
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'brain-x' }))
  on('session.root', () => ({ value: HOME }))
  on('session.cwd', () => ({ value: HOME }))
  on('env.get', ($, e) => {
    const name = (e as { name?: string }).name
    if (name === 'HOME') return { value: USER_HOME } as never
    if (name === 'CLAUDE_JOB_DIR') return { value: opts.split === undefined ? undefined : `${USER_HOME}/.claude/jobs/${BRAIN_ID}` } as never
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
    if (/(^|\/)tmux$/.test(argv[0] ?? '')) {
      if (w.tmux === null) throw new Error(`spawn ${argv[0]} ENOENT`)
      return { value: runTmux(w.tmux, argv.slice(1)) } as never
    }
    if (argv[0] === 'ps') return { value: { exitCode: w.ps === '' ? 1 : 0, stdout: w.ps, stderr: '' } } as never
    if (argv[0] === 'open') return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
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
  on('ui.panes', () => ({ value: [{ id: 'fleet', title: 'Fleet', isShown: true, isFocused: false, isPlaced: true }] }) as never) // open: it refreshes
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
    w.prompt = (e as { text: string }).text
    w.filled.push(w.prompt)
    return { isFilled: true } as never
  })
  on('prompt.read', () => ({ value: { text: w.prompt, cursor: w.prompt.length } }) as never)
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

export const START = { cwd: HOME, surface: 'terminal' as const, isInteractive: true }
export const fleetTool = (name: string, args: Record<string, unknown> = {}) => ({ tool: `mcp__fleet__${name}`, tool_use_id: `tu-${name}`, ...args }) as never
export const auditLines = (w: World) => (w.files.get(`${HOME}/log/actions.jsonl`) ?? '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))

const MORE = [
  ['dddd4444', 'Webapp upgrade 15.2', 'working', 'webapp'],
  ['eeee5555', 'IT security review', 'working', 'my-autonotify'],
  ['ffff6666', 'Data dictionary diff', 'working', 'dd-tools'],
  ['abab7777', 'Survey invite bounce', 'blocked', 'webapp-mailer'],
  ['acac8888', 'SSO renewal', 'idle', 'webappcloud'],
  ['adad9999', 'API limit questions', 'idle', 'api'],
  ['aeae0000', 'Alerts cron audit', 'idle', 'webapp-deploy-gcp'],
  ['afaf1111', 'Helm chart bump', 'idle', 'webapp-helm'],
  ['baba2222', 'Old export cleanup', 'idle', 'exports'],
  ['bcbc3333', 'webapp-deploy-gcp-8e', 'idle', 'webapp-deploy-gcp'],
  ['bdbd4444', 'ACME SOW', 'idle', 'acme'],
].map(([id, name, state, folder], i) => ({ id, sessionId: `${id}-x`, name, kind: 'background', state, status: state === 'working' ? 'busy' : 'idle', pid: 100 + i, cwd: `/Users/me/php/${folder}`, startedAt: NOW - i * 60_000 }))
export const FLEET14 = [...AGENTS, ...MORE] // 14 sessions and the brain

export type Seat = 'dock' | 'inline' | 'full'
/** The pane's props at a width and in a seat: tall by default, so the whole list is drawn; a short one tests its window. */
export const paneProps = (columns: number, bodyRows = 120, placement: Seat = 'dock') =>
  ({ title: 'Fleet', isFocused: true, bodyColumns: columns, placement, scroll: { offset: 0, bodyRows }, view: {} }) as never
/** The pane as the terminal draws it. */
export const paneAt = (columns: number, bodyRows = 120, placement: Seat = 'dock') =>
  ({ plugin: 'fleet', component: 'Pane', requestId: 'fleet', surface: 'terminal', props: paneProps(columns, bodyRows, placement) }) as never

export type Found = { key: string | undefined }
const ACTION_KEY = /^(dismiss|read|open|msg|hand|ren|remove)-(?!stopped$)(.+)$/
/** The action bar's buttons, as [action, session id]. */
export const actions = (buttons: Found[]): string[][] =>
  buttons.flatMap(b => {
    const m = ACTION_KEY.exec(b.key ?? '')
    return m === null ? [] : [[m[1] ?? '', m[2] ?? '']]
  })
/** Every string under an element's children, in order. */
export const allText = (children: unknown): string => {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(allText).join('')
  if (children !== null && typeof children === 'object') {
    const el = children as { children?: unknown; props?: { children?: unknown } }
    return allText(el.children ?? el.props?.children ?? '')
  }
  return ''
}
/** The rows a drawn element takes: a column adds its children up, a row is as tall as its tallest, a Text has its lines. */
export function rowsOf(drawn: unknown): number {
  if (typeof drawn === 'string') return 1
  if (drawn === null || typeof drawn !== 'object') return 0
  const { type, props = {}, children } = drawn as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  const around = ((props['marginTop'] as number | undefined) ?? 0) + (props['borderStyle'] === undefined ? 0 : 2)
  if (typeof props['height'] === 'number') return props['height'] + around
  if (type === 'Text') return allText(children).split('\n').length + around
  const rows = (children ?? []).map(rowsOf)
  return (props['flexDirection'] === 'column' ? rows.reduce((a, b) => a + b, 0) : Math.max(1, ...rows)) + around
}
export const refreshPane = async (ui: { press: (t: { key: string }) => Promise<unknown> }) => {
  await ui.press({ key: 'group' }) // to project, refreshed
  await ui.press({ key: 'group' }) // back to status, refreshed
}

export const REVIEW_RESULT = 'Log audit done: no legit traffic blocked in 24h; 3 bot IPs denied; frontend flipped at 11:40 and the 403 rate is flat'
export const finishedCard = () => ({
  ...newCard('dddd4444-x', 'background', { cwd: '/Users/me/php/webapp', repoRoot: null, branch: null, worktree: null }, '2026-12-07T21:00:00Z'),
  title: 'Webapp upgrade 15.2',
  state: REVIEW_RESULT,
  needsMe: { reason: 'finished' as const, since: '2026-12-07T21:15:00Z' },
})
export const attaches = (w: World) => w.argv.filter(a => a[0] === 'claude' && a[1] === 'attach').map(a => a[2])
