// "Guard, then clean" (SPEC §3, flow 6): what stopping a worktree session would lose.
import type { EngineInterface } from 'claude-code'

export type WorktreeCheck = { isClean: boolean; problems: string[] }

/**
 * The worktree a session owns, the one `claude rm` deletes with it: a session runs at the root of the worktree it
 * created (`claude -w`, EnterWorktree). A session in a subfolder of a worktree didn't create it, and `claude rm` leaves
 * it (seen: a session in `<worktree>/sub`, stopped and removed, left the worktree), so stopping it guards nothing and
 * deletes nothing: null. `worktree` is the card's (the git top level of its folder).
 */
export function ownWorktree(cwd: string, worktree: string | null): string | null {
  if (worktree === null) return null
  const norm = (p: string) => p.replace(/\/+$/, '')
  return norm(cwd) === norm(worktree) ? worktree : null
}

/**
 * Pure: `git status --porcelain` output and the commits no other branch or remote holds → what would be lost.
 * Only counts and file names, never contents.
 */
export function worktreeProblems(porcelain: string, unpublished: string): string[] {
  const changed = porcelain.split('\n').filter(l => l.trim() !== '')
  const commits = unpublished.split('\n').filter(l => l.trim() !== '')
  const problems: string[] = []
  if (changed.length > 0) {
    const names = changed.slice(0, 5).map(l => l.slice(3).trim())
    problems.push(`${changed.length} uncommitted change(s): ${names.join(', ')}${changed.length > 5 ? ', …' : ''}`)
  }
  if (commits.length > 0) {
    problems.push(`${commits.length} commit(s) on no other branch and no remote: ${commits.slice(0, 3).join('; ')}${commits.length > 3 ? '; …' : ''}`)
  }
  return problems
}

async function git($: EngineInterface, cwd: string, args: string[]) {
  return $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 15_000 })
}

/** Reads the worktree with git. Any failure to read counts as not clean: the guard refuses rather than guesses. */
export async function checkWorktree($: EngineInterface, path: string): Promise<WorktreeCheck> {
  try {
    const status = await git($, path, ['status', '--porcelain'])
    if (status.exitCode !== 0) return { isClean: false, problems: [`git status failed in ${path}`] }
    const head = (await git($, path, ['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim()
    const refs = (await git($, path, ['for-each-ref', '--format=%(refname)', 'refs/heads'])).stdout
      .split('\n')
      .map(r => r.trim())
      .filter(r => r !== '' && r !== head)
    const log = await git($, path, ['log', '--oneline', 'HEAD', '--not', '--remotes', ...refs])
    if (log.exitCode !== 0) return { isClean: false, problems: [`git log failed in ${path}`] }
    const problems = worktreeProblems(status.stdout, log.stdout)
    return { isClean: problems.length === 0, problems }
  } catch (err) {
    return { isClean: false, problems: [`could not read ${path}: ${String(err)}`] }
  }
}
