// Pane rig: writes a fake fleet of 14 sessions (out/agents.json, what the bin/claude shim answers for
// `claude agents --json`) and, given a store file, merges their cards into it.
//   node make-fleet.mjs                       # agents.json only
//   node make-fleet.mjs <store.json>          # plus the cards (stop the rig brain first)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RIG = dirname(fileURLToPath(import.meta.url))
const HOME = process.env.HOME
const now = Date.now()
const min = 60_000
const iso = ms => new Date(ms).toISOString()

// name, folder, kind, agent state, card: [activity, needs reason, tool, waited min, branch, state line]
const FLEET = [
  ['OOM restarts on som-prod', 'php/redcap-deploy-gcp', 'background', 'blocked', ['waiting', 'permission', 'Bash', 12, 'fix/oom-limits', 'Raising the memory limit on the web pods; needs kubectl']],
  ['Jen request', 'php/redcap', 'interactive', 'idle', ['waiting', 'question', undefined, 40, 'main', 'Asked which survey queue setting to keep']],
  ['SSO renewal', 'php/redcapcloud', 'background', 'idle', ['idle', 'finished', undefined, 125, 'sso-cert-2027', 'New SAML cert installed and tested on staging']],
  ['Survey invite bounce', 'php/redcap-mailer', 'background', 'blocked', ['waiting', 'error', undefined, 3, 'main', 'SMTP relay refused the test batch']],
  ['REDCap upgrade 15.2', 'php/redcap', 'background', 'working', ['busy', null, undefined, 0, 'upgrade-15.2', 'Running the migration tests']],
  ['claude-fleet', 'claude-fleet', 'background', 'working', ['busy', null, undefined, 0, 'worktree-fleet-pane', 'Making the pane rows roomier']],
  ['EM security review', 'php/em-autonotify', 'background', 'working', ['busy', null, undefined, 0, 'review', 'Psalm taint scan, 3 of 9 hooks done']],
  ['Data dictionary diff', 'php/dd-tools', 'background', 'working', ['busy', null, undefined, 0, 'main', 'Comparing PID 1342 against PID 2210']],
  ['PICD SOW', 'docs/picd', 'interactive', 'idle', ['idle', null, undefined, 0, null, 'SOW draft sent for review']],
  ['MLM Lexie questions', 'docs/mlm', 'background', 'idle', ['idle', null, undefined, 0, null, 'Answered the API rate questions']],
  ['Alerts cron audit', 'php/redcap-deploy-gcp', 'background', 'idle', ['idle', null, undefined, 0, 'main', 'Cron schedule documented']],
  ['redcap-deploy-gcp-8e', 'php/redcap-deploy-gcp', 'background', 'idle', null],
  ['Helm chart bump', 'php/redcap-helm', 'background', 'idle', ['idle', null, undefined, 0, 'chart-4.1', 'Chart 4.1 ready, waiting for the window']],
  ['Old export cleanup', 'scratch/exports', 'interactive', 'idle', ['idle', null, undefined, 0, null, 'Deleted 14 stale export folders']],
  // Idled out (state "done", no pid, no status, as agents --all shows it); its card still says idle.
  ['Cloud Armor prod preview', 'php/redcap-deploy-gcp', 'background', 'done', ['idle', null, undefined, 0, 'main', 'Preview policy staged on prod; waiting for the go-ahead'], 'gone'],
]

// SCENARIO=review: what the person saw on 2026-12-08: two finished sessions with long results, the rest idle.
if (process.env.SCENARIO === 'review') {
  FLEET.splice(0, FLEET.length,
    ['r2p2 Cloud Armor rollout', 'php/r2p2-infra', 'background', 'idle', ['idle', 'finished', undefined, 45, 'cloud-armor',
      'Policy + LB built and tested; waiting on DNS owner for cert CNAMEs, then flip the frontend and watch the 403 rate for an hour']],
    ['Fleet pane: clearer session rows', 'claude-fleet', 'background', 'idle', ['idle', 'finished', undefined, 5, 'worktree-fleet-pane',
      'Done: 3 commits pushed on worktree-fleet-pane-roomy-rows, not merged; draft PR #1 open for review with screenshots']],
    ...FLEET.slice(4).map(([n, f, k, , c]) => [n, f, k, 'idle', c === null ? null : ['idle', null, undefined, 0, c[4], c[5]]]))
}

const hex = i => (0x1ab7a221 + i * 0x01f3c5d7).toString(16).slice(-8)
const agents = []
const cards = {}
FLEET.forEach(([name, folder, kind, state, c, gone], i) => {
  const shortId = hex(i)
  const sessionId = `${shortId}-0000-4000-8000-00000000000${i % 10}`
  const cwd = `${HOME}/${folder}`
  const startedAt = now - (i + 1) * 47 * min
  // A live background session has its process: pid and status. One that idled out has neither.
  agents.push(kind === 'background'
    ? gone === 'gone'
      ? { id: shortId, sessionId, name, kind, state, cwd, startedAt }
      : { id: shortId, sessionId, name, kind, state, status: state === 'working' ? 'busy' : 'idle', pid: 5000 + i, cwd, startedAt }
    : { sessionId, name, kind, status: state, pid: 4000 + i, cwd, startedAt })
  if (c === null) return
  const [activity, reason, tool, waited, branch, line] = c
  cards[`card:${sessionId}`] = {
    v: 1, sessionId, kind, title: name, source: 'self', topic: line, state: line,
    needsMe: reason === null ? null : { reason, since: iso(now - waited * min), ...(tool ? { tool } : {}) },
    activity, where: { cwd, repoRoot: branch === null ? null : cwd, branch, worktree: null },
    // How long it has been working or idle (the pane's age); EM security review has written nothing for 45 minutes
    // while working, so it draws as quiet.
    who: null, ticket: null, pids: [], ledgerOpen: 0, startedAt: iso(startedAt),
    updatedAt: iso(now - (name === 'EM security review' ? 45 : 1) * min),
    activitySince: iso(now - (activity === 'busy' ? 12 + i * 9 : 60 + i * 37) * min),
    selfReportedAt: iso(now - min), endedAt: null,
  }
})

mkdirSync(join(RIG, 'out'), { recursive: true })
writeFileSync(join(RIG, 'out/agents.json'), JSON.stringify(agents, null, 1))
console.log(`wrote ${agents.length} sessions to out/agents.json`)

const store = process.argv[2]
if (store) {
  let data = {}
  try { data = JSON.parse(readFileSync(store, 'utf8')) } catch {}
  writeFileSync(store, JSON.stringify({ ...data, ...cards }))
  console.log(`merged ${Object.keys(cards).length} cards into ${store}`)
}
