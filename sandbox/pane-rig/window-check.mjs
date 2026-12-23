// The brain's window by itself: scripts/brain.tmux.conf with two small programs in place of the brain and the session on
// its left. Each logs what it is sent, so this tells which side gets a click, a drag or a key, and which side closes.
// No Claude, no model turn, nothing of the person's: two tmux servers of its own, about 15 seconds.
//   node sandbox/pane-rig/window-check.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RIG = dirname(fileURLToPath(import.meta.url))
const OUT = join(RIG, 'out', 'window-check')
const CONF = join(RIG, '..', '..', 'scripts', 'brain.tmux.conf')
const [COLUMNS, ROWS, LEFT] = [120, 20, 70]
const env = { ...process.env, TMUX: undefined, TMUX_PANE: undefined }

const tmux = (server, ...args) => execFileSync('tmux', ['-L', server, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const outer = (...args) => tmux('window-check-out', ...args) // plays the terminal window
const inner = (...args) => tmux('window-check-in', ...args) // the split in it
const quietly = f => { try { f() } catch { /* not running */ } }
const sleep = ms => new Promise(r => setTimeout(r, ms))

// A side: takes the mouse as Claude Code does (press, release, drag; SGR), and logs its input as JSON lines.
const SIDE = `
const fs = require('node:fs'), log = process.argv[1]
process.stdin.setRawMode(true)
process.stdout.write('\\x1b[?1002h\\x1b[?1006h' + log.split('/').pop())
process.stdin.on('data', d => fs.appendFileSync(log, JSON.stringify(d.toString()) + '\\n'))
setInterval(() => {}, 1000)`
const sideFile = join(OUT, 'side.cjs')
const logOf = side => join(OUT, side)
const side = name => `node ${sideFile} ${logOf(name)}`
/** What a side was sent since the last look: mouse events as `down 5,3`, `drag 9,3`, `up 9,3`; keys as they are. */
function got(name) {
  const text = readFileSync(logOf(name), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).join('')
  writeFileSync(logOf(name), '')
  return text.replace(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g, (_, b, x, y, end) => ` ${end === 'm' ? 'up' : Number(b) & 32 ? 'drag' : Number(b) >= 64 ? 'wheel' : 'down'} ${x},${y}`).trim()
}
const mouse = (b, x, y, end = 'M') => outer('send-keys', '-t', 'w', '-l', `\x1b[<${b};${x};${y}${end}`)
async function click(x, y) {
  mouse(0, x, y)
  mouse(0, x, y, 'm')
  await sleep(60)
}
/** A press at the first point, the button held over the others, let go at the last. */
async function drag(...points) {
  mouse(0, ...points[0])
  for (const p of points.slice(1)) {
    mouse(32, ...p)
    await sleep(20)
  }
  mouse(0, ...points.at(-1), 'm')
  await sleep(120)
}
const panes = () => inner('list-panes', '-t', 'fleet', '-F', '#{@fleet} #{pane_width} #{?pane_active,keys,}').split('\n').map(l => l.trim())
const active = () => panes().find(p => p.endsWith('keys'))?.split(' ')[0]
const says = () => outer('capture-pane', '-p', '-t', 'w')
const hasTitles = () => says().split('\n')[0].startsWith('──')
async function openLeft(command = side('left'), title = 'some session') {
  writeFileSync(logOf('left'), '')
  const id = inner('split-window', '-h', '-b', '-P', '-F', '#{pane_id}', '-l', String(LEFT), '-t', 'fleet', command)
  inner('set-option', '-p', '-t', id, '@fleet', 'left', ';', 'set-option', '-p', '-t', id, '@title', title)
  await sleep(350)
  got('left')
  got('brain')
  return id
}

let failed = 0
function check(what, actual, expected) {
  const isOk = JSON.stringify(actual) === JSON.stringify(expected)
  if (!isOk) failed++
  console.log(`${isOk ? 'ok  ' : 'FAIL'} ${what}${isOk ? '' : `\n       expected ${JSON.stringify(expected)}\n       got      ${JSON.stringify(actual)}`}`)
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
writeFileSync(sideFile, SIDE.replace('process.argv[1]', 'process.argv[2]'))
writeFileSync(logOf('brain'), '')
for (const server of ['window-check-out', 'window-check-in']) quietly(() => tmux(server, 'kill-server'))
try {
  outer('-f', '/dev/null', 'new-session', '-d', '-s', 'w', '-x', String(COLUMNS), '-y', String(ROWS),
    `tmux -L window-check-in -f ${CONF} new-session -s fleet '${side('brain')}'`)
  await sleep(700)
  inner('set-option', '-p', '-t', 'fleet', '@fleet', 'brain', ';', 'set-option', '-p', '-t', 'fleet', '@title', 'Fleet brain')

  // Rows: the titles take the first one. Columns: the left side 1-70, the border 71, the brain's side from 72.
  let left = await openLeft()
  check('the session gets the keyboard as it opens, and each side a title', [active(), hasTitles()], ['left', true])

  await click(80, 5)
  check('a click on the list is one press there', [got('brain'), got('left'), active()], ['down 9,4 up 9,4', '', 'brain'])
  await click(80, 5)
  await click(80, 5)
  await sleep(400) // tmux tells a double click only then
  check('a double click is two presses, and moves the keyboard no more', [got('brain'), got('left'), active()], ['down 9,4 up 9,4 down 9,4 up 9,4', '', 'brain'])
  inner('select-pane', '-t', left)
  await click(80, 5)
  inner('select-pane', '-t', left) // the click opened something on the left: its keyboard stays there
  await sleep(400)
  check('what a click opened keeps the keyboard', active(), 'left')
  got('brain')

  await drag([5, 6], [20, 6], [40, 7])
  check('a drag inside the left side stays there', [got('left'), got('brain')], ['down 5,5 drag 20,5 drag 40,6 up 40,6', ''])
  await drag([5, 6], [40, 6], [71, 7], [90, 8])
  check('a drag that ends over the list ends at the edge of the left side, on the row of the mouse', [got('left'), got('brain')], ['down 5,5 drag 40,5 drag 70,7 up 1,1', ''])
  await drag([5, 6], [40, 7], [71, 7])
  check('one that ends on the border ends where it was', [got('left'), got('brain')], ['down 5,5 drag 40,6 up 1,1', ''])
  await drag([5, 6], [40, 7], [40, 1])
  check('one that ends on the title over it does too', [got('left'), got('brain')], ['down 5,5 drag 40,6 up 1,1', ''])
  check('and none of them moves the border', panes(), ['left 70 keys', 'brain 49'])
  await drag([90, 6], [80, 6], [60, 8])
  check('a drag from the list ends at the edge of its own side', [got('brain'), got('left')], ['down 19,5 drag 9,5 drag 1,7 up 1,1', ''])

  await drag([71, 6], [66, 6], [61, 6])
  check('the border itself can be dragged: neither side hears of it, and no keyboard moves', [panes()[0].split(' ')[1], got('left'), got('brain'), active()], ['60', '', '', 'brain'])
  inner('resize-pane', '-t', left, '-x', String(LEFT))

  await click(10, 1)
  check('a click on a title gives that side the keyboard, and the app hears nothing', [active(), got('left'), got('brain')], ['left', '', ''])
  await click(90, 1)
  check('on the other one too', active(), 'brain')

  mouse(64, 90, 6)
  await sleep(60)
  check('the wheel goes to the side under it and moves no keyboard', [got('brain'), got('left'), active()], ['wheel 19,5', '', 'brain'])
  outer('send-keys', '-t', 'w', 'F6')
  await sleep(100)
  check('F6 moves the keyboard to the other side', active(), 'left')
  outer('send-keys', '-t', 'w', '-l', 'hello')
  outer('send-keys', '-t', 'w', 'C-b')
  await sleep(100)
  check('every other key goes to the side with the keyboard, tmux’s own prefix too', [got('left'), got('brain')], ['hello\x02', ''])

  for (const title of ['✳ some session', 'fix claude agents', '✳ fix claude agents']) inner('select-pane', '-t', left, '-T', title)
  await sleep(150)
  check('a session with a name like the one of Claude Code’s own list stays open', panes().length, 2)
  inner('select-pane', '-t', 'fleet:.1') // the keyboard on the brain's side: only the left one may close
  inner('select-pane', '-t', left, '-T', '2 working · claude agents')
  await sleep(150)
  check('Claude Code’s own list closes the left side, and only that', panes(), ['brain 120 keys'])
  check('and the titles go with it', hasTitles(), false)
  left = await openLeft(undefined, 'claude agents')
  inner('select-pane', '-t', left, '-T', 'claude agents')
  await sleep(150)
  check('a session that really has that name stays open', panes().length, 2)
  inner('kill-pane', '-t', left)

  await openLeft(`sh -c 'echo no such session; exit 1'`)
  check('a session that could not open leaves its words and says so in its title', [says().includes('no such session'), says().includes('some session did not open')], [true, true])
  inner('kill-pane', '-t', 'fleet:.0')
  await openLeft(`sh -c 'exit 0'`)
  check('one that is left closes its side, and the titles go with it', [panes(), hasTitles()], [['brain 120 keys'], false])
} finally {
  for (const server of ['window-check-out', 'window-check-in']) quietly(() => tmux(server, 'kill-server'))
}
console.log(failed === 0 ? '\nall good' : `\n${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
