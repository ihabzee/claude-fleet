// Pane rig: what the bin/claude shim answers for `claude agents --json` while real test-* sessions are in the rig
// (split-rig.sh writes their short ids to out/split-ids): those sessions as they are now, then the made-up fleet.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'out')
const ids = readFileSync(join(OUT, 'split-ids'), 'utf8').split('\n').map(l => l.trim()).filter(Boolean)
const live = JSON.parse(
  execFileSync(`${process.env.HOME}/.local/bin/claude`, ['agents', '--json', '--all'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(),
)
const real = live.filter(a => ids.includes(a.id) && /^test-/.test(a.name ?? ''))
process.stdout.write(JSON.stringify([...real, ...JSON.parse(readFileSync(join(OUT, 'agents.json'), 'utf8'))]))
