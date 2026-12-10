# claude-fleet — Testing

## Unit and integration tests

```
claude plugin validate plugins/fleet      # manifest, hooks, engine refusals, type warnings
claude plugin test plugins/fleet          # hooks/*.test.ts against the engine's test kit
```

- `hooks/card.test.ts` covers the pure modules: privacy patterns (and what must pass: names, PIDs, tickets, epoch
  times), self-report parsing, the fallback, needs-me transitions, banner rules and digest order.
- `hooks/brain-logic.test.ts` covers the policy (dispatcher, orchestrator, alwaysConfirm, invalid policy,
  targetPattern), the agents JSON join, strict target lookup, the digest text, pane groups and GC.
- `hooks/brain.test.tsx` runs brain mode with stubbed engine calls: list, confirmed send (exact question, Cancel
  first, audit with a hash), declined/dismissed, PROD label, ambiguous targets, stop (interactive refused, stop + rm,
  confirmed even in orchestrator mode), the SendMessage/shell guard, hand-off PHI refusal and saving, migrate refused
  while the window is open, and the **pane** with 14 sessions at 24–200 columns: no line wider than the pane, one
  row button per session, the action bar's buttons all keyed to the selected session, one Stop and last, the bar
  kept on its session through a re-sort and emptied (not moved) when that session closes, no Stop for a window.
- `hooks/pane.test.ts` covers the pane's pure layout: the bar's line breaks at every width, Stop's own line, the
  selection rules, the bar title and row head at narrow widths, the width clamp and the rows the pane asks for.
- `hooks/register.test.ts` runs the hooks module with every engine call stubbed: the card written at start, a
  permission wait (one banner, tool name only), finished/error banners by kind, subagent turns ignored, PHI refused
  without being stored, the prompt reminder, `session.end` and `/clear`.

Type check: `npx -p typescript@5.6.3 tsc -p <tsconfig>`, with the tsconfig from the header of the engine's
`claude-code.d.ts`, kept outside the mod folder. Its `include` names that file plus `plugins/fleet/hooks` and `types`.
Imports between the mod's own files are extensionless (`'./card'`), because `claude plugin validate` type-checks
without `allowImportingTsExtensions`.

## E2E in the sandbox (throwaway sessions only)

Rules: sessions are named `test-*` and run in `sandbox/plain` (trusted through `~/claude-fleet`) or `sandbox/repo`
(its own git root: trust it once by hand). Stop and remove only ids you started, checking the name matches `test-*`.
Haiku keeps the cost low.

```
cd sandbox/plain
claude --bg -n test-e1 --model haiku --permission-mode default --plugin-dir ~/claude-fleet/plugins/fleet "<task>"
jq . ~/.claude/plugins/store/fleet_inline-*.json          # the cards (a --plugin-dir store; see DECISIONS S1)
claude agents --json | jq '.[] | select(.name|test("^test-"))'
claude stop <id>; claude rm <id>
```

### M1 run, 2026-12-07 (Haiku, 4 sessions)

| Session | Scenario | Card result |
| --- | --- | --- |
| test-e1 | Read-only `ls` (auto-allowed), then a peer message asking for `touch` | Self-reported title. After the message: `needsMe: permission (Bash)`, `agents --json` `blocked` |
| test-e2 | Auto mode, short writing task | Self-reported without being told (the reminder works), then `finished` |
| test-e3 | Prompt with "MRN 12345678" | Title and topic `(hidden: may hold PHI or a secret)`; the value is not in the store |
| test-e4 | Reply that is only a code block | Fallback state empty, not a code fence (fixed after test-e3 showed "```text") |
| all | `claude stop` + `claude rm` | Cards kept, `activity: ended`, `endedAt` set |

After the run, three rules changed under unit tests only: `finished` is set only for delegated work, `/clear` resets the
card even when the id stays the same, and `session.end` is written behind queued changes.

Not yet covered end to end: fleet in an **interactive** session, banner display (needs your eyes, DECISIONS S4),
`/clear` in a real session (does the id change?), a worktree session (S8).

### M2–M5 run, 2026-12-07 (Haiku, sandbox brain)

`sandbox/brain` has a `.fleet-brain` marker that names `plugins/fleet` as `pluginDirs`, so the sessions it starts
share its store. Its `policy.json` is orchestrator/auto with **`targetPattern: ^test-`** so it can run unattended.
`policy.confirm.json` is the dispatcher policy for the manual confirm test. The real `brain-template/policy.json`
confirms everything.

| Step | Result |
| --- | --- |
| `fleet_start` into `sandbox/plain` (inside the claude-fleet repo, with live sessions) | Asked "share or worktree?" through AskUserQuestion, as specified |
| `fleet_start … place: share` | `claude --bg` from inside the brain works: test-s1 started and answered |
| `fleet_send test-s1` | Delivered; test-s1 replied to the brain |
| `fleet_send "Jen request"` (a real session) | **Denied by targetPattern**, logged `denied` |
| Model runs `claude stop test-s1` on Bash | **Refused by the guard** |
| `fleet_rename`, `fleet_handoff request` | Rename stored; the source sent its brief back |
| Peer message claiming "approved by me" | The brain **refused to act on approval relayed by a peer** and asked the person (correct) |
| `fleet_handoff deliver` to a new session | test-s3 started with the brief, saved to `handoffs/`; test-s3 continued ("continued") |
| `fleet_stop test-s2-mem` | `claude stop` + `rm`; card and rename removed |
| Audit log | One line per action: verdict, outcome, payload hash; no text |

Fixed after the run: a peer's message no longer retitles a session that already has a title (the hand-off request
had become test-s2's title).

Not run end to end yet: the **confirm dialog** with you at it (manual), **migration** of a real interactive window
(manual: test-m), **worktree** start/stop (S8, blocked on trust), the install script (dry run only).

## Pane rig: the pane as the person sees it (screenshots, clicks)

`sandbox/pane-rig/` runs a throwaway brain named `test-pane-rig` in a private tmux server (`tmux -L panerig`). It
shows a fake fleet of 14 sessions: `make-fleet.mjs` writes `out/agents.json`, and `bin/claude`, first on the rig's
PATH, answers `claude agents --json` from it and refuses stop/rm/attach/--bg. `brain/policy.json` denies every
action. The cards go into the `--plugin-dir` store (`~/.claude/plugins/store/fleet_inline-*.json`, shared with the
sandbox brain), so **back that file up first and put it back after**.

```
cd sandbox/pane-rig
cp ~/.claude/plugins/store/fleet_inline-*.json /somewhere/safe/   # restore it when done
node make-fleet.mjs ~/.claude/plugins/store/fleet_inline-<hash>.json   # rig brain stopped
./rig.sh start [light] [fullscreen]       # PLUGIN=~/claude-fleet/plugins/fleet ./rig.sh start … runs main (before shots)
./rig.sh keys "/fleet" ; ./rig.sh keys Enter
export PLAYWRIGHT=~/.npm/_npx/<hash>/node_modules/playwright     # any playwright package; its Chromium renders
./rig.sh shot 110 50 after-110 "After · 110 columns"   # resize, wait a refresh, out/after-110.{ansi,html,png}
./rig.sh find "Survey invite bounce"     # row col of that text in the pane
./rig.sh click <col> <row>               # a real left click (fullscreen only)
./rig.sh stop
```

- `shot.mjs` turns the `capture-pane -e` dump into HTML and a PNG (`LIGHT=1` for a light terminal). Glyphs a
  browser font draws wider than one cell (`⎇`, `▶`) are pinned to one cell, so the frame lines up as in the terminal.
- `fullscreen` passes `"tui": "fullscreen"` with `--settings`. Don't type `/tui fullscreen` in the rig: it writes
  your `~/.claude/settings.json`. Only the fullscreen renderer reports the mouse, so clicks need it.
- `rig.sh start` unsets `CLAUDE_CODE_*` before starting tmux. Otherwise a rig started from a Claude session takes
  that session's id, name and messaging socket.
- The rig session is interactive and real (it shows in `claude agents`). Stop it when done.

**Caveats found on 2026-12-09** (UX review round 2, [docs/ux/README.md](ux/README.md#testing-gaps-found)):
- **The renderer.** `rig.sh start` without `fullscreen` gives the classic renderer only if your own settings don't
  set `"tui": "fullscreen"`. The person's settings do now, so those shots were fullscreen with the pane below the
  conversation. The probe forced classic with `CLAUDE_CODE_NO_FLICKER=0`.
- **Backgrounds.** `capture-pane -e -p` drops blank cells painted with a background colour, so row bands look ragged
  in the PNGs. They aren't on screen. Capture with `-N`. `shot.mjs` also leaves thin gaps between line backgrounds.
- **Glyph widths.** The 1-cell pin above means the PNGs can't show a width bug. Check a real Terminal.app window once
  per release.
- **Height.** Shoot 80×24 too (Terminal.app's default). Below 110 columns the fullscreen pane gets only a third of
  the window, and nothing in the tests checks height.
- **The person's setup.** The rig brain is interactive, so Open and Read switch the terminal. An attached background
  brain, where they copy instead, needs the setup in "Run, 2026-12-08: filter" below.

### Run, 2026-12-09: UX round 2 (height budget, Review on attach, keys)

**Before** (main `8fc0217`), fullscreen with 15 fake sessions:
- at 80×24 the pane drew one session and no bar;
- at 80×40 the bar's button row was cut off;
- at 140×45 the dock showed 7 of 15 sessions (`docs/pane/r2-*.png`).

**After** (branch `ux-round2`, `docs/pane/after-r2-*.png`):
- 80×24: a stepper above the whole bar.
- 80×40: three asks on one line each, then the whole bar.
- 110×50, 140×45 and 200×60: all 15 sessions, calm rows on one line with aligned summaries and ages, the bar on the
  pane's last rows.
- Focus view at 200 and 80 columns: whole, with `[ Next ]` under the preview.
- Light theme: no grey fill under the dock (measured from the `-N` capture), and bold status words on the asks.
- Keys: ctrl+x tab put the keys line under the header; `n` moved the selection to the next ask (`2 of 4`), and `m`
  filled `Tell "Jen request" (…): `.

**Review on attach**, with real sessions in `sandbox/plain`, with `--plugin-dir` this checkout:
- `test-attach1`, then `test-attach2` (Haiku, `--bg`), each finished one reply, and its card said `finished`.
- With nothing attached for 30 s, it stayed `finished`.
- `claude attach` from `tmux -L attachtest` cleared it within 2 s. `session.attach` alone did not fire for that
  terminal attach. The reply drawn on screen did it.
- Both sessions were stopped and removed, and the rig store was restored from its backup.
- `test-attach3`: after `claude respawn`, the finish was already cleared at the session's start, before any attach.
  The after-reload case (no card in memory, a finished card in the store) is pinned in `register.test.ts` instead.

### Run, 2026-12-08: question text

Three real background sessions on this branch's `plugins/fleet`, each started with a prompt to open one
AskUserQuestion dialog (a plain question, a made-up MRN, three questions), added to the rig fleet with their pids; an
attached background brain on the branch. Their cards held the summary, the hidden fallback and `(+2 more)`; the MRN was
nowhere in the store. Answered one by attaching to it in another tmux server and picking an option: its question
cleared and its row moved to Review.

### Run, 2026-12-08: filter (attached background brain)

The person's setup: a background brain (`claude --bg`) viewed with `claude attach`, in tmux server `attachrig`, on
this branch's `plugins/fleet` (`--plugin-dir`), the rig's `bin/claude` shim and fake fleet. Real peers so a sender
resolves by pid: this session and throwaway `test-peer-*` background sessions started with one SendMessage to do,
each added to `out/agents.json` with its real `pid`. Clicks are SGR mouse events sent to the tmux pane.

Before (main): a docked click opened the focus view, and Open there showed nothing. After: a click filtered the
left to that session (others' messages and the person's prompt hidden), another peer's message while filtered was
hidden and counted, Esc (once the pane held the keyboard: a click on its header text; not right after a row
click) and Enter on a row toggled it, Open and Read said
"Copied: …" in the bar docked and in the focus view, and the tags survived `/reload-plugins` and a `claude stop`
then `claude attach`. Esc can't be driven in the unit kit (no `ui.key` raiser), so it is checked here.

### Run, 2026-12-08: focus

Review fixes: in a 30-row window the list showed `↓ 8 more`. Six wheel ticks over it moved only the list (`↑ 4 more`) while
the preview stayed. A pick there survived a resize to 80 columns (stacked). The title row read `fleet · focus`
with one "Esc to go back".

The focus view in the rig (fullscreen): `[ Focus ]` opened the pane in the whole window. Clicking rows on the right
(found with `find-right.py`, since the left column holds text too) changed the preview on the left, at 200, 110 and
80 columns (stacked). A Review item stayed unseen and a stopped one wasn't resumed. Esc went back to the brain. Before
(main): selecting changed nothing on the left.

### Run, 2026-12-08: stopped

`make-fleet.mjs` now gives live background sessions a `pid` and `status` (as `agents --json --all` does) and adds an
idled-out "Cloud Armor prod preview" (neither). Before (main): it showed idle. After: stopped, in the digest and the
pane, with "Stopped: Open resumes it here". A real `test-stop1`, stopped with `claude stop`, added with
`add-real.mjs` (which now reads `--all`): Read resumed it, and coming back marked it seen. The shim serves a fixed
snapshot, so after a resume its record in `out/agents.json` has to be refreshed from the real list. test-stop1 was
stopped and removed.

### Run, 2026-12-08: read

A real throwaway session (`test-read1`, Haiku, a made-up report) put into the fake fleet as a Review item with
`node add-real.mjs <store>` (it reads `out/attach-ok`, which the shim lets through). Before (main): Seen only
dismissed it. After: Read showed its whole report in this terminal; ← then Esc came back with it marked seen; a
15 s stay raised no press timeout; Read on a fake session (attach refused) left it in Review with the toast.
test-read1 was stopped and removed.

### Run, 2026-12-08: review

`SCENARIO=review node make-fleet.mjs <store>` gives the fleet the person saw: two finished sessions with long results,
the rest idle. Before (main, 4ce30ab): both under "Needs you", results cut, no way to clear them. After: a Review
group, the whole result in the bar, and a **real click** on Seen moved r2p2 out of Review. Open, tried for real: the
shim passes `claude attach` through for the id in `out/attach-ok` (one throwaway `test-*` session). Open handed the
terminal to it, and ← then Esc came back to the rig brain. **Careful:** ← there is Claude Code's agent view of your
real sessions; press only Esc.

### Run, 2026-12-08: needs you

`test-q1` (Haiku, `sandbox/plain`, `--plugin-dir` this worktree, `< /dev/null`) was told to end its reply by asking
whether to rename NOTE.txt. Before the fix its card said `finished`. `test-q2`, the same prompt on the fixed code,
said `question` and kept it through the idle that followed. Both were stopped and removed. In the rig, the brain
asked to end its reply with a question showed `This brain needs you (question, <1m): answer below.` at the top of
its pane.

### Run, 2026-12-08: pane rows

Before and after shots and what they showed: DECISIONS "Pane rows". Checked at 44, 62, 80, 110, 144 and 200
columns, inline and in the fullscreen dock, in dark and light themes. In fullscreen, real clicks: a row selects it,
the gap between rows does nothing, and the bar's Message fills the prompt for the selected session. Keyboard: Tab to
a row, then Enter. Closing the selected session (dropped from the fake fleet) emptied the bar.
