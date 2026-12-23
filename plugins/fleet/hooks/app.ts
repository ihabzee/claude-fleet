// A session with a window of its own (not a background one) can't open on the left: it runs in Terminal, or in an
// editor's terminal. Which app that is, from its process's parents. Pure.
import type { HostApp } from '../types'

/** Every process, its parent and its executable's path: what hostApp reads. */
export const PS_ALL = ['ps', '-axo', 'pid=,ppid=,comm=']

/** The app a process runs in: the nearest parent inside an .app bundle (macOS), the outer bundle when they nest. */
export function hostApp(ps: string, pid: number): HostApp | null {
  const table = new Map<number, { parent: number; path: string }>()
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m !== null) table.set(Number(m[1]), { parent: Number(m[2]), path: m[3] ?? '' })
  }
  const seen = new Set<number>()
  for (let p = pid; p > 1 && !seen.has(p); p = table.get(p)?.parent ?? 0) {
    seen.add(p)
    const bundle = /^(\/.*?([^/]+)\.app)\//.exec(table.get(p)?.path ?? '')
    if (bundle !== null) return { path: bundle[1] ?? '', name: bundle[2] ?? '' }
  }
  return null
}
