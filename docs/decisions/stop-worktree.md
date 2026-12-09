# Stop: only the worktree a session created (2026-12-08)

Summary in [DECISIONS.md](../DECISIONS.md) "Stop". Code: `plugins/fleet/hooks/worktree.ts` `ownWorktree`, used by
`brain.ts` `stop`.

## The bug

The brain, cleaning up finished test sessions for the person, found `fleet_stop` refusing every session started in a
subfolder of another session's worktree (`fleet-pane-roomy-rows/sandbox/peer-b`, ...): "stopping it would remove its
worktree, which has work that would be lost". fleet took the card's `where.worktree` (the git top level of the
session's folder) as the session's own worktree. For a clean one, its confirmation said it would also "delete its clean
worktree", which would have been a session it didn't start.

## What `claude rm` really does (reproduced)

A throwaway linked worktree of this repo, a background session started in its `sub` folder, then `claude stop` and
`claude rm`: **the worktree stayed** (`git worktree list` still had it, the folder was there). `claude rm` deletes the
worktree a session was created with (`claude -w`; its help: "remove a background session ... and delete its
worktree"), and has its own guard for unpushed or uncommitted work (`--discard-unpushed`, `--force-remove-worktree`).

## Decision

- **A worktree is the session's own only when the session runs at its root** (`ownWorktree`): that is where
  `claude -w` and EnterWorktree start one. Then fleet checks it before stopping, as before, and says it will delete it.
- **In a subfolder,** fleet just stops and removes the session: no worktree check, no worktree in the question.
- A session at a worktree's root that didn't create it is still guarded: a refusal it didn't need is safe, a deletion
  is not. And `claude rm` keeps its own guard either way.

## Verified

- Unit: `ownWorktree` at the root (with or without a trailing slash), in a subfolder, with no worktree.
- Mounted: `fleet_stop` on a session in a subfolder of a worktree whose git check fails asks "Stop and remove ...?"
  with no worktree in it; the same session at the root is refused. The test fails without the fix.
