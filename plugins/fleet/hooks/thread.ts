// The brain's own conversation, by session: which of its rows are about which session, so a click on a session in the
// pane can show only those (DECISIONS "Filter"). Pure: the hooks in brain-hooks.tsx feed it and keep the result.
// It holds ids only (row and tool ids, session ids), never a message's text.
import { clip } from './card'

/** Rows kept tagged, newest last; past this the oldest go (DECISIONS "Filter"). */
export const THREAD_CAP = 1000

/** What is kept: each tagged row id with the sessions it is about, and how many turns each session had. */
export type Thread = { v: 1; tags: [string, string[]][]; turns: Record<string, number> }

export const emptyThread = (): Thread => ({ v: 1, tags: [], turns: {} })

/** A thread read back from the store: one this version wrote, else empty. */
export function parseThread(raw: unknown): Thread {
  if (typeof raw !== 'object' || raw === null || (raw as { v?: unknown }).v !== 1) return emptyThread()
  const r = raw as { tags?: unknown; turns?: unknown }
  const tags = Array.isArray(r.tags)
    ? r.tags.filter(
        (t): t is [string, string[]] =>
          Array.isArray(t) && typeof t[0] === 'string' && Array.isArray(t[1]) && t[1].every(id => typeof id === 'string'),
      )
    : []
  const turns: Record<string, number> = {}
  if (typeof r.turns === 'object' && r.turns !== null) {
    for (const [id, n] of Object.entries(r.turns)) if (typeof n === 'number' && n > 0) turns[id] = n
  }
  return { v: 1, tags: tags.slice(-THREAD_CAP), turns }
}

/** The peer envelope's sender: the pid in its socket address and its name. Only the opening tag's attributes. */
export type Sender = { pid: number | null; name: string }

export function envelopeSender(text: string): Sender | null {
  const tag = /^\s*<cross-session-message\b([^>]*)>/.exec(text)
  if (tag === null) return null
  const attrs = new Map([...(tag[1] ?? '').matchAll(/([a-z-]+)="([^"]*)"/g)].map(m => [m[1] ?? '', m[2] ?? '']))
  const pid = /\/(\d+)\.sock$/.exec(attrs.get('from') ?? '')?.[1]
  return { pid: pid === undefined ? null : Number(pid), name: attrs.get('from-name') ?? '' }
}

/**
 * Which session sent it: the live agent whose process has that pid (names repeat, a pid doesn't), else the one session
 * whose name matches exactly (case aside), else null. A null sender tags nothing.
 */
export function senderId(
  sender: Sender,
  agents: readonly { sessionId: string; pid?: number }[],
  rows: readonly { sessionId: string; name: string }[],
): string | null {
  if (sender.pid !== null) {
    const byPid = agents.find(a => a.pid === sender.pid)
    if (byPid !== undefined) return byPid.sessionId
  }
  const name = sender.name.trim().toLowerCase()
  if (name === '') return null
  const named = rows.filter(r => r.name.trim().toLowerCase() === name)
  return named.length === 1 ? (named[0]?.sessionId ?? null) : null
}

/**
 * Whether a turn's text was typed by the person (or sent by a plugin): not a peer's message, not a background task's
 * notice, not empty (a continuation). Such a turn, started while a filter is on, joins the filtered session's thread.
 */
export const isOwnPrompt = (text: string): boolean => text.trim() !== '' && !text.trimStart().startsWith('<')

/**
 * A finished turn's rows tagged with its sessions. A row tagged before keeps those and gains these; the newest stay,
 * up to the cap. `ids` empty: nothing is tagged, nothing counted. Each session in `ids` counts one more turn.
 */
export function tagTurn(t: Thread, rowIds: readonly string[], ids: readonly string[]): Thread {
  if (ids.length === 0 || rowIds.length === 0) return t
  const byRow = new Map(t.tags)
  for (const row of rowIds) {
    const had = byRow.get(row) ?? []
    byRow.delete(row) // re-inserted last: the newest
    byRow.set(row, [...new Set([...had, ...ids])])
  }
  const turns = { ...t.turns }
  for (const id of new Set(ids)) turns[id] = (turns[id] ?? 0) + 1
  return { v: 1, tags: [...byRow].slice(-THREAD_CAP), turns }
}

/** The transcript rows the filter decides on; others (the prompt, the pane, the status line) always draw. */
export const THREAD_COMPONENTS = [
  'UserMessage', 'AssistantMessage', 'ToolUse', 'ToolResult', 'ToolGroup', 'TurnDuration', 'CommandOutput', 'InfoNotice', 'Welcome',
] as const
export type ThreadComponent = (typeof THREAD_COMPONENTS)[number]

/**
 * Whether a transcript row draws while the pane filters to `filter` (a session id; '' shows everything):
 * - the welcome header never does;
 * - a peer's message by its sender;
 * - a tagged row when it is about that session;
 * - an untagged one (the turn in progress) when the running turn is about it.
 */
export function isShown(
  row: { component: string; requestId: string; peerName?: string | undefined },
  filter: string,
  ctx: { tags: ReadonlyMap<string, readonly string[]>; running: ReadonlySet<string> | null; peerId: (name: string) => string | null },
): boolean {
  if (filter === '') return true
  if (row.component === 'Welcome') return false
  if (row.peerName !== undefined) return ctx.peerId(row.peerName) === filter
  const tags = ctx.tags.get(row.requestId)
  if (tags !== undefined) return tags.includes(filter)
  return ctx.running?.has(filter) ?? false
}

/**
 * A folded run of tool calls (`Read 3 files, ran 2 shell commands`) draws while its calls would: they are one turn's,
 * tagged alike. By the calls' own ids; by the row's id when the host gives none.
 */
export function isGroupShown(
  callIds: readonly string[],
  requestId: string,
  filter: string,
  ctx: Parameters<typeof isShown>[2],
): boolean {
  if (filter === '') return true
  const ids = callIds.length > 0 ? callIds : [requestId]
  return ids.some(id => isShown({ component: 'ToolUse', requestId: id }, filter, ctx))
}

/**
 * The pane's line under its header: how to filter, or what it filters to. `name` '' when nothing is filtered; `turns`
 * the session's messages with the brain (each a turn: its message or the person's, and the reply); `elsewhere` turns
 * about other sessions since the filter went on. One line when it all fits, `[ Show all ]` drawn after `lead` and
 * `tail`; else `lead` takes the line with the name and `below` holds the second (count, elsewhere), the button after it.
 */
export function filterLine(
  f: { name: string; turns: number; elsewhere: number },
  room: number,
): { lead: string; tail: string; below: string | null } {
  if (f.name === '') {
    const hints = ['Click a session to show only its messages on the left', 'Click a session to show only its messages', 'Click a session to filter']
    return { lead: hints.find(h => h.length <= room) ?? clip(hints[2] ?? '', room), tail: '', below: null }
  }
  const count = f.turns === 0 ? 'nothing from it yet' : f.turns === 1 ? '1 message' : `${f.turns} messages`
  const elsewhere = f.elsewhere === 0 ? '' : ` \u00b7 ${f.elsewhere} new elsewhere`
  const button = SHOW_ALL.length + 4 + 3 // "[ Show all ]" and the " · " before it
  const lead = `Filtered: ${f.name} \u00b7 ${count}`
  if (lead.length + elsewhere.length + button <= room) return { lead, tail: elsewhere, below: null }
  // Two lines rather than drop a part: the name first, whole as far as the line goes; then what it has and what came
  // elsewhere, and the button.
  const short = f.elsewhere === 0 ? '' : `${f.elsewhere} new elsewhere`
  const second = [`${count}${elsewhere}`, short === '' ? count : short, count].find(t => t.length + button <= room) ?? ''
  return { lead: clip(`Filtered: ${f.name}`, room), tail: '', below: second }
}

export const SHOW_ALL = 'Show all'
