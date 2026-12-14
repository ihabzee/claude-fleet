# Remove: the bar's Remove, and "Remove stopped (N)" in the header (2026-12-14)

Summary in [DECISIONS.md](../DECISIONS.md) "Remove". Code: `pane.ts` (`REMOVE`, `removeLabel`, `barTail`,
`headerLayout`, `headerRows`, `removeStoppedLabel`), `fleet.ts` (`isRemovable`, `PaneRow.isRemovable`), `brain.ts`
(`stop`, `removeStopped`, `worktreeGuard`, `removeSession`), `brain-hooks.tsx` (`fleet_remove_stopped`, the header).

## Asked for

1. The bar's `[ Stop ]` reads as "stop it", but it removes the session from the fleet (`claude stop` + `claude rm`, the
   card dropped). Rename it so that's clear, and make it work on stopped sessions too. Keep the confirmation and the
   red, set-apart look.
2. A header action **Remove stopped (N)**: every stopped or finished background session, after ONE confirmation that
   names them. Never working, busy, needs-you or interactive sessions. Skip and name any whose worktree has unsaved
   work (fleet_stop's guard). Each removal goes in the audit log.

## Before

[remove-before.png](../pane/remove-before.png) (main, the rig at 200 columns): `[ Stop ]` on every background row, no
way to clear stopped sessions but one at a time.

## Decision

### The bar: `Remove`, or `Stop & remove` when it fits

- **A stopped session says `Remove`.** There's nothing to stop. The fill is `Remove "<name>"`, and fleet_stop's
  question reads `Remove "<name>" (…) (already stopped)?`, answered `Removed "<name>" (<id>).`. (It already worked on a
  stopped session: `claude stop` failed harmlessly and `claude rm` did the rest. The wording said "Stop and remove…
  (It had already exited.)".)
- **A running session says `Stop & remove`**, so it reads as more than a stop, **unless that label would cost the bar a
  line `Remove` doesn't** (`removeLabel`). The fill is `Stop and remove "<name>"`. Widths, inside `contentWidth`:
  - `Stop & remove` keeps one row from 68 columns (roomy from 71). The dock asks for 80, so it shows there.
  - From 61 to 67 it would wrap where `Remove` keeps one row (from 61, roomy from 64), so `Remove`.
  - Under 61, Remove has its own line anyway, and the long label fits on it: `Stop & remove` again.
  - The old `Stop` kept one row from 59; the bar now needs 2 more columns for `Remove`.
- Same red, same place (pushed right, at least 3 cells from Rename), same confirmation (`alwaysConfirm: stop`). The
  button's key is `remove-<id>`; the policy action stays `stop`, so every existing policy.json stays valid.
- A Terminal window still gets `close its window to stop`.

### The header: `Remove stopped (N)`

- **N** counts `isRemovable` rows: background, not busy, asking nothing (no permission, question or error, **even
  when stopped**, since its ask is still open), and either stopped (process gone) or finished (in Review). A finish
  marked Seen is idle again, so it counts only once it stops. The brain is never listed. N includes a session whose
  worktree has unsaved work: git is read only when removing, and that one is named as skipped then.
- **Hidden at N = 0.** The person's fleet usually has 10 or more (idle background sessions stop after about an hour;
  "Lighter context" saw `10 stopped`), so a double-digit N is the normal case, and the one confirmation is the
  safeguard. Where `[ Remove stopped (10) ]` (23 cells) is wider than the pane (the dock's floor is 22), it reads
  `Remove 10 stopped`. In red (`error`), after the other header buttons and STOP_GAP (3) apart from them. When the
  count and buttons don't fit on one line the buttons go under the count (as before). When the buttons and it don't
  fit either, it takes a line of its own (`headerLayout`, `headerRows`); the list window leaves room for it.
- (Superseded by [remove-on-click.md](remove-on-click.md): the click now opens the confirmation itself.) **It fills the
  prompt** with `Remove the stopped sessions`, like every other acting button (DECISIONS "Pane rows":
  the pane never acts by itself). The brain calls `fleet_remove_stopped`, which asks. A press that raised the dialog
  directly was weighed and not taken: a press times out after 10 s, and a dialog under the full-window focus view could
  draw behind it, as the toast did (decisions/filter.md).

### `fleet_remove_stopped`: one question, then each through the policy

1. Every `isRemovable` row.
2. For each, `decide(policy, 'stop', { name, payload: cwd })`. A denied one is skipped ("refused by policy") and logged
   `denied`.
3. For each, the worktree guard (`worktreeGuard`: only a worktree the session created, DECISIONS "Stop"). Unsaved work
   means skipped ("its worktree has unsaved work"), not logged, as fleet_stop's refusal isn't.
4. Nothing left: say so, no dialog (and no dialog at all when nothing is stopped or finished).
5. **One** `$.ui.ask`: Cancel first, only the exact `Do it` counts. One session per line (the dialog keeps line
   breaks): `• "name" (id)`, with `(finished, still running: stopped first)` or `, with its clean worktree <path>` when
   that applies, then `Skipped, not removed:` and `• "name" (id): <a few words>` each. `PROD · ` and the PROD header
   when any target is prod.
   **Always asked**, even where the policy would let a single stop run by itself: it removes many at once.
6. Declined or dismissed: one `declined` line each, nothing run. Yes: each is **checked again** against a fresh list
   (one resumed or asking since the question, or no longer listed, is skipped), then `claude stop` + `claude rm`, its
   card and fleet rename dropped, and one `approved` line (or `failed` with the reason). Audit lines are action `stop`,
   verdict `confirm`, by `user`, detail `Remove stopped`.
7. The answer says what was removed, skipped (with the whole reason, e.g. the worktree's files) and failed.

Thread tagging (decisions/filter.md rule 3) isn't extended: the sessions a bulk call names are the ones it removes.

## Found on the way

| Finding | Consequence |
| --- | --- |
| First build's question gave each skip its whole reason: a worktree's file list and commit made the dialog 7 lines and buried the names ([shot](../pane/remove-stopped-ask-first.png)) | The question gives a few words per skip; the tool's answer, which the brain reads, keeps the whole reason |
| "Their conversations stay on disk" for one session | `Its conversation stays` for one |
| Names in one paragraph, separated by `;`, read as a wall at the person's usual 10+ ([one name](../pane/remove-stopped-ask.png) looked fine) | One per line; with 10 ([shot](../pane/remove-stopped-ask-many.png)) it reads as a list |
| At N >= 10 the header button was one cell wider than the narrowest dock | `Remove N stopped` there |
| The prompt showed `Remove "test-rm3"` and `commit the test-rm3 worktree changes` after removals | Claude Code's own dim prompt suggestions (`ESC[2m`), not fleet: nothing was filled or sent |
| `claude rm` of a session at the root of a worktree it didn't create (test-rm3, at this branch's worktree root) left the worktree | Matches decisions/stop-worktree.md: rm deletes only a worktree the session was created with |

## Verified

- **Unit:** `isRemovable` for every case (stopped, finished, finished then stopped, idle or Seen, busy, each ask even
  stopped, windows). `removeLabel` at every width band, `Remove` on stopped at every width, the bar's lines inside the
  pane with both labels at 22 to 120 columns. `headerLayout` inline, under, its own line, N = 0, the focus view, and
  `headerRows`. The narrow label at N = 1 to 100 within the dock's floor.
- **Mounted (brain.test.tsx):**
  - Remove stopped asks once, names the three, PROD, the skip in a few words, and never names the six it mustn't. It
    runs stop + rm only for those three, in order, drops their cards and rename, keeps the skipped and asking ones,
    and writes three `approved` lines.
  - Declined or dismissed: nothing run, three `declined` lines. With nothing to remove: no question.
  - Policy with `targetPattern` and `stop: auto`: denied ones skipped and logged `denied`, still one question.
  - One resumed while the question was open is skipped, not removed.
  - The header button is red with its count at 24 to 200 columns, no line wider than the pane, and only fills the
    prompt. With 12, `Remove 12 stopped` at 24 columns and `Remove stopped (12)` at 110.
  - The bar's `Stop & remove` on a running session (red; fills `Stop and remove "…"`), `Remove` on a stopped one
    (fills `Remove "…"`), and fleet_stop's question and answer for a stopped one.
- **E2E in the pane rig** (an interactive Haiku rig brain on this branch, fullscreen, real clicks). Real throwaway
  sessions test-rm1 to test-rm4 (Haiku, one-word prompts, `--plugin-dir` this branch) went into the fake fleet. For
  this run only, the shim let `stop`/`rm` through for the ids in `out/remove-ok` and refused every other id. The rig
  policy was `stop: confirm`, `targetPattern: ^test-rm`, and the rig's CLAUDE.md said to call the tools. Both were put
  back after, and the card store was restored from its backup.
  - [Wide, 200](../pane/remove-wide.png): `[ Remove stopped (5) ]` in red, set apart on the header's button line.
    test-rm2 (finished, still running) selected shows `[ Stop & remove ]`.
  - [Narrow, 110](../pane/remove-narrow.png): the dock is about 48 wide. The header action takes its own line, and
    stopped test-rm1 shows `[ Remove ]`.
  - A real click on test-rm1's Remove filled `Remove "test-rm1"`. The brain called fleet_stop, which asked
    [`Remove "test-rm1" (…) (already stopped)?`](../pane/remove-one-ask.png). On Do it, `claude agents --all` no longer
    listed it, and one `approved` line was written.
  - A real click on Remove stopped filled `Remove the stopped sessions`. One question named test-rm2 and skipped
    test-rm3 (worktree with unsaved work) and the two fake sessions (refused by policy). On Do it, test-rm2 was
    stopped and removed. test-rm3 stayed. The log had two `denied` lines and one `approved`.
  - Cancel on the next one: nothing removed, one `declined` line.
  - The question with skips in a few words ([200](../pane/remove-stopped-ask.png),
    [110](../pane/remove-stopped-ask-narrow.png); still one paragraph then), then Do it: test-rm4 was removed, with one
    `approved` line.
  - The final format with ten fake stopped `test-rm*` sessions ([shot](../pane/remove-stopped-ask-many.png)): `Remove
    stopped (12)`, one session per line, the two policy skips listed under it. Cancel: nothing reached the shim
    (whose allowlist was empty), and ten `declined` lines were written.
  - Afterwards: no `test-*` session left (test-rm3 was removed by hand), and the rig stopped.
