// The split, run (split.ts says what to ask tmux): which window this brain is shown in, what its left side shows, and
// changing that. Nothing here acts on a session: a left side is one more `claude attach`, as in any terminal tab.
import type { EngineInterface } from 'claude-code'

import { clip } from './card'
import {
  closePane,
  focusPane,
  isShortId,
  LIST_PANES,
  markLeft,
  MIN_SPLIT_COLUMNS,
  openLeft,
  parsePanes,
  replaceLeft,
  splitSocket,
  TMUX_BINS,
  type Shown,
  type Split,
} from './split'

type Answer = { isOk: boolean; out: string; err: string }

/** The tmux that answered last; the others are tried only until one does. */
let found: string | undefined
let isMissing = false

/** False once a look found no tmux on this Mac: then there is no split to be had before it is installed. */
export const hasTmux = (): boolean => !isMissing

/** Runs tmux on this brain's own server. Null outside a background session, and without tmux. */
async function tmux($: EngineInterface, args: string[]): Promise<Answer | null> {
  const socket = splitSocket(await $.env.get('CLAUDE_JOB_DIR').catch(() => undefined))
  if (socket === null) return null
  for (const bin of found === undefined ? TMUX_BINS : [found]) {
    try {
      const r = await $.process.run([bin, '-L', socket, ...args], { timeoutMs: 5000 })
      found = bin
      isMissing = false
      return { isOk: r.exitCode === 0, out: r.stdout, err: r.stderr.trim() }
    } catch {
      // not there: the next place
    }
  }
  isMissing = found === undefined
  return null
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * One look at the window, or one change to it, at a time: a look that began before a click ends must not undo what the
 * click did. Never call it from inside itself (it would wait on itself).
 */
export function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn)
  queue = run.catch(() => undefined)
  return run
}

/** The brain's window as it is now; null when the brain is shown some other way (`claude attach`, a phone, no tmux). */
export async function readSplit($: EngineInterface): Promise<Split | null> {
  const r = await tmux($, LIST_PANES)
  return r?.isOk === true ? parsePanes(r.out) : null
}

export const TOO_NARROW = `Too narrow to open it here: make the window ${MIN_SPLIT_COLUMNS} columns or wider.`

const failure = (r: Answer | null): string => `It didn't open on the left: ${clip(r?.err.split('\n')[0] || 'tmux did not answer', 90)}`

/**
 * Shows a session on the left, with the keyboard: in the left side there is, or a new one. The one already there only
 * gets the keyboard, or another try when it could not open. Answers why it couldn't, in the pane's words, or null when
 * it did.
 */
export async function showLeft($: EngineInterface, s: Split, r: Shown, home: string): Promise<string | null> {
  if (!isShortId(r.shortId)) return `It didn't open on the left: "${clip(r.shortId, 20)}" is not a session id.`
  if (s.left !== null) {
    const isSame = s.left.sessionId === r.sessionId && !s.left.isDead
    const a = await tmux($, isSame ? focusPane(s.left.pane) : replaceLeft({ ...s, left: s.left }, r, home))
    return a?.isOk === true ? null : failure(a)
  }
  if (s.width < MIN_SPLIT_COLUMNS) return TOO_NARROW
  const opened = await tmux($, openLeft(s, r, home))
  if (opened?.isOk !== true) return failure(opened)
  const marks = markLeft(opened.out, s, r)
  const marked = marks === null ? null : await tmux($, marks)
  if (marked?.isOk === true) return null
  // A side nobody could name again would stay for good: close it. Its id is tmux's own and not the brain's (markLeft).
  if (marks !== null) await tmux($, closePane(opened.out.trim()))
  return failure(marked)
}

/** Gives the keyboard to the left side, if there is one. */
export async function typeLeft($: EngineInterface, s: Split | null): Promise<void> {
  if (s !== null && s.left !== null) await tmux($, focusPane(s.left.pane))
}

/** Closes the left side, if there is one: the brain has the whole window again. The session keeps running. */
export async function closeLeft($: EngineInterface, s: Split | null): Promise<void> {
  if (s !== null && s.left !== null) await tmux($, closePane(s.left.pane))
}
