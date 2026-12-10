import { expect, test } from 'claude-code/testing'

import type { Card } from '../types'
import { newCard } from './card'
import {
  age,
  digest,
  gcKeys,
  groupRows,
  isAutoName,
  joinFleet,
  needsLine,
  paneHeader,
  paneRows,
  parseAgents,
  resolveTarget,
  selfLine,
  statusFits,
  GUESSED_SINCE,
  QUIET_MS,
  type Agent,
} from './fleet'
import { decide, parsePolicy, payloadHash, type Policy } from './policy'

// --- policy --------------------------------------------------------------------------------

const POLICY: Policy = {
  mode: 'dispatcher',
  actions: { start: 'confirm', send: 'confirm', handoff: 'confirm', rename: 'confirm', stop: 'confirm', migrate: 'confirm' },
  alwaysConfirm: ['prod', 'stop'],
  prodPatterns: ['kubectl', 'gcloud', 'helm', 'docker push', 'terraform apply', 'deploy', 'production', '\\bprod\\b', 'som-prod'],
}
const target = (name: string, payload = '') => ({ name, payload })

test('dispatcher confirms every action; prod payloads are labelled', () => {
  expect(decide(POLICY, 'send', target('test-a', 'run the tests'))).toEqual({ verdict: 'confirm', isProd: false, reason: 'policy confirms send' })
  expect(decide(POLICY, 'send', target('test-a', 'kubectl rollout restart')).isProd).toBe(true)
  expect(decide(POLICY, 'send', target('OOM on som-prod', 'check it')).isProd).toBe(true)
  expect(decide(POLICY, 'send', target('test-a', 'reproduce it')).isProd).toBe(false)
})

test('orchestrator auto-runs, but stop and prod stay confirmed', () => {
  const auto: Policy = { ...POLICY, mode: 'orchestrator', actions: { send: 'auto', stop: 'auto', start: 'auto' } }
  expect(decide(auto, 'send', target('test-a', 'run tests')).verdict).toBe('auto')
  expect(decide(auto, 'stop', target('test-a')).verdict).toBe('confirm')
  expect(decide(auto, 'send', target('test-a', 'helm upgrade')).verdict).toBe('confirm')
  expect(decide(auto, 'rename', target('test-a')).verdict).toBe('confirm') // unset → confirm
  expect(decide({ ...auto, actions: { send: 'deny' } }, 'send', target('test-a')).verdict).toBe('deny')
})

test('a missing or invalid policy confirms everything; targetPattern denies outsiders', () => {
  expect(decide('policy.json is not valid JSON', 'send', target('x')).verdict).toBe('confirm')
  const sandbox: Policy = { ...POLICY, actions: { send: 'auto' }, alwaysConfirm: [], targetPattern: '^test-' }
  expect(decide(sandbox, 'send', target('Jen request')).verdict).toBe('deny')
  expect(decide(sandbox, 'send', target('test-a')).verdict).toBe('auto')
})

test('policy.json is validated', () => {
  expect(parsePolicy('{')).toBe('policy.json is not valid JSON')
  expect(parsePolicy(JSON.stringify({ ...POLICY, mode: 'yolo' }))).toBe('mode must be dispatcher or orchestrator')
  expect(parsePolicy(JSON.stringify({ ...POLICY, actions: { nuke: 'auto' } }))).toBe('unknown action: nuke')
  expect(parsePolicy(JSON.stringify({ ...POLICY, prodPatterns: ['('] }))).toBe('prodPatterns: not a valid pattern: (')
  expect(parsePolicy(JSON.stringify(POLICY))).toEqual(POLICY)
})

test('payload hash is stable, hex, and differs by text', () => {
  expect(payloadHash('abc')).toBe(payloadHash('abc'))
  expect(payloadHash('abc')).toMatch(/^[0-9a-f]{16}$/)
  expect(payloadHash('abc')).not.toBe(payloadHash('abd'))
})

// --- fleet view ----------------------------------------------------------------------------

const NOW = Date.parse('2026-12-07T22:00:00Z')
const AGENTS_JSON = JSON.stringify([
  { id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'test-a', kind: 'background', state: 'blocked', status: 'idle', pid: 1, cwd: '/s/plain', startedAt: NOW - 60_000 },
  { sessionId: 'bbbb2222-x', name: 'Jen request', kind: 'interactive', status: 'idle', pid: 5, cwd: '/s/redcap', startedAt: NOW - 9 * 86_400_000 },
  { id: 'cccc3333', sessionId: 'cccc3333-x', name: 'test-c', kind: 'background', state: 'working', status: 'busy', pid: 3, cwd: '/s/plain', startedAt: NOW },
  { id: 'brai0000', sessionId: 'brain-x', name: 'brain', kind: 'background', state: 'working', status: 'busy', pid: 9, cwd: '/brain', startedAt: NOW },
  { name: 'no id' },
])
const agents: Agent[] = parseAgents(AGENTS_JSON)
const cardFor = (sessionId: string, patch: Partial<Card> = {}): Card => ({
  ...newCard(sessionId, 'background', { cwd: '/s/plain', repoRoot: null, branch: null, worktree: null }, '2026-12-07T21:00:00Z'),
  ...patch,
})

test('agents JSON of both kinds parses; rows without a session id are dropped', () => {
  expect(agents.map(a => [a.shortId, a.kind, a.state])).toEqual([
    ['aaaa1111', 'background', 'blocked'],
    ['bbbb2222', 'interactive', 'idle'],
    ['cccc3333', 'background', 'working'],
    ['brai0000', 'background', 'working'],
  ])
  expect(parseAgents('not json')).toEqual([])
})

test('the join leaves out the brain, uses renames, and treats a cardless blocked session as needing you', () => {
  const cards = [cardFor('cccc3333-x', { title: 'Card title', activity: 'busy', state: 'Running tests' })]
  const rows = joinFleet(cards, agents, { 'bbbb2222-x': 'Jen survey queue' }, 'brain-x')
  expect(rows.map(r => r.name)).toEqual(['test-a', 'Jen survey queue', 'test-c'])
  expect(rows[0]?.needsMe?.reason).toBe('permission')
  expect(rows[2]?.card?.state).toBe('Running tests')
})

test("an auto name (folder + 2 hex) gives way to the session's own card title; a real name stays", () => {
  expect(isAutoName('redcap-deploy-gcp-8e', '/u/php/redcap-deploy-gcp')).toBe(true)
  expect(isAutoName('redca-7d', '/u/DataGripProjects/REDCa')).toBe(true)
  expect(isAutoName('Jen request', '/u/php/redcap')).toBe(false)
  expect(isAutoName('fix-oom-2a', '/u/php/redcap-deploy-gcp')).toBe(false)
  const auto: Agent = { sessionId: 's1', shortId: 's1', name: 'redcap-deploy-gcp-8e', kind: 'interactive', state: 'idle', isLive: true, cwd: '/u/php/redcap-deploy-gcp', startedAt: NOW }
  const titled = cardFor('s1', { title: 'OOM restarts', source: 'self' })
  expect(joinFleet([titled], [auto], {}, 'brain-x')[0]?.name).toBe('OOM restarts')
  expect(joinFleet([{ ...titled, source: 'fallback' }], [auto], {}, 'brain-x')[0]?.name).toBe('redcap-deploy-gcp-8e')
  expect(joinFleet([titled], [{ ...auto, name: 'Jen request' }], {}, 'brain-x')[0]?.name).toBe('Jen request')
  expect(joinFleet([titled], [auto], { s1: 'Mine' }, 'brain-x')[0]?.name).toBe('Mine')
})

test('targets resolve only by exact id or name; ambiguity is refused with candidates', () => {
  const rows = joinFleet([], agents, {}, 'brain-x')
  expect('row' in resolveTarget(rows, 'test-a')).toBe(true)
  expect('row' in resolveTarget(rows, 'cccc3333')).toBe(true)
  expect('row' in resolveTarget(rows, 'JEN REQUEST')).toBe(true)
  const near = resolveTarget(rows, 'test')
  expect('error' in near && near.error).toContain('Did you mean')
  const twins = joinFleet([], [...agents, { ...agents[0]!, sessionId: 'dddd-x', shortId: 'dddd4444' }], {}, 'brain-x')
  const amb = resolveTarget(twins, 'test-a')
  expect('error' in amb && amb.error).toContain('matches 2 sessions')
  expect('error' in resolveTarget(rows, 'nothing like it')).toBe(true)
})

test('the digest lists needs-you first with wait, then working, idle and the idle-7d+ line', () => {
  const cards = [
    cardFor('aaaa1111-x', { title: 'OOM', needsMe: { reason: 'permission', since: '2026-12-07T21:48:00Z', tool: 'Bash' } }),
    cardFor('cccc3333-x', { activity: 'busy', state: 'Running tests' }),
  ]
  const text = digest(joinFleet(cards, agents, {}, 'brain-x'), NOW)
  expect(text).toBe(
    [
      'Fleet · 3 sessions · 1 needs you',
      '',
      'Needs you:',
      '  • test-a (permission: Bash, 12m) · plain',
      '',
      'Working:',
      '  • test-c — Running tests',
      'idle 7d+: 1 session (no action taken)',
    ].join('\n'),
  )
  expect(age(45_000)).toBe('<1m')
  expect(age(3 * 3_600_000)).toBe('3h')
  expect(age(3 * 86_400_000)).toBe('3d')
})

test('a stopped background session shows as stopped in the digest and pane', () => {
  const stopped = cardFor('cccc3333-x', { activity: 'ended', endedAt: '2026-12-07T21:00:00Z', endReason: 'other' })
  const rows = joinFleet([stopped], agents, {}, 'brain-x')
  expect(digest(rows, NOW)).toContain('test-c (stopped)')
  expect(paneRows(rows, 'status', NOW).find(r => r.name === 'test-c')?.status).toBe('stopped')
})

test('pane groups by status or by project folder', () => {
  const rows = joinFleet([cardFor('cccc3333-x', { activity: 'busy' })], agents, {}, 'brain-x')
  expect(groupRows(rows, 'status').map(g => [g.label, g.rows.length])).toEqual([['Needs you', 1], ['Working', 1], ['Idle', 1]])
  expect(groupRows(rows, 'project').map(g => g.label)).toEqual(['plain', 'redcap'])
})

test('GC: a /clear card goes at once, a closed window stays a week, a known session always stays', () => {
  const cards = [
    cardFor('aaaa1111-x', { activity: 'ended', endedAt: '2026-11-01T00:00:00Z', endReason: 'other' }), // known: stays
    cardFor('cleared', { activity: 'ended', endedAt: '2026-12-07T21:59:00Z', endReason: 'clear' }), // goes now
    cardFor('closed-window', { activity: 'ended', endedAt: '2026-12-07T21:00:00Z', endReason: 'exit' }), // stays: migration
    cardFor('closed-long-ago', { activity: 'ended', endedAt: '2026-11-20T00:00:00Z', endReason: 'exit' }), // 17d: goes
    cardFor('quiet', { updatedAt: '2026-11-20T00:00:00Z' }), // unknown + quiet 17d: goes
    cardFor('fresh', { updatedAt: '2026-12-07T21:00:00Z' }), // unknown but fresh: stays
  ]
  expect(gcKeys(cards, agents, NOW)).toEqual(['card:cleared', 'card:closed-long-ago', 'card:quiet'])
})

test('a needs line says why: the tool for a permission, and what it last said, for every reason', () => {
  const rows = joinFleet(
    [
      cardFor('aaaa1111-x', { needsMe: { reason: 'finished', since: '2026-12-07T21:48:00Z' }, state: 'Cloud Armor rule rolled out to staging' }),
      cardFor('cccc3333-x', { needsMe: { reason: 'question', since: '2026-12-07T21:58:00Z' }, state: 'Found the bad schedule.' }),
    ],
    agents,
    {},
    'brain-x',
  )
  const byId = (id: string) => rows.find(r => r.sessionId === id)!
  expect(needsLine(byId('aaaa1111-x'), NOW)).toBe('test-a (done, 12m) · plain — Cloud Armor rule rolled out to staging')
  expect(needsLine(byId('cccc3333-x'), NOW)).toBe('test-c (question, 2m) · plain — Found the bad schedule.')
  // In the pane, a session that needs you leads its detail line with what it said.
  const pane = paneRows(rows, 'status', NOW)
  expect(pane.find(r => r.sessionId === 'aaaa1111-x')?.line).toBe('Cloud Armor rule rolled out to staging · plain')
})

test('a finish is Review, apart from the asks; one marked seen needs nobody until it finishes again', () => {
  const cards = [
    cardFor('aaaa1111-x', { needsMe: { reason: 'permission', since: '2026-12-07T21:48:00Z', tool: 'Bash' } }),
    cardFor('cccc3333-x', { needsMe: { reason: 'finished', since: '2026-12-07T21:30:00Z' }, state: 'Log audit done: nothing blocked' }),
  ]
  const rows = joinFleet(cards, agents, {}, 'brain-x')
  expect(groupRows(rows, 'status').map(g => [g.label, g.rows.map(r => r.name)])).toEqual([
    ['Needs you', ['test-a']],
    ['Review', ['test-c']],
    ['Idle', ['Jen request']],
  ])
  expect(paneHeader(rows)).toBe('Fleet · 3 · 1 needs you · 1 to review')
  const text = digest(rows, NOW)
  expect(text.split('\n')[0]).toBe('Fleet · 3 sessions · 1 needs you · 1 to review')
  expect(text).toContain('Review:\n  • test-c (done, 30m) · plain — Log audit done: nothing blocked')
  const pane = paneRows(rows, 'status', NOW).find(r => r.sessionId === 'cccc3333-x')!
  expect([pane.status, pane.result]).toEqual(['done · 30m', 'Log audit done: nothing blocked'])
  // Seen: this finish (its since) no longer needs anyone; a later finish does again.
  const seen = { 'cccc3333-x': '2026-12-07T21:30:00Z' }
  const after = joinFleet(cards, agents, {}, 'brain-x', seen)
  expect(after.find(r => r.sessionId === 'cccc3333-x')?.needsMe).toBe(null)
  expect(paneHeader(after)).toBe('Fleet · 3 · 1 needs you')
  const again = [cards[0]!, { ...cards[1]!, needsMe: { reason: 'finished' as const, since: '2026-12-07T21:55:00Z' } }]
  expect(joinFleet(again, agents, {}, 'brain-x', seen).find(r => r.sessionId === 'cccc3333-x')?.needsMe?.reason).toBe('finished')
  // Seen applies to a finish only: a permission stays.
  expect(joinFleet(cards, agents, {}, 'brain-x', { 'aaaa1111-x': '2026-12-07T21:48:00Z' })[0]?.needsMe?.reason).toBe('permission')
})

test("the brain's own line shows a question, permission or error, never a finish", () => {
  const at = (needsMe: Card['needsMe']) => selfLine(cardFor('brain-x', { needsMe }), NOW)
  expect(at({ reason: 'question', since: '2026-12-07T21:58:00Z' })).toBe('This brain needs you (question, 2m): answer below.')
  expect(at({ reason: 'permission', since: '2026-12-07T21:59:30Z', tool: 'Bash' })).toBe(
    'This brain needs you (permission: Bash, <1m): see the dialog.',
  )
  expect(at({ reason: 'error', since: '2026-12-07T21:58:00Z' })).toContain('(error, 2m): see the chat.')
  expect(at({ reason: 'finished', since: '2026-12-07T21:58:00Z' })).toBe('')
  expect(at(null)).toBe('')
  expect(selfLine(null, NOW)).toBe('')
})

test('a background session is live only while its process runs: no pid and no status means stopped', () => {
  const parsed = parseAgents(
    JSON.stringify([
      { id: 'a', sessionId: 'a-x', name: 'a', cwd: '/s/plain', kind: 'background', state: 'working', status: 'busy', pid: 7 }, // live
      { id: 'b', sessionId: 'b-x', name: 'b', cwd: '/s/plain', kind: 'background', state: 'blocked', status: 'idle', pid: 8 }, // live, idle
      { id: 'c', sessionId: 'c-x', name: 'c', cwd: '/s/plain', kind: 'background', state: 'done' }, // idled out (seen: ee211aa1)
      { id: 'd', sessionId: 'd-x', name: 'd', cwd: '/s/plain', kind: 'background', state: 'blocked' }, // idled out while blocked
      { id: 'e', sessionId: 'e-x', name: 'e', cwd: '/s/plain', kind: 'background', state: 'stopped' }, // claude stop
      { sessionId: 'f-x', name: 'f', cwd: '/s/plain', kind: 'interactive', status: 'idle', pid: 4 }, // a window
    ]),
  )
  expect(parsed.map(a => [a.shortId, a.isLive])).toEqual([['a', true], ['b', true], ['c', false], ['d', false], ['e', false], ['f-x', true]])
  // Whatever its card says, a stopped one is stopped; a cardless blocked one is no permission wait once its process is gone.
  const rows = joinFleet([cardFor('c-x', { activity: 'idle' })], parsed, {}, 'brain-x')
  const by = (id: string) => rows.find(r => r.sessionId === id)!
  expect(by('c-x').activity).toBe('ended')
  expect(by('d-x').needsMe).toBe(null)
  expect(by('b-x').needsMe?.reason).toBe('permission')
  expect(digest(rows, NOW)).toContain('c (stopped)')
  expect(paneRows(rows, 'status', NOW).find(r => r.sessionId === 'c-x')).toMatchObject({ status: 'stopped', isStopped: true })
  // A finished one that then idled out stays to review, and says it is stopped.
  const done = joinFleet([cardFor('c-x', { needsMe: { reason: 'finished', since: '2026-12-07T21:30:00Z' } })], parsed, {}, 'brain-x')
  const row = done.find(r => r.sessionId === 'c-x')!
  expect(needsLine(row, NOW)).toBe('c (stopped) (done, 30m) · plain')
  // `stopped` is in its status (where clipping keeps it), not at the end of the detail line (where it went first).
  const pane = paneRows(done, 'status', NOW).find(r => r.sessionId === 'c-x')!
  expect(pane.statusFits).toEqual(['done · 30m · stopped', 'done · stopped', 'stopped'])
  expect(pane.line).not.toContain('stopped')
})

test('a question that says what it asks: in the needs line, the pane row and the preview, without the tool name', () => {
  const rows = joinFleet(
    [cardFor('aaaa1111-x', { needsMe: { reason: 'question', since: '2026-12-07T21:49:00Z', tool: 'AskUserQuestion', ask: 'Apply rule 1500 to prod (preview) and dev?' } })],
    agents,
    {},
    'brain-x',
  )
  const row = rows.find(r => r.sessionId === 'aaaa1111-x')!
  expect(needsLine(row, NOW)).toBe('test-a (question, 11m) · plain — Apply rule 1500 to prod (preview) and dev?')
  const pane = paneRows(rows, 'status', NOW).find(r => r.sessionId === 'aaaa1111-x')!
  expect(pane.status).toBe('question · 11m')
  expect(pane.line.startsWith('Apply rule 1500 to prod (preview) and dev?')).toBe(true)
  expect(pane.ask).toBe('Apply rule 1500 to prod (preview) and dev?')
  // Without the text (an older card, or a text question): as before.
  const plain = joinFleet([cardFor('aaaa1111-x', { needsMe: { reason: 'question', since: '2026-12-07T21:49:00Z', tool: 'AskUserQuestion' } })], agents, {}, 'brain-x')
  expect(paneRows(plain, 'status', NOW).find(r => r.sessionId === 'aaaa1111-x')?.status).toBe('question: AskUserQuestion · 11m')
})

test('a row says what it does first, then where, the folder only when it says something; ages from the activity', () => {
  const working = cardFor('cccc3333-x', {
    activity: 'busy', state: 'Running the migration tests', activitySince: '2026-12-07T21:48:00Z', updatedAt: '2026-12-07T21:59:00Z',
    where: { cwd: '/s/redcap', repoRoot: '/s/redcap', branch: 'upgrade-15.2', worktree: null },
  })
  const rows = joinFleet([working], agents, {}, 'brain-x')
  const c = paneRows(rows, 'status', NOW).find(r => r.sessionId === 'cccc3333-x')!
  // The time in the activity (12m), not since the card's last write (1m).
  expect(c.statusFits).toEqual(['working · 12m', '12m'])
  expect(c.detail).toEqual(['Running the migration tests', 'redcap', '⎇ upgrade-15.2'])
  expect(c.summary).toBe('Running the migration tests')
  expect(c.isQuiet).toBe(false)
  // Grouped by folder, the heading already says it.
  expect(paneRows(rows, 'project', NOW).find(r => r.sessionId === 'cccc3333-x')!.detail).toEqual(['Running the migration tests', '⎇ upgrade-15.2'])
  // A folder equal to the name says nothing.
  const named = joinFleet([working], agents, { 'cccc3333-x': 'redcap' }, 'brain-x')
  expect(paneRows(named, 'status', NOW).find(r => r.sessionId === 'cccc3333-x')!.detail).not.toContain('redcap')
  // Working 40 minutes with no card write: quiet, maybe stuck.
  const stuck = joinFleet([{ ...working, updatedAt: new Date(NOW - QUIET_MS - 60_000).toISOString() }], agents, {}, 'brain-x')
  expect(paneRows(stuck, 'status', NOW).find(r => r.sessionId === 'cccc3333-x')!.isQuiet).toBe(true)
})

test("a status's wordings drop the tool, then the word, never the wait; a cardless block shows no made-up wait", () => {
  const waiting = cardFor('aaaa1111-x', { needsMe: { reason: 'permission', since: '2026-12-07T21:48:00Z', tool: 'Bash' } })
  const rows = joinFleet([waiting], agents, {}, 'brain-x')
  expect(statusFits(rows.find(r => r.sessionId === 'aaaa1111-x')!, NOW)).toEqual(['permission: Bash · 12m', 'permission · 12m', '12m'])
  // test-a without a card is blocked in agents --json: a guessed wait, last among the asks, with no time.
  const cardless = joinFleet([], agents, {}, 'brain-x').find(r => r.sessionId === 'aaaa1111-x')!
  expect(cardless.isGuessedWait).toBe(true)
  expect(cardless.needsMe?.since).toBe(GUESSED_SINCE)
  expect(statusFits(cardless, NOW)).toEqual(['waiting? · no card', 'waiting?'])
  // A raw agents word becomes the pane's: busy is working.
  const raw = joinFleet([], parseAgents(JSON.stringify([{ id: 'x1', sessionId: 'x1-x', name: 'x', kind: 'interactive', status: 'done', pid: 1, cwd: '/s/x', startedAt: NOW }])), {}, 'brain-x')
  expect(statusFits(raw[0]!, NOW)).toEqual(['idle'])
})

test('the target "name" (id) a pane button fills resolves by the id, even when two sessions share the name', () => {
  const twins = joinFleet([], parseAgents(JSON.stringify([
    { id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'redcap', kind: 'background', state: 'idle', status: 'idle', pid: 1, cwd: '/s/a', startedAt: NOW },
    { id: 'bbbb2222', sessionId: 'bbbb2222-x', name: 'redcap', kind: 'background', state: 'idle', status: 'idle', pid: 2, cwd: '/s/b', startedAt: NOW },
  ])), {}, 'brain-x')
  expect('error' in resolveTarget(twins, 'redcap')).toBe(true) // the name alone is ambiguous
  const hit = resolveTarget(twins, '"redcap" (bbbb2222)'.replace(/"/g, ''))
  expect('row' in hit && hit.row.sessionId).toBe('bbbb2222-x')
  const quoted = resolveTarget(twins, 'redcap (aaaa1111)')
  expect('row' in quoted && quoted.row.sessionId).toBe('aaaa1111-x')
})
