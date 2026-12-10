// Pure card logic: building, updating and judging a session's card. No engine calls.
import type { Activity, Card, NeedsMe, NeedsReason, Where } from '../types'
import { findSensitive, HIDDEN, safeOrHidden } from './privacy'

export const TITLE_MAX = 40
export const TOPIC_MAX = 120
export const STATE_MAX = 160
export const LABEL_MAX = 40

/** Digest order: permission first, then question, error, finished. */
export const PRIORITY: Record<NeedsReason, number> = { permission: 0, question: 1, error: 2, finished: 3 }

const REASON_LABEL: Record<NeedsReason, string> = {
  permission: 'needs permission',
  question: 'has a question',
  error: 'hit an error',
  finished: 'is done',
}

/**
 * The graphemes of a text: an emoji with its modifiers, a letter with its accents, each one piece, never split
 * (a cut inside one left a lone surrogate on screen).
 */
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
export const graphemes = (text: string): string[] =>
  segmenter === null ? Array.from(text) : Array.from(segmenter.segment(text), s => s.segment)

/** Cells a grapheme takes in a terminal: 2 for East Asian wide and emoji, 0 for a lone joiner or mark, else 1. */
export function graphemeWidth(g: string): number {
  if (g.includes('\uFE0F')) return 2 // an emoji presented as one
  let width = 0
  for (const ch of g) {
    const cp = ch.codePointAt(0) ?? 0
    if ((cp >= 0x300 && cp <= 0x36f) || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) continue
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f1e6 && cp <= 0x1f1ff) || (cp >= 0x1f300 && cp <= 0x1f6ff) || (cp >= 0x1f900 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd)
    width = Math.max(width, wide ? 2 : 1)
  }
  return width
}

/** Cells a text takes in a terminal. */
export const cellWidth = (text: string): number => graphemes(text).reduce((n, g) => n + graphemeWidth(g), 0)

/** One line, whitespace collapsed, at most `max` cells wide (an ellipsis marks a cut), never splitting a grapheme. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (cellWidth(t) <= max) return t
  if (max <= 0) return ''
  let out = ''
  let used = 0
  for (const g of graphemes(t)) {
    const w = graphemeWidth(g)
    if (used + w > max - 1) break
    out += g
    used += w
  }
  return `${out.trimEnd()}…`
}

/** The text a person or peer actually wrote: engine envelopes and reminders removed. */
export function stripEnvelope(prompt: string): string {
  return prompt
    .replace(/<cross-session-message\b[^>]*>/g, '')
    .replace(/<\/cross-session-message>/g, '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<(command-name|command-message|command-args)>[\s\S]*?<\/\1>/g, '')
    .replace(/<task-notification\b[^>]*>[\s\S]*?<\/task-notification>/g, '')
    .replace(/^\s*<task-notification\b[\s\S]*$/, '') // one cut off before its end tag, only as the whole prompt
    .trim()
}

const basename = (path: string): string => path.replace(/\/+$/, '').split('/').pop() ?? path

/** What the brain shows for a session: its title, else its folder. */
export const displayName = (card: Card): string => card.title || basename(card.where.cwd)

export function newCard(sessionId: string, kind: Card['kind'], where: Where, now: string): Card {
  return {
    v: 1,
    sessionId,
    kind,
    title: '',
    source: 'fallback',
    topic: '',
    state: '',
    needsMe: null,
    activity: 'idle',
    where,
    who: null,
    ticket: null,
    pids: [],
    ledgerOpen: 0,
    startedAt: now,
    updatedAt: now,
    selfReportedAt: null,
    endedAt: null,
  }
}

export type SelfReport = {
  title: string
  topic: string
  state: string
  who: string | null
  ticket: string | null
  pids: number[] | null
}

const FIELDS = ['title', 'topic', 'state', 'who', 'ticket'] as const

/** The card tool's input, checked. A string is the refusal the model reads; it never repeats the values. */
export function parseSelfReport(input: Record<string, unknown>): SelfReport | string {
  const text = (key: string): string | null => {
    const value = input[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
  }
  const title = text('title')
  const topic = text('topic')
  const state = text('state')
  if (title === null || topic === null || state === null) return 'card needs title, topic and state'

  for (const key of FIELDS) {
    const value = text(key)
    const kinds = value === null ? [] : findSensitive(value)
    if (kinds.length > 0) {
      return (
        `card refused: ${key} looks like it holds ${kinds.join(', ')}. ` +
        'Describe the work without record values, participant details, contact data or secrets, then call again.'
      )
    }
  }

  let pids: number[] | null = null
  if (input['pids'] !== undefined) {
    const raw = input['pids']
    if (!Array.isArray(raw) || !raw.every(p => Number.isInteger(p) && p > 0)) return 'pids must be a list of REDCap project ids'
    pids = [...new Set(raw as number[])].slice(0, 20)
  }

  return {
    title: clip(title, TITLE_MAX),
    topic: clip(topic, TOPIC_MAX),
    state: clip(state, STATE_MAX),
    who: text('who') === null ? null : clip(text('who') ?? '', LABEL_MAX),
    ticket: text('ticket') === null ? null : clip(text('ticket') ?? '', LABEL_MAX),
    pids,
  }
}

export function applySelfReport(card: Card, report: SelfReport, now: string): Card {
  return {
    ...card,
    title: report.title,
    topic: report.topic,
    state: report.state,
    who: report.who ?? card.who,
    ticket: report.ticket ?? card.ticket,
    pids: report.pids ?? card.pids,
    source: 'self',
    selfReportedAt: now,
    updatedAt: now,
  }
}

/** The first line of a reply that reads as prose: code blocks, rules and tables skipped; heading, quote, list and emphasis marks trimmed. */
export function firstProseLine(reply: string): string {
  let inFence = false
  for (const raw of reply.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inFence = !inFence
      continue
    }
    if (inFence || line === '' || /^(-{3,}|\*{3,}|_{3,}|\|.*\|)$/.test(line)) continue
    const text = line.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, '').replace(/\*\*|__|`/g, '').trim()
    if (text !== '') return text
  }
  return ''
}

/** The heuristic card before the session reports: last prompt and first reply line, each privacy-checked. */
export function applyFallback(card: Card, seen: { prompt?: string; reply?: string }, now: string): Card {
  if (card.source === 'self') return seen.reply === undefined ? card : withResult(card, seen.reply)
  const next = { ...card, updatedAt: now }
  // A peer's message (the brain asking for a brief, a status ping) names the session only when nothing else has; a
  // background task's notice never does (seen: "<task-notification> plan-progress: its…" as a card's title).
  const isPeerOnTitled = seen.prompt !== undefined && isPeerPrompt(seen.prompt) && card.title !== ''
  if (seen.prompt !== undefined && !isPeerOnTitled && !isNoticePrompt(seen.prompt)) {
    const prompt = stripEnvelope(seen.prompt)
    if (prompt !== '' && !prompt.startsWith('/')) {
      // Judge the whole text: a value cut at the clip boundary would no longer match.
      next.title = safeOrHidden(prompt) === prompt ? clip(prompt, TITLE_MAX) : HIDDEN
      next.topic = safeOrHidden(prompt) === prompt ? clip(prompt, TOPIC_MAX) : HIDDEN
    }
  }
  if (seen.reply !== undefined) {
    const first = firstProseLine(seen.reply)
    if (first !== '') next.state = safeOrHidden(first) === first ? clip(first, STATE_MAX) : HIDDEN
  }
  return next
}

/** A result line shorter than this ("Done.", "All set") says less than the self report it would replace. */
export const RESULT_MIN = 20

/**
 * A self-reported card at turn end: the final answer is the result, so its first substantive prose line becomes the
 * state, replacing a report made mid-turn (seen: "waiting on DNS…" stayed after the session went on to finish a log
 * audit). Title and topic stay the session's own. Lines ending in ":" are lead-ins and skipped. Privacy-checked and
 * clipped as every state is; a line under RESULT_MIN characters leaves the state as it was.
 */
export function withResult(card: Card, reply: string): Card {
  const line = firstProseLine(reply.split('\n').filter(l => !l.trim().endsWith(':')).join('\n'))
  if (line.length < RESULT_MIN) return card
  return { ...card, state: safeOrHidden(line) === line ? clip(line, STATE_MAX) : HIDDEN }
}

/**
 * Whether a reply ends by asking the person something: its last paragraph of prose ends with `?`. Code (fenced or
 * inline), URLs and quoted lines don't count, nor does a question followed by more text. Only the yes/no leaves
 * here: the reply's text never reaches the card.
 */
export function endsWithQuestion(reply: string | undefined): boolean {
  if (reply === undefined) return false
  // Each line as prose or a break: fenced blocks and quotes break the prose, as a blank line does.
  let inFence = false
  const lines: string[] = []
  for (const raw of reply.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inFence = !inFence
      lines.push('')
      continue
    }
    lines.push(inFence || line.startsWith('>') ? '' : line)
  }
  const paragraphs = lines.join('\n').split(/\n\s*\n/)
  const last = paragraphs
    .map(p => p.replace(/`[^`\n]*`/g, '').replace(/\bhttps?:\/\/\S+/g, '').trim())
    .filter(p => p !== '')
    .at(-1)
  return (last ?? '').replace(/[\s*_)"'”’\]]+$/u, '').endsWith('?')
}

export const ASK_MAX = 120
export const ASK_OPTIONS_MAX = 60
export const ASK_HIDDEN = '(hidden: looks sensitive)'

/**
 * What an AskUserQuestion call asks, for the card: the first question clipped, `[A / B / C]` when its option labels
 * fit in ASK_OPTIONS_MAX, `(+N more)` for further questions. The privacy check runs over every question and label
 * (the whole raw text, so a value cut at a clip can't slip through), and ASK_HIDDEN stands in when it fails. Never
 * descriptions, never answers. Undefined when the input has no question.
 */
export function askSummary(input: Record<string, unknown>): string | undefined {
  const questions = Array.isArray(input['questions']) ? (input['questions'] as Record<string, unknown>[]) : []
  const text = (q: Record<string, unknown> | undefined) => (typeof q?.['question'] === 'string' ? q['question'] : '')
  const labels = (q: Record<string, unknown> | undefined) =>
    (Array.isArray(q?.['options']) ? (q['options'] as Record<string, unknown>[]) : [])
      .map(o => (typeof o?.['label'] === 'string' ? o['label'] : ''))
      .filter(l => l !== '')
  const first = questions[0]
  if (text(first).trim() === '') return undefined
  const raw = questions.map(q => [text(q), ...labels(q)].join(' ')).join(' ')
  if (findSensitive(raw).length > 0) return ASK_HIDDEN
  const opts = labels(first).map(l => clip(l, 24)).join(' / ')
  const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : ''
  return `${clip(text(first), ASK_MAX)}${opts === '' || opts.length + 3 > ASK_OPTIONS_MAX ? '' : ` [${opts}]`}${more}`
}

const PERMISSION_WAITS = new Set(['permission prompt', 'sandbox request', 'worker request'])

export type StateEvent = { status: 'busy' | 'waiting' | 'idle'; waitingFor?: string }

/**
 * A question the session's last reply asked the person (not a dialog: that one is a live wait). A peer's message
 * doesn't answer it, so a turn a peer starts keeps it (applyPrompt, applyState busy, applyTurnComplete).
 */
const isAskedQuestion = (card: Card): boolean => card.needsMe?.reason === 'question' && card.activity !== 'waiting'

/**
 * `session.state` → activity and needs-me. `tool` is the main loop's call in flight, if any; `isPeerTurn`, that a
 * peer's message started the turn.
 */
export function applyState(
  card: Card,
  e: StateEvent,
  tool: string | undefined,
  now: string,
  isPeerTurn = false,
  ask?: string,
): Card {
  let needsMe: NeedsMe | null = card.needsMe
  let activity: Activity = e.status
  if (e.status === 'waiting') {
    const reason: NeedsReason = PERMISSION_WAITS.has(e.waitingFor ?? '') ? 'permission' : 'question'
    // `ask`: what a question dialog asks (askSummary), only for a question wait.
    const asks = reason === 'question' && ask !== undefined ? { ask } : {}
    needsMe =
      card.needsMe?.reason === reason && card.needsMe.ask === (reason === 'question' ? ask : undefined)
        ? card.needsMe
        : { reason, since: card.needsMe?.reason === reason ? card.needsMe.since : now, ...(tool === undefined ? {} : { tool }), ...asks }
  } else if (e.status === 'busy') {
    needsMe = isPeerTurn && isAskedQuestion(card) ? card.needsMe : null
  } else if (card.activity === 'waiting' && (needsMe?.reason === 'permission' || needsMe?.reason === 'question')) {
    // Back to idle from a wait: the prompt was answered or dismissed. Only from a wait: a question the turn's
    // last words asked is set at turn.complete, which comes just before this idle, and must survive it.
    needsMe = null
  }
  if (card.activity === 'ended') activity = e.status
  const activitySince = activity === card.activity ? (card.activitySince ?? card.updatedAt) : now
  return { ...card, activity, needsMe, activitySince, updatedAt: now }
}

/**
 * A main-loop turn ended. Error or refusal → `error`; aborted by the person → nothing. An answer that ends by asking
 * the person something (`asksPerson`, from endsWithQuestion) → `question`, in any kind of session: the turn is
 * waiting on them. Any other answer is `finished` only for delegated work: a background session, or a turn a peer
 * (the brain) started. An interactive session answering its own person is just idle; flagging every answer would make
 * every open window "need you".
 */
export function applyTurnComplete(
  card: Card,
  reason: 'answer' | 'aborted' | 'refusal' | 'error',
  now: string,
  isFromPeer = false,
  asksPerson = false,
): Card {
  if (reason === 'aborted') return { ...card, needsMe: null, updatedAt: now }
  if (reason === 'answer' && asksPerson) {
    const needsMe = card.needsMe?.reason === 'question' ? card.needsMe : { reason: 'question' as const, since: now }
    return { ...card, needsMe, updatedAt: now }
  }
  // A peer's turn ending plainly leaves the person's question waiting, not "finished".
  if (reason === 'answer' && isFromPeer && isAskedQuestion(card)) return { ...card, updatedAt: now }
  if (reason === 'answer' && card.kind !== 'background' && !isFromPeer) return { ...card, needsMe: null, updatedAt: now }
  const needs: NeedsReason = reason === 'answer' ? 'finished' : 'error'
  return { ...card, needsMe: { reason: needs, since: now }, updatedAt: now }
}

/** Whether a prompt came from another session (the SendMessage envelope), not the person. */
export const isPeerPrompt = (prompt: string): boolean => /^\s*<cross-session-message\b/.test(prompt)

/** Whether a prompt is a background task's notice (`<task-notification>…`), not the person. */
export const isNoticePrompt = (prompt: string): boolean => /^\s*<task-notification\b/.test(prompt)

/**
 * A prompt arrived: whatever the session waited for is being handled. Except that a peer's message doesn't answer a
 * question the session asked the person (`isFromPeer`): that one stays until the person writes.
 */
export const applyPrompt = (card: Card, now: string, isFromPeer = false): Card => ({
  ...card,
  needsMe: isFromPeer && isAskedQuestion(card) ? card.needsMe : null,
  updatedAt: now,
})

/**
 * Someone opened the session (a client attached: `claude attach <id>` from any terminal tab, or a phone): a finished
 * result has been looked at, so it leaves Review. Only a finish: a question or a permission still waits for its
 * answer (DECISIONS "Read", docs/ux/actions.md §1). The session writes its own card, so the brain reads no transcript.
 */
export const applyAttach = (card: Card, now: string): Card =>
  card.needsMe?.reason === 'finished' ? { ...card, needsMe: null, updatedAt: now } : card

export const endCard = (card: Card, now: string, reason: string): Card => ({
  ...card,
  activity: 'ended',
  activitySince: card.activity === 'ended' ? (card.activitySince ?? now) : now,
  needsMe: null,
  endedAt: now,
  endReason: reason,
  updatedAt: now,
})

/** After /clear the conversation (and its id) is new: a fresh auto card, same place. */
export const cardAfterClear = (card: Card, sessionId: string, now: string): Card => ({
  ...newCard(sessionId, card.kind, card.where, now),
  ledgerOpen: card.ledgerOpen,
})

/** Open fix-ledger items: neither verified on prod nor dropped. */
export const ledgerOpenCount = (items: readonly { stage: string }[] | undefined): number =>
  (items ?? []).filter(i => i.stage !== 'verified-prod' && i.stage !== 'dropped').length

export const NOTIFY_DEBOUNCE_MS = 30_000

/**
 * Whether entering `next` deserves a banner: a new reason (not one already shown), never the same reason twice
 * within 30 s. (`finished` is only ever set for delegated work: see applyTurnComplete.)
 */
export function shouldNotify(
  prev: NeedsMe | null,
  next: NeedsMe | null,
  lastNotified: { reason: NeedsReason; at: number } | null,
  nowMs: number,
): boolean {
  if (next === null || prev?.reason === next.reason) return false
  return !(lastNotified?.reason === next.reason && nowMs - lastNotified.at < NOTIFY_DEBOUNCE_MS)
}

/** Banner text: names, reasons and tool names only. Titles passed the privacy check on the way in. */
export function notification(card: Card, needs: NeedsMe): { title: string; text: string } {
  const tool = needs.tool === undefined ? '' : ` (${needs.tool})`
  return { title: `${displayName(card)}`, text: `${REASON_LABEL[needs.reason]}${tool}` }
}

/**
 * Digest order: needs-me first by priority then longest wait, then busy, then idle, ended last. Within busy, idle and
 * ended, by start (oldest first), not by the card's last write: every prompt and state change writes the card, and
 * sorting by that moved rows under the pointer on each refresh (DECISIONS "Height budget"). The id breaks ties.
 */
export function compareForDigest(a: Card, b: Card): number {
  const rank = (c: Card): number =>
    c.needsMe !== null ? PRIORITY[c.needsMe.reason] : c.activity === 'busy' ? 10 : c.activity === 'ended' ? 30 : 20
  const byRank = rank(a) - rank(b)
  if (byRank !== 0) return byRank
  const since = (c: Card): string => c.needsMe?.since ?? (c.startedAt || c.updatedAt)
  return since(a).localeCompare(since(b)) || a.sessionId.localeCompare(b.sessionId)
}
