import { expect, test } from 'claude-code/testing'

import type { Card } from '../types'
import {
  applyFallback,
  applyPrompt,
  applySelfReport,
  applyState,
  applyTurnComplete,
  askSummary,
  ASK_HIDDEN,
  cardAfterClear,
  cellWidth,
  clip,
  compareForDigest,
  firstProseLine,
  isNoticePrompt,
  isPeerPrompt,
  displayName,
  endsWithQuestion,
  endCard,
  ledgerOpenCount,
  newCard,
  notification,
  parseSelfReport,
  shouldNotify,
  stripEnvelope,
} from './card'
import { findSensitive, HIDDEN } from './privacy'

const T0 = '2026-12-07T21:00:00.000Z'
const T1 = '2026-12-07T21:05:00.000Z'
const WHERE = { cwd: '/Users/me/php/redcap-deploy-gcp', repoRoot: '/Users/me/php/redcap-deploy-gcp', branch: 'main', worktree: null }
const fresh = (kind: Card['kind'] = 'background'): Card => newCard('sid-1', kind, WHERE, T0)

// --- privacy -------------------------------------------------------------------------------

test('work descriptions with requester names, PIDs, tickets and times pass', () => {
  for (const text of [
    'Investigate OOM restarts on som-prod pods',
    'Jen request: survey queue for PID 279',
    'REDCAP-1234 hotfix, commit 871d6ac pushed',
    'Raised memory limit in values-prod.yaml at 1796683917 (epoch)',
    'Timestamp 1796683917748 in the log',
    'Upgrade REDCap 14.5.2 to 15.0.1 on 2026-12-07',
  ]) {
    expect(findSensitive(text)).toEqual([])
  }
})

test('PHI-shaped values and secrets are found by kind', () => {
  expect(findSensitive('patient 123-45-6789 called')).toEqual(['ssn'])
  expect(findSensitive('email jane.doe@example.org about it')).toEqual(['email'])
  expect(findSensitive('call (650) 555-0134 tomorrow')).toEqual(['phone'])
  expect(findSensitive('fix DOB field for record 7')).toEqual(['dob'])
  expect(findSensitive('MRN lookup broken')).toEqual(['mrn'])
  expect(findSensitive('record 48213377 is wrong')).toEqual(['long-number'])
  expect(findSensitive('token ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8')).toEqual(['github-token'])
})

// --- self report ---------------------------------------------------------------------------

test('a self report is clipped and marks the card self-reported', () => {
  const report = parseSelfReport({
    title: 'OOM restarts on som-prod pods, memory limits and the rollout',
    topic: 'Investigate OOM restarts',
    state: 'Raised memory limit; checking rollout',
    who: 'Jen',
    ticket: 'REDCAP-1234',
    pids: [279, 279],
  })
  if (typeof report === 'string') throw new Error(report)
  expect(report.title.length).toBe(40)
  expect(report.title.endsWith('…')).toBe(true)
  expect(report.pids).toEqual([279])
  const card = applySelfReport(fresh(), report, T1)
  expect(card.source).toBe('self')
  expect(card.selfReportedAt).toBe(T1)
  expect(card.who).toBe('Jen')
})

test('a self report missing fields or holding PHI is refused without echoing the value', () => {
  expect(parseSelfReport({ title: 'x' })).toBe('card needs title, topic and state')
  const refused = parseSelfReport({ title: 'Fix', topic: 'Email jane.doe@example.org', state: 'ok' })
  expect(typeof refused).toBe('string')
  expect(String(refused)).toContain('topic looks like it holds email')
  expect(String(refused)).not.toContain('jane')
  expect(parseSelfReport({ title: 'a', topic: 'b', state: 'c', pids: ['279'] })).toBe('pids must be a list of REDCap project ids')
})

// --- fallback ------------------------------------------------------------------------------

test('the fallback card takes the prompt and first reply line, envelope stripped', () => {
  const prompt =
    '<cross-session-message from="uds:/tmp/x.sock" from-name="brain" from-mode="prompting">\nCheck the OOM restarts\n</cross-session-message>'
  const card = applyFallback(fresh(), { prompt, reply: '\nLooking at the pod events now.\nMore.' }, T1)
  expect(card.title).toBe('Check the OOM restarts')
  expect(card.state).toBe('Looking at the pod events now.')
  expect(card.source).toBe('fallback')
})

test('the fallback never stores sensitive text, and never overrides a self report', () => {
  const hidden = applyFallback(fresh(), { prompt: 'look up MRN 12345678 for me' }, T1)
  expect(hidden.title).toBe(HIDDEN)
  expect(hidden.topic).toBe(HIDDEN)
  // A value the clip would cut in half is still caught: the whole text is judged.
  const long = applyFallback(fresh(), { prompt: 'please check the account of the participant 123-45-6789 today' }, T1)
  expect(long.title).toBe(HIDDEN)
  expect(applyFallback(fresh(), { reply: 'Found MRN on line 3' }, T1).state).toBe(HIDDEN)
  const report = parseSelfReport({ title: 'Mine', topic: 'Mine', state: 'Mine' })
  if (typeof report === 'string') throw new Error(report)
  const self = applySelfReport(fresh(), report, T0)
  expect(applyFallback(self, { prompt: 'something else' }, T1).title).toBe('Mine')
  expect(applyFallback(fresh(), { prompt: '/clear' }, T1).title).toBe('')
})

test('the fallback state skips code fences and markup to the first prose line', () => {
  expect(firstProseLine('```text\nsecret block\n```\n## Plan\n**Raised** the `memory` limit.')).toBe('Plan')
  expect(firstProseLine('---\n| a | b |\n> Checking the rollout now')).toBe('Checking the rollout now')
  expect(firstProseLine('```\nonly code\n```')).toBe('')
})

test("a peer's message does not retitle a session that has a title", () => {
  const titled = applyFallback(fresh(), { prompt: 'Fix the OOM restarts' }, T0)
  const peer = '<cross-session-message from="uds:x" from-name="brain">\nThe fleet brain asks for a hand-off brief'
  expect(applyFallback(titled, { prompt: peer }, T1).title).toBe('Fix the OOM restarts')
  expect(applyFallback(fresh(), { prompt: peer }, T1).title).toBe('The fleet brain asks for a hand-off bri…')
})

test('envelopes, reminders and command tags are stripped', () => {
  expect(stripEnvelope('<system-reminder>x</system-reminder>hello')).toBe('hello')
  expect(stripEnvelope('<task-notification>\nplan-progress: its hook was skipped.\n</task-notification>\nhello')).toBe('hello')
  expect(stripEnvelope('<task-notification id="t1">cut off, never closed')).toBe('')
  expect(isNoticePrompt('  <task-notification>x</task-notification>')).toBe(true)
  expect(isNoticePrompt('fix the <task-notification> parser')).toBe(false) // the person's text, quoting the tag
  expect(stripEnvelope('fix the <task-notification> parser')).toBe('fix the <task-notification> parser')
  expect(clip('  a   b  ', 10)).toBe('a b')
})

// --- state ---------------------------------------------------------------------------------

test('waiting on a permission prompt is needs-me permission with the tool; busy clears it', () => {
  const waiting = applyState(fresh(), { status: 'waiting', waitingFor: 'permission prompt' }, 'Bash', T0)
  expect(waiting.needsMe).toEqual({ reason: 'permission', since: T0, tool: 'Bash' })
  expect(waiting.activity).toBe('waiting')
  // The same wait reported again keeps its start time.
  expect(applyState(waiting, { status: 'waiting', waitingFor: 'permission prompt' }, 'Bash', T1).needsMe?.since).toBe(T0)
  expect(applyState(waiting, { status: 'busy' }, undefined, T1).needsMe).toBe(null)
})

test('a dialog or input wait is a question; going idle from a wait clears it', () => {
  const q = applyState(fresh(), { status: 'waiting', waitingFor: 'dialog open' }, undefined, T0)
  expect(q.needsMe?.reason).toBe('question')
  expect(applyState(q, { status: 'idle' }, undefined, T1).needsMe).toBe(null)
})

test('a finished turn stays needs-me through idle until a prompt arrives', () => {
  const done = applyTurnComplete(applyState(fresh(), { status: 'busy' }, undefined, T0), 'answer', T1)
  expect(done.needsMe?.reason).toBe('finished')
  const idle = applyState(done, { status: 'idle' }, undefined, T1)
  expect(idle.needsMe?.reason).toBe('finished')
  expect(applyPrompt(idle, T1).needsMe).toBe(null)
  expect(applyTurnComplete(fresh(), 'error', T1).needsMe?.reason).toBe('error')
  expect(applyTurnComplete(fresh(), 'aborted', T1).needsMe).toBe(null)
})

test('ending keeps the card, marked ended; /clear starts a fresh card in the same place', () => {
  const ended = endCard(applyTurnComplete(fresh(), 'answer', T0), T1, 'exit')
  expect(ended.activity).toBe('ended')
  expect(ended.endedAt).toBe(T1)
  expect(ended.needsMe).toBe(null)
  expect(ended.endReason).toBe('exit')
  const cleared = cardAfterClear({ ...fresh(), title: 'Old', source: 'self', ledgerOpen: 2 }, 'sid-2', T1)
  expect(cleared.sessionId).toBe('sid-2')
  expect(cleared.title).toBe('')
  expect(cleared.source).toBe('fallback')
  expect(cleared.where).toEqual(WHERE)
  expect(cleared.ledgerOpen).toBe(2)
})

// --- notifications -------------------------------------------------------------------------

test('a banner fires once per new reason, debounced', () => {
  const perm = { reason: 'permission' as const, since: T0, tool: 'Bash' }
  const fin = { reason: 'finished' as const, since: T0 }
  expect(shouldNotify(null, perm, null, 0)).toBe(true)
  expect(shouldNotify(perm, perm, null, 0)).toBe(false)
  expect(shouldNotify(perm, fin, null, 0)).toBe(true)
  expect(shouldNotify(null, perm, { reason: 'permission', at: 0 }, 10_000)).toBe(false)
  expect(shouldNotify(null, perm, { reason: 'permission', at: 0 }, 31_000)).toBe(true)
  expect(shouldNotify(perm, null, null, 0)).toBe(false)
})

test('finished is only for delegated work: background, or a turn a peer started', () => {
  expect(applyTurnComplete(fresh('interactive'), 'answer', T1).needsMe).toBe(null)
  expect(applyTurnComplete(fresh('interactive'), 'answer', T1, true).needsMe?.reason).toBe('finished')
  expect(applyTurnComplete(fresh('background'), 'answer', T1).needsMe?.reason).toBe('finished')
  expect(applyTurnComplete(fresh('interactive'), 'error', T1).needsMe?.reason).toBe('error')
  expect(isPeerPrompt('<cross-session-message from="x">\nhi')).toBe(true)
  expect(isPeerPrompt('hi <cross-session-message>')).toBe(false)
})

test('a reply ends with a question only when its last prose paragraph does', () => {
  expect(endsWithQuestion("I haven't opened NOTE.txt. Should I rename it?")).toBe(true)
  expect(endsWithQuestion('Done.\n\nWant me to open a PR?\n')).toBe(true)
  expect(endsWithQuestion('Two options:\n- A\n- B\n\n**Which one do you want?**')).toBe(true)
  expect(endsWithQuestion('Should I apply it? (y/n)?')).toBe(true)
  expect(endsWithQuestion('Should I apply this?\n\n```diff\n- a\n+ b\n```')).toBe(true) // asks about the code below
  // Not questions to the person:
  expect(endsWithQuestion('Is it the cache? It was: fixed and tested.')).toBe(false)
  expect(endsWithQuestion('Why did it fail?\n\nThe pod ran out of memory. Raised the limit.')).toBe(false)
  expect(endsWithQuestion('Ran it:\n```\nrm -i old?\n```')).toBe(false)
  expect(endsWithQuestion('Use `x ?? y`')).toBe(false)
  expect(endsWithQuestion('Logged in at https://example.org/a?b=1')).toBe(false)
  expect(endsWithQuestion('Done.\n\n> did you mean this?')).toBe(false)
  expect(endsWithQuestion('')).toBe(false)
  expect(endsWithQuestion(undefined)).toBe(false)
})

test('a turn that ends asking the person is a question, in any session, and survives the idle that follows', () => {
  for (const kind of ['background', 'interactive'] as const) {
    const busy = applyState(fresh(kind), { status: 'busy' }, undefined, T0)
    const asked = applyTurnComplete(busy, 'answer', T1, false, true)
    expect(asked.needsMe).toEqual({ reason: 'question', since: T1 })
    // turn.complete comes just before session.state idle (sandbox/out probe logs): the question stays.
    expect(applyState(asked, { status: 'idle' }, undefined, T1).needsMe?.reason).toBe('question')
    expect(applyPrompt(asked, T1).needsMe).toBe(null) // answered
  }
  // A dialog's question still clears when its wait ends.
  const dialog = applyState(fresh(), { status: 'waiting', waitingFor: 'dialog open' }, undefined, T0)
  expect(applyState(dialog, { status: 'idle' }, undefined, T1).needsMe).toBe(null)
  // An error or abort wins over the text.
  expect(applyTurnComplete(fresh(), 'error', T1, false, true).needsMe?.reason).toBe('error')
  expect(applyTurnComplete(fresh(), 'aborted', T1, false, true).needsMe).toBe(null)
  // A question asked again keeps its first time, so the wait shows how long it has waited.
  const again = applyTurnComplete({ ...fresh(), needsMe: { reason: 'question', since: T0 } }, 'answer', T1, false, true)
  expect(again.needsMe?.since).toBe(T0)
})

test("a peer's turn keeps an asked question; a dialog answered in a peer's turn still clears", () => {
  const asked = applyTurnComplete(applyState(fresh(), { status: 'busy' }, undefined, T0), 'answer', T0, false, true)
  expect(applyPrompt(asked, T1, true).needsMe?.reason).toBe('question') // a peer wrote
  expect(applyPrompt(asked, T1).needsMe).toBe(null) // the person wrote
  const busy = applyState(asked, { status: 'busy' }, undefined, T1, true)
  expect(busy.needsMe?.reason).toBe('question')
  expect(applyTurnComplete(busy, 'answer', T1, true).needsMe?.reason).toBe('question') // not "finished"
  expect(applyTurnComplete(busy, 'error', T1, true).needsMe?.reason).toBe('error')
  // A dialog is a live wait: when it ends in busy, it was answered, peer turn or not.
  const dialog = applyState(fresh(), { status: 'waiting', waitingFor: 'dialog open' }, undefined, T0, true)
  expect(applyState(dialog, { status: 'busy' }, undefined, T1, true).needsMe).toBe(null)
})

test("a self-reported card takes the final answer's first substantive line as its result; title and topic stay", () => {
  const report = parseSelfReport({ title: 'r2p2 Cloud Armor rollout', topic: 'Cloud Armor', state: 'Policy + LB built; waiting on DNS owner' })
  if (typeof report === 'string') throw new Error(report)
  const self = applySelfReport(fresh(), report, T0)
  const done = applyFallback(self, { reply: 'Summary:\n\nLog audit done: no blocked legit traffic in 24h, 3 bot IPs denied.\n\nDetails…' }, T1)
  expect(done.state).toBe('Log audit done: no blocked legit traffic in 24h, 3 bot IPs denied.')
  expect(done.title).toBe('r2p2 Cloud Armor rollout')
  expect(done.topic).toBe('Cloud Armor')
  expect(applyFallback(self, { reply: 'Done.' }, T1).state).toBe('Policy + LB built; waiting on DNS owner') // says less
  expect(applyFallback(self, { reply: 'Checked the record for MRN 12345678 and fixed it.' }, T1).state).toBe(HIDDEN)
  expect(applyFallback(self, { prompt: 'next thing' }, T1).state).toBe('Policy + LB built; waiting on DNS owner')
})

test('banner text names the session and reason, folder when untitled', () => {
  expect(notification(fresh(), { reason: 'permission', since: T0, tool: 'Bash' })).toEqual({
    title: 'redcap-deploy-gcp',
    text: 'needs permission (Bash)',
  })
  expect(displayName({ ...fresh(), title: 'OOM restarts' })).toBe('OOM restarts')
})

// --- ordering and ledger -------------------------------------------------------------------

test('digest order: permission, question, error, finished, busy, idle, ended; longest wait first', () => {
  const at = (since: string) => ({ since })
  const cards: Card[] = [
    { ...fresh(), sessionId: 'idle', activity: 'idle' },
    { ...fresh(), sessionId: 'ended', activity: 'ended' },
    { ...fresh(), sessionId: 'fin', needsMe: { reason: 'finished', ...at(T0) } },
    { ...fresh(), sessionId: 'perm-new', needsMe: { reason: 'permission', ...at(T1) } },
    { ...fresh(), sessionId: 'busy', activity: 'busy' },
    { ...fresh(), sessionId: 'perm-old', needsMe: { reason: 'permission', ...at(T0) } },
    { ...fresh(), sessionId: 'q', needsMe: { reason: 'question', ...at(T0) } },
  ]
  expect(cards.sort(compareForDigest).map(c => c.sessionId)).toEqual([
    'perm-old', 'perm-new', 'q', 'fin', 'busy', 'idle', 'ended',
  ])
})

test('open ledger items exclude verified and dropped', () => {
  expect(ledgerOpenCount([{ stage: 'pushed' }, { stage: 'verified-prod' }, { stage: 'dropped' }, { stage: 'changed' }])).toBe(2)
  expect(ledgerOpenCount(undefined)).toBe(0)
})

test('what a question dialog asks: the first question, its options when they fit, more questions counted, PHI hidden', () => {
  const q = (question: string, labels: string[] = []) => ({ question, header: 'x', options: labels.map(label => ({ label, description: 'never stored' })) })
  expect(askSummary({ questions: [q('Apply rule 1500 to prod (preview) and dev?', ['Apply both', 'Dev only', 'Cancel'])] })).toBe(
    'Apply rule 1500 to prod (preview) and dev? [Apply both / Dev only / Cancel]',
  )
  expect(askSummary({ questions: [q('Which one?', ['A', 'B']), q('And then?'), q('Last?')] })).toBe('Which one? [A / B] (+2 more)')
  // Long options are left out rather than cut; a long question is clipped to 120.
  expect(askSummary({ questions: [q('Pick?', ['x'.repeat(24), 'y'.repeat(24), 'z'.repeat(24)])] })).toBe('Pick?')
  expect(askSummary({ questions: [q('w '.repeat(100))] })?.length).toBeLessThanOrEqual(120)
  // The check runs over every question and label: PHI anywhere hides it all.
  expect(askSummary({ questions: [q('Update the record for MRN 12345678?', ['Yes'])] })).toBe(ASK_HIDDEN)
  expect(askSummary({ questions: [q('Proceed?'), q('Call 650-555-0134 first?')] })).toBe(ASK_HIDDEN)
  expect(askSummary({ questions: [] })).toBeUndefined()
  expect(askSummary({})).toBeUndefined()
  // Descriptions are never part of it.
  expect(askSummary({ questions: [q('Go?', ['Yes'])] })).not.toContain('never stored')
})

test('a question wait carries what it asks; an answer or a dismissal clears it; a permission never carries it', () => {
  const asked = applyState(fresh(), { status: 'waiting', waitingFor: 'dialog open' }, 'AskUserQuestion', T0, false, 'Apply both? [Yes / No]')
  expect(asked.needsMe).toEqual({ reason: 'question', since: T0, tool: 'AskUserQuestion', ask: 'Apply both? [Yes / No]' })
  expect(applyState(asked, { status: 'busy' }, undefined, T1).needsMe).toBe(null) // answered
  expect(applyState(asked, { status: 'idle' }, undefined, T1).needsMe).toBe(null) // dismissed
  // A second dialog in the same wait: the new text, the first wait's time.
  expect(applyState(asked, { status: 'waiting', waitingFor: 'dialog open' }, 'AskUserQuestion', T1, false, 'Then?').needsMe).toEqual({
    reason: 'question', since: T0, tool: 'AskUserQuestion', ask: 'Then?',
  })
  const perm = applyState(fresh(), { status: 'waiting', waitingFor: 'permission prompt' }, 'Bash', T0, false, 'ignored')
  expect(perm.needsMe?.ask).toBeUndefined()
})

test("within working and idle the order is by start, so a card's writes don't move its row", () => {
  const older = { ...fresh(), sessionId: 'older', activity: 'busy' as const, startedAt: '2026-12-07T20:00:00Z', updatedAt: '2026-12-07T21:59:00Z' }
  const newer = { ...fresh(), sessionId: 'newer', activity: 'busy' as const, startedAt: '2026-12-07T21:00:00Z', updatedAt: '2026-12-07T21:00:30Z' }
  // The older one wrote its card last; it still comes first, as it did before the write.
  expect([newer, older].sort(compareForDigest).map(c => c.sessionId)).toEqual(['older', 'newer'])
  // Same start: by id, never by the last write.
  const twin = { ...newer, sessionId: 'a-twin', updatedAt: '2026-12-07T21:59:59Z' }
  expect([newer, twin].sort(compareForDigest).map(c => c.sessionId)).toEqual(['a-twin', 'newer'])
})

test('clip never splits a grapheme and counts wide cells; the activity clock moves only when the activity does', () => {
  expect(clip('Deploy 🚀 prod', 9)).toBe('Deploy…') // no lone surrogate
  expect(cellWidth('會議記錄')).toBe(8)
  expect(cellWidth(clip('會議記錄會議記錄會議記錄', 10))).toBeLessThanOrEqual(10)
  expect(clip('plain text', 20)).toBe('plain text')
  const card = { ...fresh(), activity: 'idle' as const }
  const busy = applyState(card, { status: 'busy' } as never, undefined, '2026-12-07T21:00:00Z')
  expect(busy.activitySince).toBe('2026-12-07T21:00:00Z')
  const still = applyState(busy, { status: 'busy' } as never, 'Bash', '2026-12-07T21:30:00Z')
  expect(still.activitySince).toBe('2026-12-07T21:00:00Z') // another write, same activity
  expect(applyState(still, { status: 'idle' } as never, undefined, '2026-12-07T21:40:00Z').activitySince).toBe('2026-12-07T21:40:00Z')
})
