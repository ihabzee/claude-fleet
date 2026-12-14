// The brain's view of the fleet: cards joined with `claude agents --json`, the digest, GC and target lookup.
// Pure: no engine calls.
import type { Card, NeedsMe, PaneRow } from '../types'
import { clip, compareForDigest, displayName } from './card'

/** One row of `claude agents --json`: background rows carry `id` and `state`, interactive ones `pid` and `status`. */
export type Agent = {
  sessionId: string
  shortId: string
  name: string
  kind: 'background' | 'interactive'
  state: string
  /**
   * Whether its process runs, so a message can reach it. A background session that idled out (about an hour) or was
   * stopped is still listed by `--all`, with its last `state` (`done`, `blocked`) but no `pid` and no `status`
   * (DECISIONS "Stopped"). A listed window is live. The one liveness the list, digest, pane and fleet_send all use.
   */
  isLive: boolean
  cwd: string
  startedAt: number
  /** Its process, while it runs: a peer message's envelope names the sender's socket by it (thread.ts senderId). */
  pid?: number
}

export function parseAgents(json: string): Agent[] {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: Agent[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const sessionId = typeof r['sessionId'] === 'string' ? r['sessionId'] : ''
    if (sessionId === '') continue
    const kind = r['kind'] === 'background' ? 'background' : 'interactive'
    const hasProcess = typeof r['pid'] === 'number' || (typeof r['status'] === 'string' && r['status'] !== '')
    out.push({
      sessionId,
      shortId: typeof r['id'] === 'string' ? r['id'] : sessionId.slice(0, 8),
      name: typeof r['name'] === 'string' ? r['name'] : '',
      kind,
      state: String(r['state'] ?? r['status'] ?? 'unknown'),
      isLive: kind === 'interactive' || (r['state'] !== 'stopped' && hasProcess),
      cwd: typeof r['cwd'] === 'string' ? r['cwd'] : '',
      startedAt: typeof r['startedAt'] === 'number' ? r['startedAt'] : 0,
      ...(typeof r['pid'] === 'number' ? { pid: r['pid'] } : {}),
    })
  }
  return out
}

export type Row = {
  sessionId: string
  shortId: string
  /** What the brain calls it: your fleet rename, else the native name, else the card title, else the folder. */
  name: string
  nativeName: string
  kind: Agent['kind']
  agentState: string
  card: Card | null
  needsMe: NeedsMe | null
  activity: Card['activity'] | 'unknown'
  cwd: string
  startedAt: number
}

const folderOf = (cwd: string): string => cwd.replace(/\/+$/, '').split('/').pop() ?? cwd

/**
 * Claude Code's own placeholder name: the folder (or its start) plus two hex digits, e.g. `redcap-deploy-gcp-8e`,
 * `redca-7d` in REDCa. Such a name says nothing, so a self-reported card title wins over it.
 */
export function isAutoName(name: string, cwd: string): boolean {
  const m = /^(.+)-[0-9a-f]{2}$/.exec(name)
  return m?.[1] !== undefined && folderOf(cwd).toLowerCase().startsWith(m[1].toLowerCase())
}

/**
 * Live sessions (those `agents --json` lists), each with its card when it has one. The brain's own session is left
 * out. A session without a card (no fleet mod there yet) that `agents --json` shows `blocked` counts as needing you.
 */
export function joinFleet(
  cards: readonly Card[],
  agents: readonly Agent[],
  renames: Readonly<Record<string, string>>,
  selfId: string,
  seen: Readonly<Record<string, string>> = {},
): Row[] {
  const bySession = new Map(cards.map(c => [c.sessionId, c]))
  return agents
    .filter(a => a.sessionId !== selfId)
    .map(a => {
      const card = bySession.get(a.sessionId) ?? null
      const raw =
        card?.needsMe ??
        // Cardless and blocked reads as a permission wait, but only while its process runs: a stopped one shows
        // `blocked` too (seen in agents --all), and nothing waits in it.
        (card === null && a.isLive && a.state === 'blocked' ? { reason: 'permission' as const, since: new Date(a.startedAt).toISOString() } : null)
      // A finish the person marked seen (Seen in the pane) needs nobody until the session finishes again.
      const needsMe = raw?.reason === 'finished' && seen[a.sessionId] === raw.since ? null : raw
      const selfTitle = card?.source === 'self' && card.title !== '' ? card.title : null
      const native = a.name && !(selfTitle !== null && isAutoName(a.name, a.cwd)) ? a.name : null
      const name = renames[a.sessionId] ?? native ?? selfTitle ?? (card === null ? folderOf(a.cwd) : displayName(card))
      return {
        sessionId: a.sessionId,
        shortId: a.shortId,
        name,
        nativeName: a.name,
        kind: a.kind,
        agentState: a.state,
        card,
        needsMe,
        // Its process gone, it is stopped whatever its card last said: an idle-out writes no session end.
        activity: !a.isLive
          ? 'ended'
          : (card?.activity ?? (a.state === 'working' || a.state === 'busy' ? 'busy' : a.state === 'blocked' ? 'waiting' : 'unknown')),
        cwd: card?.where.cwd ?? a.cwd,
        startedAt: a.startedAt,
      }
    })
}

/** Cards as the digest orders them; a row without a card sorts by its agent state. */
export function sortRows(rows: readonly Row[]): Row[] {
  const asCard = (r: Row): Card =>
    r.card ?? {
      v: 1, sessionId: r.sessionId, kind: r.kind, title: '', source: 'fallback', topic: '', state: '',
      needsMe: r.needsMe, activity: r.activity === 'unknown' ? 'idle' : r.activity,
      where: { cwd: r.cwd, repoRoot: null, branch: null, worktree: null }, who: null, ticket: null, pids: [],
      ledgerOpen: 0, startedAt: '', updatedAt: new Date(r.startedAt).toISOString(), selfReportedAt: null, endedAt: null,
    }
  return [...rows].sort((a, b) => compareForDigest({ ...asCard(a), needsMe: a.needsMe }, { ...asCard(b), needsMe: b.needsMe }))
}

export type Lookup = { row: Row } | { error: string }

/**
 * A target by exact session id, short id or exact name (case-insensitive), matching exactly one live session.
 * Anything else is refused with the candidates: never a best guess.
 */
export function resolveTarget(rows: readonly Row[], query: string): Lookup {
  const q = query.trim().toLowerCase()
  if (q === '') return { error: 'no target given' }
  const exact = rows.filter(
    r => r.sessionId === q || r.shortId === q || r.name.toLowerCase() === q || r.nativeName.toLowerCase() === q,
  )
  if (exact.length === 1 && exact[0] !== undefined) return { row: exact[0] }
  const near = exact.length > 1 ? exact : rows.filter(r => r.name.toLowerCase().includes(q) || r.nativeName.toLowerCase().includes(q))
  const list = near.map(r => `"${r.name}" (${r.shortId}, ${folderOf(r.cwd)})`).join('; ')
  if (exact.length > 1) return { error: `"${query}" matches ${exact.length} sessions: ${list}. Use the id.` }
  return { error: near.length === 0 ? `no live session is called "${query}"` : `no exact match for "${query}". Did you mean: ${list}? Use the exact name or id.` }
}

/** 45s → "<1m", 12m, 3h, 2d. */
export function age(ms: number): string {
  const m = Math.floor(ms / 60_000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

const REASON: Record<NeedsMe['reason'], string> = {
  permission: 'permission',
  question: 'question',
  error: 'error',
  finished: 'finished',
}

export const IDLE_LONG_MS = 7 * 24 * 60 * 60 * 1000

const lastSeen = (r: Row): number => Date.parse(r.card?.updatedAt ?? '') || r.startedAt

/**
 * One line per session that needs you, with why: `OOM restarts (permission: Bash, 12m) · redcap-deploy-gcp`, and for
 * a finished one what it reported: `SSO renewal (finished, 2h) · redcapcloud — New SAML cert installed`.
 */
export function needsLine(r: Row, nowMs: number): string {
  const n = r.needsMe
  if (n === null) return r.name
  // A question dialog says what it asks; the tool name ("AskUserQuestion") then says nothing more.
  const tool = n.tool === undefined || n.ask !== undefined ? '' : `: ${n.tool}`
  const wait = age(nowMs - (Date.parse(n.since) || nowMs))
  const said = n.ask ?? (n.reason === 'finished' || n.reason === 'error' ? (r.card?.state ?? '') : '')
  const stopped = r.activity === 'ended' ? ' (stopped)' : ''
  const cut = n.ask !== undefined ? 120 : 60
  return `${r.name}${stopped} (${REASON[n.reason]}${tool}, ${wait}) · ${folderOf(r.cwd)}${said === '' ? '' : ` — ${clip(said, cut)}`}`
}

/**
 * The brain's own wait, for the top of its pane: it never lists itself, so a question it asked would show nowhere.
 * Only a question, a permission or an error: every brain answer ends `finished`, and that needs nobody.
 */
export function selfLine(card: Card | null, nowMs: number): string {
  const n = card?.needsMe ?? null
  if (n === null || n.reason === 'finished') return ''
  const tool = n.tool === undefined ? '' : `: ${n.tool}`
  const wait = age(nowMs - (Date.parse(n.since) || nowMs))
  const where = n.reason === 'question' ? 'answer below' : n.reason === 'error' ? 'see the chat' : 'see the dialog'
  return `This brain needs you (${REASON[n.reason]}${tool}, ${wait}): ${where}.`
}

/** The plain-text digest (SPEC flow 1): needs-you queue, then working, then idle, then the idle-7d+ info line. */
export function digest(rows: readonly Row[], nowMs: number, opts: { compactIdle?: boolean } = {}): string {
  const sorted = sortRows(rows)
  const needs = sorted.filter(isAsk)
  const review = sorted.filter(isReview)
  const busy = sorted.filter(r => r.needsMe === null && r.activity === 'busy')
  const idle = sorted.filter(r => r.needsMe === null && r.activity !== 'busy')
  const longIdle = idle.filter(r => nowMs - lastSeen(r) > IDLE_LONG_MS)
  const lines = [`Fleet · ${rows.length} session${rows.length === 1 ? '' : 's'} · ${counts(needs.length, review.length)}`]
  if (needs.length > 0) lines.push('', 'Needs you:', ...needs.map(r => `  • ${needsLine(r, nowMs)}`))
  if (review.length > 0) lines.push('', 'Review (done):', ...review.map(r => `  • ${needsLine(r, nowMs)}`))
  if (busy.length > 0) lines.push('', 'Working:', ...busy.map(r => `  • ${r.name}${r.card?.state ? ` — ${clip(r.card.state, 80)}` : ''}`))
  // Compact (what rides on a prompt, the attach log, fleet_list beside its table): idle sessions as counts, not names.
  if (opts.compactIdle === true) {
    const stopped = idle.filter(r => r.activity === 'ended').length
    const parts = [stopped > 0 ? `${stopped} stopped` : '', longIdle.length > 0 ? `${longIdle.length} idle 7d+` : ''].filter(Boolean)
    if (idle.length > 0) lines.push('', `Idle: ${idle.length}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`)
    return lines.join('\n')
  }
  const recent = idle.filter(r => !longIdle.includes(r))
  const label = (r: Row): string => (r.activity === 'ended' ? `${r.name} (stopped)` : r.name)
  if (recent.length > 0) lines.push('', `Idle: ${recent.map(label).join(' · ')}`)
  if (longIdle.length > 0) lines.push(`idle 7d+: ${longIdle.length} session${longIdle.length === 1 ? '' : 's'} (no action taken)`)
  return lines.join('\n')
}

/**
 * What a digest says, as one string: each session (by id), its activity and what it needs of the person (reason,
 * since). Equal for two moments means a new digest would tell the brain nothing new (the wait times aside).
 */
export function digestFingerprint(rows: readonly Row[]): string {
  return [...rows]
    .sort((a, b) => a.sessionId.localeCompare(b.sessionId))
    .map(r => `${r.sessionId}:${r.activity}:${r.needsMe?.reason ?? ''}:${r.needsMe?.since ?? ''}`)
    .join('|')
}

/** A real ask: the session waits on the person (permission, question) or hit an error. */
export const isAsk = (r: Row): boolean => r.needsMe !== null && r.needsMe.reason !== 'finished'
/** Done, its result to look at; not an ask. Seen in the pane clears it. */
export const isReview = (r: Row): boolean => r.needsMe?.reason === 'finished'

/**
 * What the pane's "Remove stopped (N)" counts and removes (DECISIONS "Remove"): a background session that is stopped
 * (its process gone) or finished (in Review). Never an interactive window (the brain can't stop one), never one that
 * works, and never one that needs the person (permission, question, error), even when stopped: its ask is still open.
 * A finish marked Seen is idle again, so it counts only once it stops.
 */
export const isRemovable = (r: Pick<Row, 'kind' | 'activity' | 'needsMe'>): boolean =>
  r.kind === 'background' &&
  r.activity !== 'busy' &&
  (r.needsMe === null || r.needsMe.reason === 'finished') &&
  (r.activity === 'ended' || r.needsMe?.reason === 'finished')

/** `1 needs you · 2 to review`, the review part only when there is one. */
const counts = (needs: number, review: number): string =>
  `${needs} need${needs === 1 ? 's' : ''} you${review === 0 ? '' : ` · ${review} to review`}`

export type Group = { label: string; rows: Row[] }

/** Pane groups: by status (needs you / working / idle), or by project folder, each sorted as the digest is. */
export function groupRows(rows: readonly Row[], by: 'status' | 'project'): Group[] {
  const sorted = sortRows(rows)
  if (by === 'project') {
    const groups = new Map<string, Row[]>()
    for (const r of sorted) groups.set(folderOf(r.cwd), [...(groups.get(folderOf(r.cwd)) ?? []), r])
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([label, rs]) => ({ label, rows: rs }))
  }
  const out: Group[] = [
    { label: 'Needs you', rows: sorted.filter(isAsk) },
    { label: 'Review', rows: sorted.filter(isReview) },
    { label: 'Working', rows: sorted.filter(r => r.needsMe === null && r.activity === 'busy') },
    { label: 'Idle', rows: sorted.filter(r => r.needsMe === null && r.activity !== 'busy') },
  ]
  return out.filter(g => g.rows.length > 0)
}

/**
 * Store keys to delete, for sessions `agents --json --all` doesn't know (it lists live sessions and stopped
 * background ones, never a closed window): a card ended by `/clear` at once (that id never comes back); any other
 * card once it has been ended or quiet for 7 days. A closed window's card stays that long so that migration
 * (`--bg --resume`, same id) finds it. A known session's card always stays.
 */
export function gcKeys(cards: readonly Card[], known: readonly Agent[], nowMs: number): string[] {
  const ids = new Set(known.map(a => a.sessionId))
  return cards
    .filter(c => {
      if (ids.has(c.sessionId)) return false
      if (c.activity === 'ended' && c.endReason === 'clear') return true
      return nowMs - (Date.parse(c.endedAt ?? c.updatedAt) || 0) > IDLE_LONG_MS
    })
    .map(c => `card:${c.sessionId}`)
}

/** Rows for the pane: one status word or wait, one detail line, the group they draw under. */
export function paneRows(rows: readonly Row[], by: 'status' | 'project', nowMs: number): PaneRow[] {
  return groupRows(rows, by).flatMap(g =>
    g.rows.map(r => {
      const n = r.needsMe
      const status =
        n !== null
          ? `${n.reason === 'finished' ? 'done' : REASON[n.reason]}${n.tool === undefined || n.ask !== undefined ? '' : `: ${n.tool}`} · ${age(nowMs - (Date.parse(n.since) || nowMs))}`
          : r.activity === 'busy'
            ? 'working'
            : r.activity === 'ended'
              ? 'stopped'
              : r.activity === 'unknown'
              ? r.agentState
              : 'idle'
      const branch = r.card?.where.branch ?? null
      // What a question dialog asks leads; otherwise what the session last said.
      const detail = n?.ask ?? (r.card?.state || r.card?.topic || '')
      const stopped = r.activity === 'ended' && n !== null ? 'stopped' : '' // an idle row's status already says so
      const place = [folderOf(r.cwd), branch === null ? '' : `⎇ ${branch}`, r.kind === 'interactive' ? 'window' : '', stopped]
      // A session that needs you leads with what it said, the why; the others with where they are.
      const parts = n !== null ? [detail, ...place] : [...place, detail]
      return {
        sessionId: r.sessionId,
        shortId: r.shortId,
        name: r.name,
        kind: r.kind,
        folder: folderOf(r.cwd),
        branch,
        status,
        line: parts.filter(Boolean).join(' · '),
        needsReason: n?.reason ?? null,
        group: g.label,
        result: r.card?.state || r.card?.topic || '',
        ask: n?.ask ?? '',
        isStopped: r.activity === 'ended',
        isRemovable: isRemovable(r),
        preview: {
          hasCard: r.card !== null,
          title: r.card?.title ?? '',
          topic: r.card?.topic ?? '',
          who: r.card?.who ?? null,
          ticket: r.card?.ticket ?? null,
          pids: r.card?.pids ?? [],
          ledgerOpen: r.card?.ledgerOpen ?? 0,
          worktree: r.card?.where.worktree ?? null,
          startedAgo: r.startedAt > 0 ? age(nowMs - r.startedAt) : '',
          updatedAgo: r.card === null ? '' : age(nowMs - (Date.parse(r.card.updatedAt) || nowMs)),
        },
      }
    }),
  )
}

export function paneHeader(rows: readonly Row[]): string {
  return `Fleet · ${rows.length} · ${counts(rows.filter(isAsk).length, rows.filter(isReview).length)}`
}
