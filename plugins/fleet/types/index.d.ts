// fleet's contract: the card each session keeps in the shared store, and the
// fix-ledger value it reads (fix-ledger owns and writes that one).

/** Why a session needs the person, in digest priority order. */
export type NeedsReason = 'permission' | 'question' | 'error' | 'finished'

export type NeedsMe = {
  reason: NeedsReason
  /** ISO time it started waiting. */
  since: string
  /** The tool whose call caused the wait: its name only, never its input. */
  tool?: string
  /**
   * For a question dialog (AskUserQuestion): what it asks, from the session's own tool call. The first question
   * clipped to 120 characters, its option labels when they fit, `(+N more)` for more questions; the privacy check
   * run over all of it, `ASK_HIDDEN` when that fails. Never an answer. Gone when the dialog is answered or dismissed.
   */
  ask?: string
}

/** What the session is doing, from `session.state` and `session.end`. */
export type Activity = 'busy' | 'waiting' | 'idle' | 'ended'

export type Where = {
  cwd: string
  repoRoot: string | null
  branch: string | null
  /** The worktree folder when the session runs in a linked git worktree, else null. */
  worktree: string | null
}

/**
 * One session's card, stored under `card:<sessionId>` and written only by that session.
 * The brain joins it with `claude agents --json` (native name, kind, state) on read.
 */
export type Card = {
  v: 1
  sessionId: string
  kind: 'background' | 'interactive'
  /** Proposed short name (≤ 40 chars). The native name is set only at launch/migration (DECISIONS S2). */
  title: string
  /** `self` once the session reported through its card tool; `fallback` from the heuristic. */
  source: 'self' | 'fallback'
  topic: string
  state: string
  needsMe: NeedsMe | null
  activity: Activity
  where: Where
  who: string | null
  ticket: string | null
  pids: number[]
  ledgerOpen: number
  startedAt: string
  updatedAt: string
  /**
   * ISO time `activity` last changed (busy, idle, ended): how long a session has been working or idle. Not moved by
   * other writes. Absent on cards written before it existed; readers fall back to `updatedAt`.
   */
  activitySince?: string
  selfReportedAt: string | null
  endedAt: string | null
  /**
   * Why it ended: `clear` (that id never comes back) or the session end's reason (`exit`, `other`, …: a closed
   * window or a stop, which resume under the same id). Absent while live and on cards written before it existed.
   */
  endReason?: string
}

/** One pane row as the brain draws it: a live session joined with its card. */
export type PaneRow = {
  sessionId: string
  shortId: string
  name: string
  kind: 'background' | 'interactive'
  folder: string
  branch: string | null
  status: string
  /** The status from its longest wording to its shortest (fleet.ts statusFits): `status` is the first. */
  statusFits: string[]
  line: string
  /** The detail line's parts, what it does first, then where: `line` is them joined with ` · `. */
  detail: string[]
  /** What it does or asks, alone: what a one-line row shows beside its name. */
  summary: string
  /** Working for a long time with no card write: maybe stuck; its time is drawn as a warning. */
  isQuiet: boolean
  needsReason: NeedsReason | null
  group: string
  /** The card's latest state (or topic), whole: what the bar shows for the selected row. Privacy-checked on the card. */
  result: string
  /** Its process is gone (stopped, or idled out): Open or Read resumes it. */
  isStopped: boolean
  /** What its question dialog asks (NeedsMe.ask), checked and clipped on the card; '' when none waits. */
  ask: string
  /** What the focus view's preview shows: card data only, each field as the card holds it (privacy-checked there). */
  preview: PanePreview
}

/**
 * The focus view's preview of one session: what its card holds and what `claude agents` says, never its transcript.
 * Empty strings and null where the card has nothing (a session without the fleet mod has no card).
 */
export type PanePreview = {
  hasCard: boolean
  title: string
  topic: string
  who: string | null
  ticket: string | null
  pids: number[]
  ledgerOpen: number
  worktree: string | null
  /** How long ago it started and its card last changed: `2h`, `<1m`; '' when unknown. */
  startedAgo: string
  updatedAgo: string
}

declare module 'claude-code' {
  interface PluginState {
    fleet: {
      /** The brain pane's rows, refreshed every few seconds in brain mode. */
      rows: PaneRow[]
      header: string
      group: 'status' | 'project'
      /** The session the pane's action bar acts on, by id; '' once none is (it closed, nothing picked since). */
      selected: string
      /** The brain's own wait (fleet.ts selfLine), '' when it waits on nobody. */
      self: string
      /** The list window, docked or in the focus view: the first item it shows (pane.ts listItems). */
      focusOffset: number
      /**
       * The session the brain's conversation is filtered to, by id (DECISIONS "Filter"); '' shows everything. With
       * `elsewhere`, the turns about other sessions since it went on.
       */
      filter: { sessionId: string; elsewhere: number }
      /** Bumped when rows are tagged, so the transcript rows draw again (thread.ts). */
      threadVersion: number
      /**
       * What the bar says about the last press, for that session: Open or Read couldn't switch this terminal (an
       * attached background brain has none to hand over), a fill is in the prompt, or a Dismiss (`undo`: with an
       * Undo button). Until another press, or `ms` (else a few minutes) pass.
       */
      reach: { sessionId: string; text: string; at: number; ms?: number; undo?: 'dismiss' } | null
      /**
       * Whether Open and Read can switch this terminal to a session: false in a background brain (no terminal to hand
       * over), and after an attach that couldn't; true after one that did. The bar's hint says which.
       */
      canSwitch: boolean
    }
    'fix-ledger': { items: { stage: string }[]; root: string }
  }
}
