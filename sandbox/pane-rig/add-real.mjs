// Pane rig: puts one real, throwaway test-* session into the fake fleet as a finished (Review) item, so that Read
// and Open can attach to it for real. bin/claude lets `claude attach` through only for the id in out/attach-ok.
//   node add-real.mjs <store.json> [--keep-card]   # reads out/attach-ok; stop the rig brain first
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RIG = dirname(fileURLToPath(import.meta.url))
const id = readFileSync(join(RIG, 'out/attach-ok'), 'utf8').trim()
const all = JSON.parse(execFileSync(`${process.env.HOME}/.local/bin/claude`, ['agents', '--json', '--all'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString())
const agent = all.find(a => a.id === id || a.sessionId?.startsWith(id))
if (!agent || !/^test-/.test(agent.name)) throw new Error(`no test-* session ${id}`)

const agents = JSON.parse(readFileSync(join(RIG, 'out/agents.json'), 'utf8')).filter(a => a.sessionId !== agent.sessionId)
writeFileSync(join(RIG, 'out/agents.json'), JSON.stringify([agent, ...agents], null, 1))

const store = process.argv[2]
// --keep-card: the session writes its own card (it runs this fleet with --plugin-dir); add it to the fleet only.
if (process.argv.includes('--keep-card')) {
  console.log(`added ${agent.name} (${id}), its own card kept`)
  process.exit(0)
}
const data = JSON.parse(readFileSync(store, 'utf8'))
const now = Date.now()
data[`card:${agent.sessionId}`] = {
  v: 1, sessionId: agent.sessionId, kind: 'background', title: agent.name, source: 'self', topic: 'Rollout report (test)',
  state: 'Rollout report: summary, five findings and a next step (the full reply is in its transcript)',
  needsMe: { reason: 'finished', since: new Date(now - 3 * 60_000).toISOString() }, activity: 'idle',
  where: { cwd: agent.cwd, repoRoot: null, branch: null, worktree: null }, who: null, ticket: null, pids: [], ledgerOpen: 0,
  startedAt: new Date(agent.startedAt).toISOString(), updatedAt: new Date(now).toISOString(), selfReportedAt: null, endedAt: null,
}
writeFileSync(store, JSON.stringify(data))
console.log(`added ${agent.name} (${id}) as a Review item`)
