// Brain mode (SPEC §4.3): the fleet tools, the policy layer, the audit log, the digest and the GC.
// Active only in a session whose root folder holds a `.fleet-brain` marker (~/claude-brain, or a sandbox brain).
import type { EngineInterface } from 'claude-code'

import type { Card } from '../types'
import { clip } from './card'
import { digest, digestFingerprint, gcKeys, isRemovable, joinFleet, parseAgents, resolveTarget, type Agent, type Row } from './fleet'
import { decide, parsePolicy, payloadHash, type Action, type AuditEntry, type Outcome, type Policy } from './policy'
import { findSensitive } from './privacy'
import { checkWorktree, ownWorktree, type WorktreeCheck } from './worktree'

export const MARKER = '.fleet-brain'
const RENAMES = 'renames'
/** The brain's own map of finishes the person marked seen: session id → that finish's `since`. */
const SEEN = 'seen'
const MIGRATIONS = 'migrations'
const CONFIRM = 'Do it'
const CANCEL = 'Cancel'

/**
 * `home`: the brain folder. `pluginDirs`: from the marker file (JSON), plugin folders every session the brain launches
 * loads with --plugin-dir. Empty for an installed fleet; the sandbox brain names plugins/fleet so its children share
 * the brain's store (DECISIONS S1). `newFolder`: where the pane's New starts the folder (marker `newFolder`, else the
 * home folder), absolute, no trailing slash (DECISIONS "New").
 */
export type Brain = { home: string; selfId: string; pluginDirs: string[]; newFolder: string }

export type Marker = { pluginDirs: string[]; newFolder: string | null }

/** The marker's JSON: `{ "pluginDirs": [...], "newFolder": "~/php" }`; anything else (an old plain-text marker) means none. */
export function parseMarker(text: string): Marker {
  try {
    const raw = JSON.parse(text) as { pluginDirs?: unknown; newFolder?: unknown }
    return {
      pluginDirs: Array.isArray(raw.pluginDirs) ? raw.pluginDirs.filter((d): d is string => typeof d === 'string') : [],
      newFolder: typeof raw.newFolder === 'string' && raw.newFolder.trim() !== '' ? raw.newFolder.trim() : null,
    }
  } catch {
    return { pluginDirs: [], newFolder: null }
  }
}

async function iso($: EngineInterface): Promise<string> {
  return new Date(await $.clock.now()).toISOString()
}

export async function detectBrain($: EngineInterface): Promise<Brain | null> {
  const home = await $.session.root()
  if (!(await $.fs.exists(`${home}/${MARKER}`))) return null
  const marker = parseMarker(await $.fs.read(`${home}/${MARKER}`).catch(() => ''))
  const newFolder = (await resolveFolder($, marker.newFolder ?? '~')) || '/'
  return { home, selfId: await $.session.id(), pluginDirs: marker.pluginDirs, newFolder }
}

// --- reading the fleet ---------------------------------------------------------------------

/** Runs the claude CLI: from PATH, else the native install's own location. */
export async function claudeCli($: EngineInterface, args: string[], cwd?: string, timeoutMs = 30_000) {
  const init = { timeoutMs, ...(cwd === undefined ? {} : { cwd }) }
  try {
    return await $.process.run(['claude', ...args], init)
  } catch {
    const home = (await $.env.get('HOME')) ?? ''
    return $.process.run([`${home}/.local/bin/claude`, ...args], init)
  }
}

export async function listAgents($: EngineInterface, all = false): Promise<Agent[]> {
  const r = await claudeCli($, ['agents', '--json', ...(all ? ['--all'] : [])])
  return r.exitCode === 0 ? parseAgents(r.stdout) : []
}

export async function readCards($: EngineInterface): Promise<Card[]> {
  const keys = (await $.store.keys()).filter(k => k.startsWith('card:'))
  const cards = await Promise.all(keys.map(async k => (await $.store.get(k)) as Card | undefined))
  return cards.filter((c): c is Card => c?.v === 1)
}

async function renames($: EngineInterface): Promise<Record<string, string>> {
  return ((await $.store.get(RENAMES)) as Record<string, string> | undefined) ?? {}
}

async function seenMap($: EngineInterface): Promise<Record<string, string>> {
  return ((await $.store.get(SEEN)) as Record<string, string> | undefined) ?? {}
}

/**
 * The person looked at a finished session's result (Seen in the pane): that finish needs nobody now. Kept in the
 * brain's own key, not on the card (each card has one writer, its session). A later finish has a new `since`, so it
 * shows again. Entries for sessions no longer listed are dropped on the way.
 */
export async function markSeen($: EngineInterface, brain: Brain, sessionId: string): Promise<boolean> {
  const rows = await fleetRows($, brain)
  const finish = rows.find(r => r.sessionId === sessionId)?.needsMe
  if (finish?.reason !== 'finished') return false
  const known = new Set(rows.map(r => r.sessionId))
  const kept = Object.fromEntries(Object.entries(await seenMap($)).filter(([id]) => known.has(id)))
  await $.store.set(SEEN, { ...kept, [sessionId]: finish.since })
  return true
}

/**
 * Every session the fleet knows: live ones, and background ones that stopped (idle background sessions stop after
 * about an hour; `claude attach <id>` resumes them). `--all` lists both; a live row wins over a stopped one.
 */
export async function fleetRows($: EngineInterface, brain: Brain): Promise<Row[]> {
  const [cards, all, names, seen] = await Promise.all([readCards($), listAgents($, true), renames($), seenMap($)])
  const listed = new Set<string>()
  const agents = all.filter(a => (listed.has(a.sessionId) ? false : (listed.add(a.sessionId), true)))
  return joinFleet(cards, agents, names, brain.selfId, seen)
}

/**
 * Drops cards of sessions that are gone (DECISIONS S1: entries outlive their sessions), and what the conversation filter
 * (removed, DECISIONS "Session on the left") kept: `thread:<brain id>`, which nothing reads now. Answers how many cards.
 */
export async function collectGarbage($: EngineInterface): Promise<number> {
  const [cards, known] = await Promise.all([readCards($), listAgents($, true)])
  const live = await listAgents($)
  const keys = gcKeys(cards, [...known, ...live], await $.clock.now())
  for (const key of keys) await $.store.delete(key)
  for (const key of (await $.store.keys()).filter(k => k.startsWith('thread:'))) await $.store.delete(key)
  return keys.length
}

export async function digestText($: EngineInterface, brain: Brain): Promise<string> {
  return (await digestView($, brain)).text
}

/** The digest and what it was made of (digestFingerprint), so the brain can tell whether it already saw this one. */
export async function digestView($: EngineInterface, brain: Brain, compactIdle = false): Promise<{ text: string; fingerprint: string }> {
  const rows = await fleetRows($, brain)
  return { text: digest(rows, await $.clock.now(), { compactIdle }), fingerprint: digestFingerprint(rows) }
}

// --- policy, confirmation, audit -----------------------------------------------------------

async function readPolicy($: EngineInterface, brain: Brain): Promise<Policy | string> {
  try {
    return parsePolicy(await $.fs.read(`${brain.home}/policy.json`))
  } catch {
    return 'policy.json is missing'
  }
}

let auditQueue: Promise<unknown> = Promise.resolve()

export const AUDIT_ROTATE_BYTES = 1024 * 1024

/**
 * Appends one line. There is no append call, so the file is read and rewritten; when it is large, or exists but
 * can't be read, it is first moved aside to actions-<time>.jsonl so that no earlier line is ever lost.
 */
export function audit($: EngineInterface, brain: Brain, entry: AuditEntry): Promise<void> {
  const file = `${brain.home}/log/actions.jsonl`
  const run = auditQueue.then(async () => {
    let before = ''
    if (await $.fs.exists(file)) {
      const size = (await $.fs.stat(file).catch(() => null))?.size ?? Infinity
      const read: unknown = size < AUDIT_ROTATE_BYTES ? await $.fs.read(file).catch(() => null) : null
      if (typeof read === 'string') {
        before = read
      } else {
        await $.fs.rename(file, `${brain.home}/log/actions-${entry.t.replace(/[:.]/g, '-')}.jsonl`)
      }
    }
    await $.fs.write(file, `${before}${JSON.stringify(entry)}\n`)
  })
  auditQueue = run.catch(() => undefined)
  return run
}

export type Act = {
  action: Action
  /** The target's name as the policy matches it (targetPattern, prod patterns). */
  targetName: string
  /** What the policy scans for prod patterns and the log hashes. */
  payload: string
  /** The confirmation question, exact: what will happen to whom. */
  question: string
  run: () => Promise<string>
  /**
   * Ask even where the policy would let it run by itself (`auto`): a click in the pane acts at once, with no prompt for
   * the person to read first, so the dialog is the one look they get (DECISIONS "Remove on click").
   */
  alwaysAsk?: boolean
}

/** Every fleet action goes through here: policy decision, the person's confirmation, then the log. */
export async function act($: EngineInterface, brain: Brain, a: Act): Promise<string> {
  const policy = await readPolicy($, brain)
  const decided = decide(policy, a.action, { name: a.targetName, payload: a.payload })
  const d = a.alwaysAsk === true && decided.verdict === 'auto' ? { ...decided, verdict: 'confirm' as const } : decided
  const base = { t: await iso($), action: a.action, target: a.targetName, payloadHash: payloadHash(a.payload), verdict: d.verdict, isProd: d.isProd }
  const log = (outcome: Outcome, by: AuditEntry['by'], detail?: string) =>
    audit($, brain, { ...base, outcome, by, ...(detail === undefined ? {} : { detail: clip(detail, 200) }) }).catch(() => undefined)

  if (d.verdict === 'deny') {
    await log('denied', 'policy', d.reason)
    return `Refused by policy: ${d.reason}.`
  }
  if (d.verdict === 'confirm') {
    let answer = ''
    try {
      // Cancel first: a dialog that resolves by itself while the person is away (AskUserQuestion `afkTimeoutMs`)
      // must not pick the action. Only the exact label counts as yes; "Other" text is a no.
      answer = await $.ui.ask(`${d.isProd ? 'PROD · ' : ''}${a.question}`, {
        options: [CANCEL, CONFIRM],
        header: d.isProd ? 'PROD' : 'Fleet',
      })
    } catch {
      answer = ''
    }
    if (answer !== CONFIRM) {
      await log('declined', 'user')
      return 'The person declined. Nothing was done.'
    }
  }
  try {
    const result = await a.run()
    await log(d.verdict === 'auto' ? 'auto' : 'approved', d.verdict === 'auto' ? 'policy' : 'user')
    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await log('failed', d.verdict === 'auto' ? 'policy' : 'user', msg)
    return `Failed: ${msg}`
  }
}

// --- the actions ---------------------------------------------------------------------------

const where = (r: Row): string => `"${r.name}" (${r.shortId}, ${r.cwd.split('/').pop() ?? r.cwd}, ${r.kind})`

async function lookup($: EngineInterface, brain: Brain, target: string): Promise<Row | string> {
  const found = resolveTarget(await fleetRows($, brain), target)
  return 'row' in found ? found.row : found.error
}

export async function list($: EngineInterface, brain: Brain): Promise<string> {
  return (await listView($, brain)).text
}

/** fleet_list: the digest (its idle sessions as counts: the table names every one) and the table, with its fingerprint. */
export async function listView($: EngineInterface, brain: Brain): Promise<{ text: string; fingerprint: string }> {
  const rows = await fleetRows($, brain)
  const status = (r: (typeof rows)[number]): string => r.needsMe?.reason ?? (r.activity === 'ended' ? 'stopped' : r.activity)
  const table = rows.map(r => `${r.name} | ${r.shortId} | ${r.kind} | ${r.cwd} | ${status(r)}`)
  const text = `${digest(rows, await $.clock.now(), { compactIdle: true })}\n\nname | id | kind | folder | status\n${table.join('\n')}`
  return { text, fingerprint: digestFingerprint(rows) }
}

/** What a message or hand-off to a stopped session gets: why, and how to resume it first. */
function stoppedMessage(row: Row, then: string): string {
  return `"${row.name}" is stopped (idle background sessions stop after about an hour; its process is gone). Resume it with: claude attach ${row.shortId}, then ${then}.`
}

export async function send($: EngineInterface, brain: Brain, target: string, text: string): Promise<string> {
  const row = await lookup($, brain, target)
  if (typeof row === 'string') return row
  if (text.trim() === '') return 'Nothing to send.'
  if (row.activity === 'ended') {
    return stoppedMessage(row, 'send again')
  }
  return act($, brain, {
    action: 'send',
    targetName: row.name,
    payload: text,
    question: `Send this to ${where(row)}: "${clip(text, 300)}"?`,
    run: async () => {
      const r = await $.session.send({ to: { sessionId: row.sessionId }, text })
      if (!r.isDelivered) throw new Error(r.reason)
      return `Queued for "${row.name}". It runs at that session's next step (a session in another permission mode may hold it for its person); its card shows the result.`
    },
  })
}

export async function rename($: EngineInterface, brain: Brain, target: string, name: string): Promise<string> {
  const row = await lookup($, brain, target)
  if (typeof row === 'string') return row
  const clean = clip(name, 40)
  if (clean === '') return 'Give the new name.'
  if (findSensitive(clean).length > 0) return 'That name looks like it holds PHI or a secret. Pick another.'
  return act($, brain, {
    action: 'rename',
    targetName: row.name,
    payload: clean,
    question: `Show ${where(row)} as "${clean}" in the fleet? (Its own name changes only if you /rename inside it.)`,
    run: async () => {
      await $.store.set(RENAMES, { ...(await renames($)), [row.sessionId]: clean })
      return `Renamed in the fleet: "${row.name}" is now "${clean}".`
    },
  })
}

export const pluginArgs = (brain: Brain): string[] => brain.pluginDirs.flatMap(d => ['--plugin-dir', d])

/** `backgrounded · e2181fcb · test-a` → the short id. */
export const launchedId = (stdout: string): string | null => /backgrounded\s*·\s*([0-9a-f]{8})/.exec(stdout)?.[1] ?? null

async function expandHome($: EngineInterface, path: string): Promise<string> {
  return path.startsWith('~') ? `${(await $.env.get('HOME')) ?? ''}${path.slice(1)}` : path
}

/**
 * A folder as the person or the model gave it: an `@` mention (`@/Users/me/php/redcap`, `@~/php`, the pane's New
 * fills one so the prompt's typeahead lists folders) or a plain path; `~` expanded, no trailing slash.
 */
export async function resolveFolder($: EngineInterface, raw: string): Promise<string> {
  return (await expandHome($, raw.trim().replace(/^@/, ''))).replace(/\/+$/, '')
}

/** What the pane's New puts in the prompt: the folder as an `@` mention, caret after its slash (DECISIONS "New"). */
export const newSessionPrompt = (folder: string): string => `Start a session in @${folder.replace(/\/+$/, '')}/`

export type StartArgs = {
  folder: string
  title: string
  prompt: string
  place?: 'share' | 'worktree'
  /** A hand-off into a new session is decided and logged as `handoff`, with its own question. */
  as?: 'start' | 'handoff'
  question?: string
  after?: () => Promise<string>
}

export async function start($: EngineInterface, brain: Brain, args: StartArgs): Promise<string> {
  const folder = await resolveFolder($, args.folder)
  const title = clip(args.title, 40)
  if (folder === '' || title === '' || args.prompt.trim() === '') return 'fleet_start needs folder, title and prompt.'
  if (findSensitive(`${title}\n${args.prompt}`).length > 0) return 'The title or first prompt looks like it holds PHI or a secret. Rewrite it.'
  if (!(await $.fs.exists(folder))) return `No folder at ${folder}.`

  const rows = await fleetRows($, brain)
  const busy = rows.filter(r => r.cwd === folder)
  const isGit = (await $.process.run(['git', '-C', folder, 'rev-parse', '--is-inside-work-tree']).catch(() => null))?.exitCode === 0
  if (busy.length > 0 && isGit && args.place === undefined) {
    return (
      `${busy.map(r => `"${r.name}"`).join(', ')} already work${busy.length === 1 ? 's' : ''} in ${folder}, a git repo. ` +
      'Ask the person (AskUserQuestion): share the folder, or a new worktree? Then call fleet_start again with place.'
    )
  }
  if (args.place === 'worktree') {
    return 'A new worktree is not available yet: it waits on spike S8 (DECISIONS.md). Offer to share the folder instead.'
  }

  return act($, brain, {
    action: args.as ?? 'start',
    targetName: title,
    payload: `${folder}\n${args.prompt}`,
    question:
      args.question ??
      `Start a background session "${title}" in ${folder}${busy.length > 0 ? ' (shared with a live session)' : ''}, first prompt: "${clip(args.prompt, 300)}"?`,
    run: async () => {
      const started = await launch($, brain, folder, title, args.prompt)
      return args.after === undefined ? started : `${started}\n${await args.after()}`
    },
  })
}

async function launch($: EngineInterface, brain: Brain, folder: string, title: string, prompt: string): Promise<string> {
  const r = await claudeCli($, ['--bg', '--name', title, ...pluginArgs(brain), prompt], folder, 60_000)
  const out = `${r.stdout}\n${r.stderr}`
  if (/Workspace not trusted/i.test(out)) {
    throw new Error(`${folder} is not trusted yet. Ask the person to run "cd ${folder} && claude" once, accept the trust prompt, then /exit, and try again.`)
  }
  const id = launchedId(out)
  if (r.exitCode !== 0 || id === null) throw new Error(`claude --bg did not start it: ${clip(out, 300)}`)
  return `Started "${title}" (${id}) in ${folder}. Open it with: claude attach ${id}`
}

/**
 * The worktree a removal would delete with the session, and whether it may (DECISIONS "Stop"): only one the session
 * created (it runs at its root), and only when clean. `problem` says what would be lost; null when nothing is.
 */
async function worktreeGuard($: EngineInterface, row: Row): Promise<{ tree: string | null; problem: string | null }> {
  const tree = ownWorktree(row.card?.where.cwd ?? row.cwd, row.card?.where.worktree ?? null)
  if (tree === null) return { tree, problem: null }
  const check: WorktreeCheck = await checkWorktree($, tree)
  return { tree, problem: check.isClean ? null : check.problems.join('; ') }
}

/** `claude stop` (when it still runs) and `claude rm`, then its card and fleet rename go. Throws when rm refuses. */
async function removeSession($: EngineInterface, row: Row): Promise<{ hadExited: boolean }> {
  const stopped = await claudeCli($, ['stop', row.shortId])
  const removed = await claudeCli($, ['rm', row.shortId])
  if (removed.exitCode !== 0) throw new Error(`claude rm refused: ${clip(`${removed.stdout} ${removed.stderr}`, 300)}`)
  await $.store.delete(`card:${row.sessionId}`)
  const names = await renames($)
  if (row.sessionId in names) {
    delete names[row.sessionId]
    await $.store.set(RENAMES, names)
  }
  return { hadExited: stopped.exitCode !== 0 }
}

/**
 * fleet_stop, and the pane's Remove (`alwaysAsk`, DECISIONS "Remove on click"): one session out of the fleet, stopped
 * first when it runs. Works on a stopped one too.
 */
export async function stop($: EngineInterface, brain: Brain, target: string, opts: { alwaysAsk?: boolean } = {}): Promise<string> {
  const row = await lookup($, brain, target)
  if (typeof row === 'string') return row
  if (row.kind !== 'background') {
    return `"${row.name}" is an interactive session in its own window: the brain can't stop it. Ask the person to close that window.`
  }
  // Only a worktree the session created goes with it; one it merely runs inside (a subfolder) stays, unguarded.
  const { tree, problem } = await worktreeGuard($, row)
  if (tree !== null && problem !== null) {
    return (
      `Refused: removing "${row.name}" would delete its worktree ${tree}, which has work that would be lost:\n` +
      `${problem.split('; ').map(p => `  • ${p}`).join('\n')}\n` +
      'Ask the person: commit it (send the session that instruction), keep the worktree (remove later), or discard.'
    )
  }
  const isStopped = row.activity === 'ended'
  const verb = isStopped ? 'Remove' : 'Stop and remove'
  return act($, brain, {
    action: 'stop',
    targetName: row.name,
    payload: row.cwd,
    question: `${verb} ${where(row)}${isStopped ? ' (already stopped)' : ''}${tree === null ? '' : `, and delete its clean worktree ${tree} (its branch is kept)`}? Its conversation stays on disk.`,
    ...(opts.alwaysAsk === true ? { alwaysAsk: true } : {}),
    run: async () => {
      const { hadExited } = await removeSession($, row)
      return `${isStopped ? 'Removed' : 'Stopped and removed'} "${row.name}" (${row.shortId}).${hadExited && !isStopped ? ' (It had already exited.)' : ''}`
    },
  })
}

/**
 * Why a session was left out of "Remove stopped": `why` whole, for the answer the brain reads; `brief`, a few words for
 * the person's question (a worktree's file list there buried the names; seen in the rig).
 */
type Skipped = { row: Row; why: string; brief: string }

/**
 * fleet_remove_stopped, the pane's "Remove stopped (N)": every stopped or finished background session (isRemovable)
 * out of the fleet after ONE confirmation that names them all (DECISIONS "Remove"). Each still goes through the policy
 * (decide, as `stop`: a denied one is skipped and logged denied) and the worktree guard (a worktree with unsaved work is
 * skipped and named). Always confirmed, even where the policy would let a stop run by itself: it removes many at once.
 * One audit line per session: approved, declined, failed or denied.
 */
export async function removeStopped($: EngineInterface, brain: Brain): Promise<string> {
  const candidates = (await fleetRows($, brain)).filter(isRemovable)
  if (candidates.length === 0) return 'No stopped or finished background sessions to remove.'
  const policy = await readPolicy($, brain)
  const t = await iso($)
  const skipped: Skipped[] = []
  const go: { row: Row; tree: string | null; isProd: boolean; verdict: AuditEntry['verdict'] }[] = []
  const entry = (row: Row, verdict: AuditEntry['verdict'], isProd: boolean) => ({
    t, action: 'stop' as const, target: row.name, payloadHash: payloadHash(row.cwd), verdict, isProd,
  })
  const log = (e: Omit<AuditEntry, 'outcome' | 'by' | 'detail'>, outcome: Outcome, by: AuditEntry['by'], detail: string) =>
    audit($, brain, { ...e, outcome, by, detail: clip(detail, 200) }).catch(() => undefined)
  for (const row of candidates) {
    const d = decide(policy, 'stop', { name: row.name, payload: row.cwd })
    if (d.verdict === 'deny') {
      skipped.push({ row, why: `refused by policy: ${d.reason}`, brief: 'refused by policy' })
      await log(entry(row, d.verdict, d.isProd), 'denied', 'policy', `Remove stopped: ${d.reason}`)
      continue
    }
    const { tree, problem } = await worktreeGuard($, row)
    if (problem !== null) {
      skipped.push({ row, why: `its worktree ${tree} has unsaved work: ${problem}`, brief: 'its worktree has unsaved work' })
      continue
    }
    go.push({ row, tree, isProd: d.isProd, verdict: d.verdict })
  }
  const label = (r: Row) => `"${clip(r.name, 40)}" (${r.shortId})`
  const skippedText = skipped.length === 0 ? '' : ` Skipped ${skipped.length}: ${skipped.map(s => `${label(s.row)}, ${s.why}`).join('; ')}.`
  if (go.length === 0) return `Nothing removed.${skippedText}`

  const anyProd = go.some(g => g.isProd)
  const names = go.map(g => `${label(g.row)}${g.row.activity === 'ended' ? '' : ' (finished, still running: stopped first)'}${g.tree === null ? '' : `, with its clean worktree ${g.tree}`}`)
  // One session per line: with the person's ten or more stopped sessions a paragraph buried the names.
  const question =
    `${anyProd ? 'PROD · ' : ''}Remove ${go.length} stopped or finished background session${go.length === 1 ? '' : 's'} from the fleet? ` +
    `${go.length === 1 ? 'Its conversation stays' : 'Their conversations stay'} on disk.\n` +
    names.map(n => `• ${n}`).join('\n') +
    (skipped.length === 0 ? '' : `\nSkipped, not removed:\n${skipped.map(s => `• ${label(s.row)}: ${s.brief}`).join('\n')}`)
  let answer = ''
  try {
    answer = await $.ui.ask(question, { options: [CANCEL, CONFIRM], header: anyProd ? 'PROD' : 'Fleet' })
  } catch {
    answer = ''
  }
  // Confirmed whatever the policy said for one stop: the person saw one question for all of them.
  if (answer !== CONFIRM) {
    for (const g of go) await log(entry(g.row, 'confirm', g.isProd), 'declined', 'user', 'Remove stopped')
    return `The person declined. Nothing was removed.${skippedText}`
  }

  // Each is checked again just before it goes: one resumed or asking since the question stays.
  const now = new Map((await fleetRows($, brain)).map(r => [r.sessionId, r]))
  const removed: Row[] = []
  const failed: Skipped[] = []
  for (const g of go) {
    const fresh = now.get(g.row.sessionId)
    if (fresh === undefined || !isRemovable(fresh)) {
      const why = fresh === undefined ? 'no longer listed' : 'it resumed or asks for you since the question'
      skipped.push({ row: g.row, why, brief: why })
      continue
    }
    try {
      await removeSession($, g.row)
      removed.push(g.row)
      await log(entry(g.row, 'confirm', g.isProd), 'approved', 'user', 'Remove stopped')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      failed.push({ row: g.row, why: msg, brief: msg })
      await log(entry(g.row, 'confirm', g.isProd), 'failed', 'user', `Remove stopped: ${msg}`)
    }
  }
  const parts = [
    removed.length === 0 ? 'Nothing removed.' : `Removed ${removed.length}: ${removed.map(label).join(', ')}.`,
    skipped.length === 0 ? '' : `Skipped ${skipped.length}: ${skipped.map(s => `${label(s.row)}, ${s.why}`).join('; ')}.`,
    failed.length === 0 ? '' : `Failed ${failed.length}: ${failed.map(f => `${label(f.row)}, ${f.why}`).join('; ')}.`,
  ]
  return parts.filter(Boolean).join(' ')
}

// --- hand-off (SPEC flow 5) ----------------------------------------------------------------

export const BRIEF_REQUEST = [
  'The fleet brain asks for a hand-off brief of this session, for another session to continue the work.',
  'Reply with SendMessage to the sender of this message (its `from` address), in this shape:',
  'Goal: … / State: … / Key files: … / Open fix-ledger items: … / Next step: …',
  'Keep it under 25 lines. No PHI, record values, participant details or secrets. Do not change anything else.',
].join('\n')

export async function handoffRequest($: EngineInterface, brain: Brain, source: string): Promise<string> {
  const row = await lookup($, brain, source)
  if (typeof row === 'string') return row
  // The source writes the brief: with its process gone there is nobody to write it (DECISIONS "Stopped").
  if (row.activity === 'ended') return stoppedMessage(row, 'ask it for a brief again')
  return act($, brain, {
    action: 'handoff',
    targetName: row.name,
    payload: BRIEF_REQUEST,
    question: `Ask ${where(row)} for a hand-off brief? It only writes a summary and sends it back here.`,
    run: async () => {
      const r = await $.session.send({ to: { sessionId: row.sessionId }, text: BRIEF_REQUEST })
      if (!r.isDelivered) throw new Error(r.reason)
      return `Asked "${row.name}" for a brief. It arrives here as a message: show it to the person, let them edit it, then call fleet_handoff with action "deliver".`
    },
  })
}

export const slug = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'handoff'

export async function handoffDeliver(
  $: EngineInterface,
  brain: Brain,
  args: { brief: string; target?: string; folder?: string; title?: string },
): Promise<string> {
  const brief = args.brief.trim()
  if (brief === '') return 'No brief to deliver.'
  const kinds = findSensitive(brief)
  if (kinds.length > 0) return `The brief looks like it holds ${kinds.join(', ')}. Remove that, show the person the result, then deliver again.`
  const save = async (to: string) => {
    const stamp = (await iso($)).replace(/[:.]/g, '-')
    const path = `${brain.home}/handoffs/${stamp}-${slug(to)}.md`
    await $.fs.write(path, `# Hand-off to ${to}\n\n${brief}\n`)
    return path
  }
  const text = `Hand-off brief from the fleet brain. Continue this work:\n\n${brief}`
  if (args.target !== undefined && args.target.trim() !== '') {
    const row = await lookup($, brain, args.target)
    if (typeof row === 'string') return row
    return act($, brain, {
      action: 'handoff',
      targetName: row.name,
      payload: brief,
      question: `Send the hand-off brief (${brief.split('\n').length} lines) to ${where(row)} for it to continue?`,
      run: async () => {
        const r = await $.session.send({ to: { sessionId: row.sessionId }, text })
        if (!r.isDelivered) throw new Error(r.reason)
        return `Brief sent to "${row.name}" and saved to ${await save(row.name)}.`
      },
    })
  }
  if (args.folder !== undefined && args.title !== undefined) {
    const title = args.title
    const folder = await resolveFolder($, args.folder)
    return start($, brain, {
      folder,
      title,
      prompt: text,
      place: 'share',
      as: 'handoff',
      question: `Start a new background session "${clip(title, 40)}" in ${folder} with the hand-off brief (${brief.split('\n').length} lines) as its first prompt?`,
      after: async () => `Brief saved to ${await save(title)}.`,
    })
  }
  return 'Say where it goes: target (a live session), or folder and title (a new session).'
}

// --- migration (SPEC flow 7) ---------------------------------------------------------------

type Plan = { sessionId: string; cwd: string; name: string }

export async function migrateList($: EngineInterface, brain: Brain): Promise<string> {
  const rows = await fleetRows($, brain)
  const interactive = rows.filter(r => r.kind === 'interactive')
  const plans: Record<string, Plan> = {}
  for (const r of interactive) {
    const proposed = r.card?.source === 'self' && r.card.title !== '' ? r.card.title : r.nativeName || r.name
    plans[r.sessionId] = { sessionId: r.sessionId, cwd: r.cwd, name: proposed }
  }
  await $.store.set(MIGRATIONS, plans)
  const nowMs = await $.clock.now()
  const stale = rows.filter(r => r.kind === 'background' && r.agentState === 'blocked' && nowMs - r.startedAt > 30 * 86_400_000)
  const lines = interactive.map(r => `• ${plans[r.sessionId]?.name} — ${r.sessionId} — ${r.cwd}`)
  return [
    `${interactive.length} interactive session(s) can move to the background. For each: agree the name with the person,`,
    'have them close that window (or /exit), then call fleet_migrate with action "run", the sessionId and the name.',
    ...lines,
    stale.length === 0
      ? ''
      : `\nStale background sessions (blocked, 30d+), offer to stop each with fleet_stop: ${stale.map(r => `"${r.name}" (${r.shortId})`).join(', ')}`,
  ].join('\n')
}

export async function migrateRun($: EngineInterface, brain: Brain, sessionId: string, name: string): Promise<string> {
  const plans = ((await $.store.get(MIGRATIONS)) as Record<string, Plan> | undefined) ?? {}
  const plan = plans[sessionId]
  if (plan === undefined) return 'No migration plan for that session id: call fleet_migrate with action "list" first.'
  const clean = clip(name || plan.name, 40)
  if (findSensitive(clean).length > 0) return 'That name looks like it holds PHI or a secret. Pick another.'
  // Resuming a session that is still running starts a copy (DECISIONS S6): its window must be closed first.
  const live = (await listAgents($)).find(a => a.sessionId === sessionId)
  if (live !== undefined && live.kind === 'interactive') {
    return `"${live.name}" is still open in its window. Ask the person to close it (or /exit there), then run this again.`
  }
  if (live !== undefined) return `"${live.name}" already runs in the background.`
  return act($, brain, {
    action: 'migrate',
    targetName: clean,
    payload: plan.cwd,
    question: `Resume session ${sessionId.slice(0, 8)} from ${plan.cwd} in the background as "${clean}", history kept?`,
    run: async () => {
      const r = await claudeCli($, ['--bg', '--resume', sessionId, '--name', clean, ...pluginArgs(brain)], plan.cwd, 60_000)
      const out = `${r.stdout}\n${r.stderr}`
      if (/Workspace not trusted/i.test(out)) throw new Error(`${plan.cwd} is not trusted: have the person run "cd ${plan.cwd} && claude" once.`)
      const id = launchedId(out)
      if (id === null) throw new Error(`claude --bg --resume did not start it: ${clip(out, 300)}`)
      const now = (await listAgents($)).find(a => a.sessionId === sessionId)
      if (now === undefined) {
        throw new Error(`it started as ${id}, but under a new id: check claude agents (the copy keeps the history)`)
      }
      delete plans[sessionId]
      await $.store.set(MIGRATIONS, plans)
      return `Migrated: "${clean}" (${id}) runs in the background with its history. Open it with: claude attach ${id}`
    },
  })
}
