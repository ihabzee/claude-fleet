// fleet: every session keeps a card in the shared store for the brain to read (SPEC §4.1, DECISIONS.md).
// Only native events are used: this environment skips user mods' classic.* and prompt.compose hooks (S7).
import type { EngineInterface, Register } from 'claude-code'

import type { Card, NeedsMe, NeedsReason, Where } from '../types'
import {
  applyAttach,
  applyFallback,
  applyPrompt,
  applySelfReport,
  applyState,
  applyTurnComplete,
  askSummary,
  endsWithQuestion,
  cardAfterClear,
  endCard,
  isNoticePrompt,
  isPeerPrompt,
  ledgerOpenCount,
  newCard,
  notification,
  parseSelfReport,
  shouldNotify,
  stripEnvelope,
} from './card'
import { brainAttach, brainContext, brainRow, brainPromptSubmit, brainStart, brainToolCall, brainTurnComplete, brainTurnStart, isBrain, registerBrain } from './brain-hooks'

export const TOOL = 'mcp__fleet__card'
export const cardKey = (sessionId: string): string => `card:${sessionId}`

const TOOL_DESCRIPTION = [
  "Your session's card for the fleet brain, which shows the person all their Claude sessions at once.",
  'Call it once you know what this session is about, and again only when the topic or state changes',
  '(a new task, a milestone, now blocked or done), not every turn.',
  "title: a short name for the session's work (max 40 chars, e.g. 'OOM restarts on som-prod').",
  'topic: one line on the task. state: one line on where it stands now.',
  "who / ticket / pids: the requester's first name, a ticket key, REDCap project ids, when known.",
  'Never put PHI, record values, participant names or contact details, or secrets in any field:',
  'the card is shown outside this session. A refusal says which field to rewrite.',
].join(' ')

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short session name, max 40 chars' },
    topic: { type: 'string', description: 'One line: the task' },
    state: { type: 'string', description: 'One line: where it stands now' },
    who: { type: 'string', description: "Requester's first name, if any" },
    ticket: { type: 'string', description: 'Ticket key, if any' },
    pids: { type: 'array', items: { type: 'integer' }, description: 'REDCap project ids involved' },
  },
  required: ['title', 'topic', 'state'],
}

// A reminder rides on the prompt while the card is only a guess, or has not been updated for an hour.
const REMINDER =
  '[fleet] Update your session card (mcp__fleet__card) once you know the topic, and when the topic or state changes. No PHI or secrets.'
const STALE_MS = 60 * 60 * 1000

const ledgerItems = { plugin: 'fix-ledger', key: 'items' } as const

// Module state: rebuilt at a reload from the store at the next event.
let queue: Promise<unknown> = Promise.resolve()
let lastCard: Card | undefined
let lastNotified: { reason: NeedsReason; at: number } | null = null
/**
 * Whether a peer's message started each turn, by turn id, from `turn.start`'s own text. A message queued into a
 * running turn raises its `prompt.submit` before that turn's `turn.complete` (seen in the rig), so one session-wide
 * flag set at prompt.submit gave the running turn the queued message's origin. `nextTurnFromPeer`: the last prompt
 * that starts a turn of its own (no `turnId`), for a turn whose start this module didn't see (a reload mid-turn).
 */
const peerTurns = new Map<string, boolean>()
let runningTurn: string | null = null
let nextTurnFromPeer = false
const isTurnFromPeer = (turnId?: string): boolean => {
  const id = turnId ?? runningTurn
  return (id === null ? undefined : peerTurns.get(id)) ?? nextTurnFromPeer
}
// Ids whose conversation was just cleared: /clear may keep the id, and its next card must start fresh.
const clearedIds = new Set<string>()
const toolsInFlight = new Map<string, string>()
/** What each question dialog in flight asks (askSummary), by tool_use_id: the wait it opens carries the latest. */
const asksInFlight = new Map<string, string>()

async function iso($: EngineInterface): Promise<string> {
  return new Date(await $.clock.now()).toISOString()
}

async function git($: EngineInterface, cwd: string, args: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null // untrusted background folder, or no git
  }
}

async function where($: EngineInterface): Promise<Where> {
  const cwd = await $.session.cwd()
  const top = await git($, cwd, ['rev-parse', '--show-toplevel'])
  if (top === null) return { cwd, repoRoot: null, branch: null, worktree: null }
  const [branch, gitDir, commonDir] = await Promise.all([
    git($, cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git($, cwd, ['rev-parse', '--absolute-git-dir']),
    git($, cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  ])
  const isLinked = gitDir !== null && commonDir !== null && gitDir !== commonDir
  return {
    cwd,
    repoRoot: isLinked && commonDir !== null ? commonDir.replace(/\/\.git$/, '') : top,
    branch,
    worktree: isLinked ? top : null,
  }
}

async function ledgerOpen($: EngineInterface): Promise<number> {
  try {
    return ledgerOpenCount((await $.state.get(ledgerItems)).value)
  } catch {
    return 0
  }
}

async function kind($: EngineInterface): Promise<Card['kind']> {
  return (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg' ? 'background' : 'interactive'
}

/** This conversation's card: stored, else carried over from the one before a /clear, else new. */
async function load($: EngineInterface): Promise<Card> {
  const id = await $.session.id()
  const stored = (await $.store.get(cardKey(id))) as Card | undefined
  const now = await iso($)
  if (stored?.v === 1 && clearedIds.delete(id)) return cardAfterClear(stored, id, now)
  if (stored?.v === 1) return stored
  if (lastCard !== undefined && lastCard.sessionId !== id) return cardAfterClear(lastCard, id, now)
  return newCard(id, await kind($), await where($), now)
}

async function save($: EngineInterface, card: Card): Promise<Card> {
  await $.store.set(cardKey(card.sessionId), card)
  lastCard = card
  return card
}

/** Read, change and write the card, one change at a time within this session. */
function change($: EngineInterface, fn: (card: Card, now: string) => Card | Promise<Card>): Promise<Card> {
  const run = queue.then(async () => save($, await fn(await load($), await iso($))))
  queue = run.catch(() => undefined)
  return run
}

async function banner($: EngineInterface, card: Card, needs: NeedsMe): Promise<void> {
  const { title, text } = notification(card, needs)
  const heading = `fleet · ${title}`
  try {
    if ((await $.ui.notify(text, { title: heading })).isSent) return
  } catch {
    // no channel: fall through to osascript
  }
  // Values go in as argv, never into the script text.
  await $.process
    .run([
      'osascript',
      '-e', 'on run argv',
      '-e', 'display notification (item 1 of argv) with title (item 2 of argv)',
      '-e', 'end run',
      text,
      heading,
    ])
    .catch(() => undefined)
}

/** Apply a change, and raise a banner when it enters a needs-me reason worth one. */
async function changeAndNotify($: EngineInterface, fn: (card: Card, now: string) => Card): Promise<void> {
  let before: NeedsMe | null = null
  const after = await change($, (card, now) => {
    before = card.needsMe
    return fn(card, now)
  })
  const nowMs = await $.clock.now()
  if (shouldNotify(before, after.needsMe, lastNotified, nowMs) && after.needsMe !== null) {
    lastNotified = { reason: after.needsMe.reason, at: nowMs }
    await banner($, after, after.needsMe)
  }
}

/** A finish being cleared because the session's reply is on screen: one write, however many draws ask for it. */
let clearingFinish = false

/** A background session's finish, out of Review once its reply is on screen: one write, however many draws ask. */
function clearShownFinish($: EngineInterface): void {
  // `lastCard` is unknown until this module writes the card once: right after a reload or an update, a session that
  // had already finished. Then read it from the store once (change loads it; applyAttach decides), not never.
  const isKnown = lastCard !== undefined
  if (clearingFinish || (isKnown && (lastCard?.kind !== 'background' || lastCard.needsMe?.reason !== 'finished'))) return
  clearingFinish = true
  void change($, (card, now) => (card.kind === 'background' ? applyAttach(card, now) : card))
    .catch(() => undefined)
    .finally(() => {
      clearingFinish = false
    })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // The card is written even if the tool can't be registered: state tracking still works without it.
    await $.tool
      .register({ name: 'card', description: TOOL_DESCRIPTION, inputSchema: INPUT_SCHEMA, isDeferred: false })
      .catch(err => $.ui.log(`fleet: card tool not registered: ${String(err)}`, { to: 'debug' }))
    const [here, open, k] = await Promise.all([where($), ledgerOpen($), kind($)])
    await change($, (card, now) => ({
      ...card,
      kind: k,
      where: here,
      ledgerOpen: open,
      activity: card.activity === 'ended' ? 'idle' : card.activity,
      endedAt: null,
      endReason: undefined,
      updatedAt: now,
    }))
    await brainStart($).catch(err => $.ui.log(`fleet: brain mode failed to start: ${String(err)}`))
    return started
  })

  on('session.state', async ($, e, next) => {
    const tool = [...toolsInFlight.values()].at(-1)
    await changeAndNotify($, (card, now) => applyState(card, e, tool, now, isTurnFromPeer(), [...asksInFlight.values()].at(-1))).catch(() => undefined)
    return next(e)
  })

  // A reply on screen in a background session: a tab is attached and showing it (a terminal's `claude attach` raises no
  // session.attach, seen in the rig on 2.1.340; a background session with nothing attached draws nothing). So its
  // finish has been seen. Not a Terminal window's: it draws whether anyone looks or not.
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => {
    if (!isBrain() && e.props.onScreen !== null) clearShownFinish($)
    return brainRow($, e, () => next(e))
  })

  // A client attached: the person opened this session from a terminal tab (`claude attach`) or a phone. A finish has
  // been looked at, so it leaves Review; in the brain, the digest is shown once.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    await change($, (card, now) => applyAttach(card, now)).catch(() => undefined)
    await brainAttach($).catch(() => undefined)
    return r
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      peerTurns.set(e.turnId, isPeerPrompt(e.text))
      runningTurn = e.turnId
    }
    await brainTurnStart($, e)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // A peer's message, or a background task's notice, doesn't answer what the session asked the person.
    const isFromPeer = isPeerPrompt(e.text) || isNoticePrompt(e.text)
    if (e.turnId === undefined) nextTurnFromPeer = isPeerPrompt(e.text)
    await brainPromptSubmit($, e)
    const card = await change($, (c, now) => applyFallback(applyPrompt(c, now, isFromPeer), { prompt: e.text }, now))
    const text = stripEnvelope(e.text)
    const nowMs = await $.clock.now()
    const isStale = card.selfReportedAt === null || nowMs - Date.parse(card.selfReportedAt) > STALE_MS
    const extra: string[] = []
    const digest = await brainContext($).catch(() => null)
    if (digest !== null) extra.push(digest)
    if (text !== '' && !text.startsWith('/') && isStale && !isBrain()) extra.push(REMINDER)
    return extra.length === 0 ? next(e) : next({ ...e, context: [...(e.context ?? []), ...extra] })
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    // The brain's tools and guard first. A failure there refuses the call rather than let it through.
    let answer: Awaited<ReturnType<typeof brainToolCall>>
    try {
      answer = await brainToolCall($, e as { tool: string; command?: unknown }, e as unknown as Record<string, unknown>, next.origin.plugin)
    } catch {
      answer = isBrain() ? { deny: 'fleet: the brain guard failed, so the call is refused.' } : undefined
    }
    if (answer !== undefined) return answer
    if (e.agentId !== undefined || e.tool === TOOL) return next(e)
    toolsInFlight.set(e.tool_use_id, String(e.tool))
    // A question dialog: what it asks, checked and clipped here, so the wait it opens can carry it (never answers).
    const ask = e.tool === 'AskUserQuestion' ? askSummary(e as unknown as Record<string, unknown>) : undefined
    if (ask !== undefined) asksInFlight.set(e.tool_use_id, ask)
    try {
      return await next(e)
    } finally {
      toolsInFlight.delete(e.tool_use_id)
      asksInFlight.delete(e.tool_use_id)
    }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const report = parseSelfReport(e as unknown as Record<string, unknown>)
    if (typeof report === 'string') return { result: report }
    const card = await change($, (c, now) => applySelfReport(c, report, now))
    return { result: `Card updated: ${card.title}` }
  }).catch(() => ({ result: 'card: the update failed; continue without it.' }))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    await brainTurnComplete($, e)
    const isFromPeer = isTurnFromPeer(e.turnId)
    peerTurns.delete(e.turnId)
    if (runningTurn === e.turnId) runningTurn = null
    const open = await ledgerOpen($)
    await changeAndNotify($, (card, now) =>
      applyFallback(
        { ...applyTurnComplete(card, e.reason, now, isFromPeer, endsWithQuestion(e.answer)), ledgerOpen: open },
        { reply: e.answer },
        now,
      ),
    ).catch(() => undefined)
    return next(e)
  })

  registerBrain(on)

  // Kept, marked ended: a stopped session is resumed later, and a window closed for migration comes back
  // in the background under the same id. The brain removes cards (fleet_stop, or gone from agents --json).
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') clearedIds.add(e.sessionId)
    // Behind any change still queued (a stop mid-turn), so a live write can't land after the end.
    const run = queue.then(async () => {
      const stored = (await $.store.get(cardKey(e.sessionId))) as Card | undefined
      if (stored?.v !== 1) return
      const ended = endCard(stored, await iso($), e.reason)
      await $.store.set(cardKey(e.sessionId), ended)
      lastCard = ended
    })
    queue = run.catch(() => undefined)
    await run.catch(() => undefined)
    return next(e)
  })
}
