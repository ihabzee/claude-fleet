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
  confirmed even in orchestrator mode; Remove on a stopped one), Remove stopped (one question naming each, skips,
  policy deny, decline, a resume mid-question, one audit line each), the SendMessage/shell guard, hand-off PHI refusal and saving, migrate refused
  while the window is open, and the **pane** with 14 sessions at 24–200 columns: no line wider than the pane, one
  row button per session, the action bar's buttons all keyed to the selected session, one Remove and last
  (`Stop & remove` on a running one), the bar kept on its session through a re-sort and emptied (not moved) when that
  session closes, no Remove for a window, the header's Remove stopped (N) at 24–200 columns.
- `hooks/pane.test.ts` covers the pane's pure layout: the bar's line breaks at every width, Remove's label and own line, the header's Remove stopped line, the
  selection rules, the bar title and row head at narrow widths, the width clamp and the rows the pane asks for.
- `hooks/left.test.tsx` covers a session on the left: a click, Next question, back, the brain's chat and the list trading
  places, a draft in the prompt, double clicks, a session that can't open or closes by itself, no tmux, a narrow window,
  the phone, and the guard. `hooks/split.test.ts` covers what is asked of tmux, argv by argv. Both run against the fake
  machine in `hooks/brain-world.ts` (sessions, files, tmux, a prompt box), as `brain.test.tsx` does.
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
PATH, answers `claude agents --json` from it and refuses stop/rm/attach/--bg (stop/rm pass only for the real
`test-*` ids listed in `out/remove-ok`, one per line, and attach only for `out/attach-ok`). `brain/policy.json` denies every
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

### Run, 2026-12-14: remove

Real throwaway `test-rm1`..`test-rm4` (Haiku, one-word prompts, `--plugin-dir` the branch), stopped with `claude
stop` and put into the fake fleet. Only their ids went in `out/remove-ok`. The rig brain's `policy.json` (`stop:
confirm`, `targetPattern: ^test-rm`) and `CLAUDE.md` (call the tools) were changed for the run and put back. Real clicks
on Remove and Remove stopped; the dialogs answered in the rig. Results and shots: decisions/remove.md.

### Attached rig: `attach-rig.sh` (the person's setup)

`sandbox/pane-rig/attach-rig.sh start` runs the rig brain as a background session (`claude --bg`, one short Haiku turn)
with the shim on its PATH, and views it with `claude attach` in `tmux -L attachrig`. `shot`, `keys`, `find` and
`click` work as in rig.sh. `stop` detaches, then stops and removes the rig brain (`end.sh`).
`PLUGIN=~/claude-fleet/plugins/fleet` runs main, for before shots.

### Run, 2026-12-17: New with an @ folder

Pane rig (`rig.sh start fullscreen`), rig marker `"newFolder": "~/php"`, before on main and after on the branch, real
clicks on `[ New ]` at 200×60 and 90×40, and once in an attached background brain (`attach-rig.sh`), one submitted request (rig policy denies every action; the share/worktree
dialog was cancelled). Card store backed up and put back. Results and shots: decisions/new-folder.md.

### Run, 2026-12-14: remove on click

Attached background brain, before on main and after on the branch; one real throwaway `test-rc1` in
`out/remove-ok`; rig policy `stop: confirm`, `targetPattern: ^test-rc` for the run. Results and shots:
decisions/remove-on-click.md.

## Split rig: the brain's window with a session on the left

`split-rig.sh` opens the rig brain through `scripts/brain` itself, inside an outer tmux (`-L attachrig`) that plays the
person's terminal, with two real Haiku sessions (one that reported, one that asks). So a click on their rows opens them on
the left for real; the rest of the list is the made-up fleet.

```
cd sandbox/pane-rig
export PLAYWRIGHT=~/.npm/_npx/<hash>/node_modules/playwright
./split-rig.sh start 186 46                    # ~13 s; the card store is backed up, and put back by stop
./split-rig.sh click test-left-report          # a real click on that row (`double`: two, 150 ms apart)
./split-rig.sh keys -l "typed at the window"   # to whichever side has the keyboard
./split-rig.sh panes; ./split-rig.sh shot left # each side's width; out/left.png
./split-check.py                               # the main presses, each held against tmux's own word: ~30 s, no model call
./split-rig.sh stop                            # ends all of it (end.sh), and puts the card store back
node window-check.mjs                          # the window's own rules, without Claude: ~7 s
```

- **It must not touch the person's clipboard.** Claude Code copies what a drag or a double click selects, by itself, with
  `pbcopy`, and the *session's* process does it, not the window. So every session the rig starts has `clip/` first on its PATH:
  the copy lands in `out/clipboard`. (Before that, test clicks replaced what the person had copied.) To prove the
  stand-in on a new Claude Code version, run a session under `sandbox-exec` with `com.apple.pasteboard.1` denied, and compare
  the clipboard's change counter before and after. Never read the clipboard itself.
- **`settings.sh`** writes those sessions' settings: PATH, the layout (`TUI=default`), the theme (`THEME=light`, with
  `LIGHT=1` for the picture). They go in `--settings`, because a session that is stopped and resumed keeps its settings and
  not its environment: it would list the person's real fleet and reach their clipboard.
- **`window-check.mjs`** loads `scripts/brain.tmux.conf` with two small programs in place of Claude and logs what each is sent:
  clicks, double clicks, drags that cross the border, the wheel, F6, titles, and what closes a side. Run it after any change
  to that file, and after a tmux upgrade (3.8 reworked its hooks).
- **`split-check.py`** needs a fresh `start 186 46`. It also closes the window and opens it again. Run it after any change to
  how a press or the window is handled: the unit tests' tmux and host are stand-ins, and one of those tests once passed on
  an event the real host never sends.
- **`end.sh`** ends what the rig started: the ids it recorded, and any session with the rig's names in the rig's own folders,
  so a start that was cut short leaves nothing.
- **Only here:** the pane's ✕ (the unit kit has no `ui.close`), and anything the host decides about seats and drafts.
- Real sessions' names never go in a picture: the made-up fleet has made-up names.

The run of 2026-12-22 is in [decisions/session-on-the-left.md](decisions/session-on-the-left.md) "Checked".

### By hand, in the real Terminal.app

The rig's terminal is tmux itself, so these need a real window. `try` opens the same made-up fleet and two test sessions in
the window you run it in, with this checkout's code (so before a merge too), your own colors and **your own clipboard**.
It touches neither your brain nor your sessions, and ends its own when you leave: Ctrl+Z on the right side, or close the
window. While it runs, its three sessions (`test-…`) also show in your own fleet list. It needs 120 columns by 36 rows.

```
sandbox/pane-rig/split-rig.sh try
```

1. Click a session, select a few lines on the left by dragging past the border, paste them elsewhere.
2. In its prompt: paste text, paste an image (Ctrl+V), Option+Enter.
3. The wheel on each side; drag the border; make the window narrow and wide again.
4. The light theme: titles, border and the selected row readable.
