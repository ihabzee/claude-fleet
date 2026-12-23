# claude-fleet — Decisions (M0 spikes)

Results of the M0 spikes from [SPEC §8](SPEC.md#8-spikes-to-run-before-building), measured on 2026-12-07 with
Claude Code 2.1.339. Each spike says what the API types say, what the probe showed, and the path chosen.

**How it was measured:** a throwaway probe mod (`sandbox/probe/`) loaded with `--plugin-dir` into `test-*` background
sessions in `sandbox/` (Haiku, to keep cost low). It writes one JSON line per engine event to `sandbox/out/<id>.jsonl`.
Messages came from the dev session through SendMessage. No live session was touched. Spent sessions were stopped and
removed by recorded id.

## Summary

| # | Question | Answer | Path |
| --- | --- | --- | --- |
| S1 | Plugin store shared across concurrent sessions? | **Yes** | `$.store`, one key per session |
| S2 | Can a mod set the session name? Native re-titles? | **No** and **no** | `--name` at launch and migration; card title separate |
| S3 | Which events say "needs me"? | **`session.state`** `waiting` + `waitingFor` | Native hook; `agents --json` as a cross-check |
| S4 | Native notification from a bg session? | **`$.ui.notify` no**, `osascript` exits 0 | `osascript` via `$.process.run` (banner: ⏳ your check) |
| S5 | Can a pane trigger an attach? | **Yes**: `$.process.run(['claude','attach',id], { terminal: true })` (verified in the pane rig, 2026-12-08) | **Open** switches the terminal to the session; ← then Esc returns. Copies the command when it can't |
| S6 | Does a bg session act on SendMessage? `--bg --resume --name`? | **Yes** and **yes** | SendMessage for tasks; migration command confirmed |
| S7 | Hooks, tools, prompt sections in bg sessions? | Native hooks and tools **yes**. `classic.*` and `prompt.compose` **skipped** (everywhere) | No `classic.*` and no `prompt.compose`; rules go in the tool description |
| S8 | `--bg --worktree`, `claude rm` and worktrees? | ⏳ blocked on trust of `sandbox/repo` | See S11 |
| S9 | Can fleet read fix-ledger's open items? | **Yes** | `$.state.get({ plugin: 'fix-ledger', key: 'items' })` |
| S10 | Confirmations not auto-approved in auto mode? | A `tool.check` `ask` **reaches the person** in auto mode | Policy confirm = `tool.check` ask (+ `$.ui.ask` ⏳) |
| S11 | `--bg` in an untrusted folder? | **Fails fast** (exit 1, clear message), no hang. Trust is **per git root** | Brain checks trust first and asks you to open the folder once |

## The big one: sec-default skips `classic.*` and `prompt.compose`

This environment seats the `cc-plugin-sec-default` mod. It runs first and **passes over every user mod's
`classic.*` hooks (`SessionStart`, `UserPromptSubmit`, `Stop`, …) and `prompt.compose` hooks**. That's true in
interactive and background sessions alike: the dev session shows the same notices for `session-status` and
`plan-progress`. In the probe, the `prompt.compose` rule ("the probe word is ZEBRA-42") never reached the model.

What still runs for a user mod: `session.start/end/state/receive/attach/detach`, `prompt.submit`, `tool.call`,
`tool.check`, `tool.run`, `turn.complete`, `ui.render`, `command.run`, `$.store`, `$.state`, `$.fs`, `$.process`,
`$.tool.register`, `$.clock`.

Consequences for the design:

- **Card instructions** (when to call `fleet_card`, the no-PHI rule) go in the **tool description**, as fix-ledger
  does. A short reminder can also ride on `prompt.submit` `context`. Verified: a probe word injected that way reached
  the model (it answered OTTER-9).
- **No `sessionTitle` from a hook**, since it is only accepted from `classic.SessionStart/UserPromptSubmit` (S2).
- The session's current name can't be read from `classic.*` input (`session_title`) either. Use
  `claude agents --json` (`name`) instead.

## Details

### S1 — shared store: yes

Three concurrent background sessions each wrote `probe:<id>` with `$.store.set`. Within one 3 s poll every session
listed all three keys. `$.store` is per plugin (`fleet`'s keys are shared by every session running `fleet`, the brain
included) and capped at 4 MiB of JSON in total, plenty for 15 cards. It also has versioned writes (`ifVersion`).

**Path:** card store = `$.store` key `card:<sessionId>`, written only by that session. No file fallback needed.

**Store identity is per plugin source.** The store file is `~/.claude/plugins/store/<plugin>_<source>-<hash>.json`:
`fleet-probe_inline-…` for a `--plugin-dir` load, `fix-ledger_ihabz-mods-…` for a marketplace install. A session
that loads fleet with `--plugin-dir` and one that loads the installed `fleet@claude-fleet` see **different** stores.
So the brain and every session must load fleet from the same source. M6 installs it once, user-wide, from the
`claude-fleet` marketplace, and E2E runs use one `--plugin-dir` path for every session.
Entries outlive their session (a crash or `kill` raises nothing), so the brain drops cards whose session id is
gone from `claude agents --json --all`.

### S2 — naming: a mod can't set it; native titles don't re-title

- The only name hook output is `sessionTitle` on `classic.SessionStart` / `classic.UserPromptSubmit`. Both are skipped
  (above). `$.session` has no rename.
- A session started without `--name` is titled with its **first prompt, verbatim** ("Explain in two sentences what a
  Fibonacci heap is."). It kept that title after a new, unrelated topic arrived.
- `--name` at launch works, and `--bg --resume <id> --name <new>` applies the new name (S6).

**Path:** the brain always launches with `--name <card title>` and renames at migration. Re-titles after a topic
shift live on the **card** (`name`, `nameSource: "auto"`) and in the pane and digest. The native name changes only
when the brain restarts the session, or when you `/rename`. SPEC §4.1 "Auto-naming" changes accordingly.

### S3 — needs-me signals: `session.state`

| Situation | `session.state` | `claude agents --json` |
| --- | --- | --- |
| Turn running | `busy` | `working` |
| Bash permission prompt (default mode) | `waiting`, `waitingFor: "permission prompt"` | `blocked` |
| Plugin `tool.check` ask (auto mode) | `waiting`, `waitingFor: "permission prompt"` | `blocked` |
| Turn finished | `idle` | `done` (bg) / `idle` |

`waitingFor` can also be `input needed`, `dialog open` (AskUserQuestion), `goal proposal`, `sandbox request` or
`worker request`. `agents --json` lags. It said `working` 16 s after the hook said `idle`, following a peer message.

**Path:** needs-me reason from `session.state`. `permission prompt`/`sandbox request` → `permission`;
`dialog open`/`input needed` → `question`; busy → idle after a turn → `finished`; a failed turn → `error`.
`agents --json` is only a cross-check, and is the source for sessions that don't run the mod. The spec's
`AskUserQuestion` tool hook isn't needed.

### S4 — notifications: `osascript`

`$.ui.notify` in a background session returns `{ isSent: false, reason: "no-channel" }`. `osascript -e 'display
notification …'` through `$.process.run` exits 0 from the same session. **⏳ Your check:** did macOS banners titled
"fleet-probe" appear around 14:52:38 and 14:54:33 PST?

**Path:** try `$.ui.notify` first (it works in an attached terminal). On `isSent: false`, use `osascript`. Escape
text by passing it as an argv value, never inside a shell string.

### S5 — attach from a pane: no API

`$.ui.view` switches only to an agent of the *same* session (`$.agent.list()`). Nothing on `$` attaches a different
session, and running `claude attach` as a child from a pane can't take over the terminal. **⏳ Your check:** the probe
pane's **Run claude attach** button is the empirical test.

**Path:** **Open** copies `claude attach <name>` with `$.ui.copy` and says "copied; press ← then pick it, or paste".
Native agent view (←) is the switch path, as the spec's fallback says.

**Update (2026-12-08, "Filter"):** `$.process.run(['claude', 'attach', id], { terminal: true })` does switch, but the
host hands a terminal over only in an interactive session on this machine. In a background brain viewed with
`claude attach` (the person's) it rejects, and still no other way exists. So there Open and Read copy the command and
the **bar** says so (a toast alone hid under the focus view).

**Update (2026-12-22, "Session on the left"):** `brain` now opens the brain inside a tmux split, and a click runs
`claude attach` in the other half. That needs nothing from the host.

### S6 — SendMessage and resume: yes

- A SendMessage from the dev session (auto mode) to a background session in default mode was **not held**. The
  target got `session.receive` (origin `peer`) and ran it as a prompt, Bash call included.
- **Migration run-through:** a finished non-background session (`claude -p`) → `claude --bg --resume <id> --name
  test-i2` kept the **same session id**, its history (it recalled the codeword) and the new name.
- Resuming a session that is **already a background session** with flags **starts a copy** with a new id (the CLI
  says so). Without flags it continues the original.

- **From a mod:** `$.session.send({ to: { sessionId }, text })` in an auto-mode session returned
  `{ isDelivered: true }`. The default-mode target got `session.receive` with `origin: { kind: 'peer', plugin:
  'fleet-probe' }`. The engine routes it through the SendMessage tool (a `tool.call` of `SendMessage` follows).

**Path:** `fleet_send` = `$.session.send({ to: { sessionId } })`. The brain never passes flags when it continues an
existing background session. **Migration guard:** resuming a session that is still running starts a copy, so
`fleet_migrate` first checks that the interactive session is gone from `claude agents --json`. If it isn't, it waits
and tells you to close that window. The `-p` run-through above is a stand-in. ⏳ A real closed-window rehearsal
(`test-m`) is in the manual steps.

### S7 — background sessions behave like interactive ones, with the sec-default limits

Native hooks, `$.tool.register`, `$.command.register`, `$.store`, `$.state`, `$.fs`, `$.process` and `$.clock.every`
all worked in background sessions. `session.start` reports `surfaces: ["terminal"]` even with nobody attached.
`classic.*` and `prompt.compose` are skipped everywhere (see above). A `claude stop` raises `session.end` with
reason `other`.

**Session kind** comes from the environment: background sessions run with `CLAUDE_CODE_SESSION_KIND=bg`, interactive
ones have no such variable. fleet reads it with `$.env.get`, with no nested `claude agents` call per session.

### S8 — worktrees: pending

`claude rm --help` says it deletes the session's worktree "if it's safe", keeps the branch, and reports unpushed
commits (`--discard-unpushed <commit>@<worktree-id>`, `--force-remove-worktree`). That matches "guard, then clean".
The live test is blocked because `sandbox/repo` is its own git root and isn't trusted (S11). **⏳ Needs you** to open
it once.

### S9 — fix-ledger items: yes

`$.state.get({ plugin: 'fix-ledger', key: 'items' })` from another mod returns fix-ledger's list for that session
(version 1, `root` = the session's folder). Open = stage not `verified-prod`/`dropped`. fleet declares the shape in
its contract and treats a missing value as 0.

### S10 — confirmations in auto mode

In an **auto-mode** background session, a `tool.check` hook answering `{ decision: 'ask' }` for the probe tool put
the session in `waiting: permission prompt`. It was **not auto-approved** by the classifier. **⏳ Your check:**
attach `test-c`, see the dialog (reason "fleet-probe: confirm the gated probe call"), approve it. Then see whether
the second tool's `$.ui.ask` dialog appears.

`$.ui.ask` with **nobody attached** doesn't reject. It opens the AskUserQuestion dialog and the session waits
(`waiting: input needed`) until someone attaches and answers.

**Path:** every `fleet_*` tool gets a `tool.check` hook that answers `ask` with the exact action and a **PROD**
label when the policy says confirm. A `.catch` answers `deny`, so a failing guard refuses.

### S11 — untrusted folders: fail fast

`claude --bg` in an untrusted folder exits 1 at once: `Workspace not trusted. Run claude in <path> once and accept
the trust prompt, then retry.` Trust follows the **git root**: `sandbox/plain` inherits `~/claude-fleet`'s trust,
but `sandbox/repo` (its own repo) does not. Worktrees still need checking (S8).

**Path:** `fleet_start` launches, and on that message tells you the exact `cd <path> && claude` to run once. It never
edits `~/.claude.json` itself. The install script trusts `~/claude-brain` and `sandbox/repo` the same way, by asking.

## Spec changes these imply

1. §4.1 Auto-naming → names set at launch/migration only; re-titles on the card (S2).
2. §4.1 Card tool → instructions in the tool description, no `prompt.compose` section (S7).
3. §4.1 State tracking → `session.state`, not `classic.*` / AskUserQuestion hooks (S3).
4. ✅ Items 1–3 are applied to SPEC §4.1/§4.2 with M1.
5. §4.3 Digest trigger → `session.attach` is described as a *remote client* joining. A terminal's `claude attach` does not
   raise it (checked in the rig, 2026-12-22). There the digest comes with the first prompt after 10 minutes away
   (`prompt.submit`) and on `/fleet`.
6. §5 Flow 3 Switch → Open copies the attach command (S5, unless your check shows otherwise).

## Found while building M1–M6

| Finding | Consequence |
| --- | --- |
| AskUserQuestion can **resolve by itself** when the person is away (`afkTimeoutMs` in its result). Which option it picks is unknown; test-d's unattended background ask was still waiting after 2 h | Fleet confirmations list **Cancel first** and accept only the exact "Do it" label |
| `claude logs/attach <name>` also match **task text**: `claude logs test-s3` was ambiguous because another session's prompt mentioned test-s3 | The brain calls the CLI with **short ids** only. The `brain` shell command looks up the exact name `brain` with `jq`, not `claude attach brain` |
| Claude in the brain **refuses approval relayed by a peer** ("approved by me" in a SendMessage) | Good: confirmations come from the person, through the tool's own dialog or a typed prompt |
| A mod may hook each event **once without a matcher**; `$` is followed across files only into function declarations | `register.ts` owns each event and calls into `brain-hooks.tsx`. Helpers taking `$` are `function` declarations |
| `claude plugin validate` type-checks without `allowImportingTsExtensions` | Imports between the mod's files are extensionless |
| `$.process.run` has `terminal: true` (hands the terminal to the child, as an editor gets it) | Pane **Open** tries `claude attach <id>` that way, and copies the command when it can't. ⏳ Your check |
| `agents --json --all` lists live sessions and stopped background ones, **never a closed window** | GC keeps an `exit`/`other`-ended card 7 days (migration resumes it under the same id) and drops a `/clear`-ended one at once (`Card.endReason`) |
| The audit log has no append call: it is read and rewritten | A file over 1 MiB, or one that can't be read, is moved to `actions-<time>.jsonl` first. No line is lost |
| The pane refresh runs `claude agents --json` | Every 5 s **only while the pane is open** (stated default); `/fleet`, `fleet_list` and the digest read fresh |
| **Idle background sessions stop after about an hour** (`claude daemon --help`); `claude attach <id>` resumes them | The brain lists stopped background sessions too (`agents --json --all`), shown as "stopped"; `fleet_send` to one says to attach it first. (Stopped was only known from a card marked `ended`, which an idle-out never writes: fixed in "Stopped".) The `brain` shell function finds the brain with `--all`, so a stopped brain is resumed by attaching. "Long-lived brain" (SPEC §4.3) means resumable, not always running |
| The background service runs on demand and exits when idle; `claude stop` / `rm` **don't start it** ("the background service may be restarting") | Seen removing the two July sessions: they worked after `claude daemon run`. While the brain runs, the service runs, so fleet_stop is unaffected |
| **`claude --bg` takes stdin as a prompt when stdin isn't a terminal** | Seen in the real migration (2026-12-08). A `while read … done < list` loop resumed 12 sessions with `--bg --resume`, and each of them got the rest of the list as a prompt and answered it. One started reading files and was stopped. Nothing was written, and the one prod command was a read-only status. **Any script that runs `claude` must pass `< /dev/null`.** The brain is unaffected, because `$.process.run` gives no stdin unless asked |
| A freshly resumed background session that has had no turn shows `status: "idle"`, `state: "blocked"` in `agents --json` (not `done`) | The S3 table's `blocked` is not only a permission prompt. The join's "cardless + `blocked` = needs you (permission)" rule would misfire for a session without a card. Every migrated session has a card, so this is latent. Narrowed in "Stopped": it applies only while the process runs. **⏳ Open:** check `status` during a real permission wait |
| A brain-launched session loads only what is installed | `.fleet-brain` (JSON) can name `pluginDirs` for children. Empty for an installed fleet; the sandbox brain names `plugins/fleet` |

## Pane rows: the list selects, one bar acts (2026-12-08)

**Problem.** With 14 sessions, the person often pressed a button on the wrong session. Reproduced in the pane rig
(below, `docs/TESTING.md`) as they see it, in the fullscreen dock and inline:

![before, fullscreen dock](pane/before-dock-140.png)

Every session drew `[ Open ][ Message ][ Hand off ][ Rename ][ Stop ]` under its name with no gap, so each bar sat
directly above the **next** session's name and read as belonging to it. The buttons touched (`][`), Stop was one
cell from Rename, and 14 identical bars made a wall with nothing to aim at. The header ran into `[ New ]`.

**Options weighed.**

| Option | Verdict |
| --- | --- |
| More space plus a border per session, buttons inside | Clear, but about 5 rows per session: 3 sessions in a 15-row pane. And the 5 s refresh **re-sorts** rows (a session starts waiting and moves up), so a bar under its row can move between aiming and clicking. Spacing doesn't fix that |
| Reveal a row's buttons on hover | A reveal moves what is under the pointer. Worse |
| **List selects; one fixed bar acts on the selected session** | Chosen |

**Decision.**
- **Rows only select.** Each session is one card Button: name and status on the first line, folder, branch and state
  dim on the second, a blank line between sessions. The whole 2-line block is the click target. A misclick there
  picks a row and does nothing else, and the pick shows at once (`▶` on the row and in the bar).
- **One action bar**, fixed under a scrolling list (`overflowY="scroll"`), so a re-sort never moves it. It is framed
  and titled with the selected session: `▶ name · status · folder`. Buttons have 2 cells between them. (Superseded
  in "Review": the frame is one neutral colour, and the gap tightens to 1 to keep one row.)
- **Stop** is last, pushed to the far right (at least 4 cells from Rename, its own line when that doesn't fit) and
  red. A Terminal window gets no Stop, because the brain can't stop one: `close its window to stop` takes its place.
  Stop still only fills the prompt, and that action is always confirmed.
- **Bound to the session id, never a position.** The bar's buttons are keyed `open-<sessionId>` and so on, and act
  on the row they were drawn for. If the selected session closes, the bar empties ("No session picked…") rather than
  sliding to a neighbour, and stays empty until the person picks. Before any pick, the top row (the first
  needs-you session when grouped by status) is selected.
- **Width.** It draws in `min(120, body − 2)` columns, at least 22. The cap keeps a row's status near its name on a
  wide pane. The floor is the dock's narrowest body (24). The old floor of 40 cut the right edge off in the
  fullscreen dock, which is often under 40 wide. Under about 64 columns the bar wraps (Stop on its own line), and the
  header puts its buttons under the count instead of cutting it. A row keeps 12+ cells of name and moves its status
  to the detail line when it can't fit both.
- **Size asked for.** `ui.open` asks for `rows` (the list, inline) and `columns: 76` (the dock: the bar on one line).
  The surface caps both.

![after, fullscreen dock, a row clicked then Message](pane/after-dock-clicked.png)

**Verified.** Unit tests cover the layout helpers (`hooks/pane.test.ts`). The mounted pane has 14 sessions at 24–200
columns (`hooks/brain.test.tsx`): no line over the width, one row button per session, one marked row, the bar's keys
all on the selected id, one Stop and last, a re-sort keeping the bar, a closed session leaving none, a window with
no Stop. In the rig, with **real mouse clicks** in fullscreen: a row click selects it, a click on the gap between
rows does nothing, and the bar's Message fills `Tell "<that session>": `. Keyboard: Tab to a row (the focus bar
draws at its left), Enter picks it. More shots: [80 columns](pane/after-80.png), [44](pane/after-44.png),
[selected session closed](pane/after-110-closed.png), [light theme](pane/after-110-light.png),
[keyboard focus](pane/after-110-focus.png), [before at 80](pane/before-80.png).

**Found on the way.**

| Finding | Consequence |
| --- | --- |
| The classic renderer turns on **no mouse reporting** (tmux shows no mouse flags); `tui: fullscreen` does, with the dock | Clicks are tested in fullscreen. The rig passes `tui` with `--settings`, because **`/tui fullscreen` writes `~/.claude/settings.json`** (seen; restored at once) |
| A tmux server started from inside a Claude session hands its `CLAUDE_CODE_*` variables (session id, messaging socket and token) to what runs in it: the rig session showed up under this session's name | `rig.sh` starts tmux with those unset |
| The dock gives `columns` up to 45% of the terminal: at 140 columns that is about 61, so the bar wraps there | Accepted: Stop on its own line, still far right |

## Needs you: a reply that asks, the brain's own wait, the why (2026-12-08)

The brain asked for this on the person's behalf: questions were missed because nothing showed that something was
waiting on them. Two calls are the person's, relayed by the brain: a banner for interactive questions too, and the
brain's own line never for "finished".

**Reproduced.** A Haiku background session (`test-q1`) was told to end its reply by asking "Should I rename it?". Its
card said `finished`. An interactive session's card would have said nothing, because `applyTurnComplete` cleared
it. The brain never lists itself (`joinFleet` drops `selfId`), so its own questions showed nowhere in its pane.

**Decision.**
- **A reply that asks is a question.** `endsWithQuestion` (card.ts) reads the reply's last paragraph of prose. It
  removes fenced code, quoted lines, inline code and URLs, trims closing markup, then checks for a `?` at the end. A
  question followed by more text doesn't count, and neither does a `?` only in code or a URL. Only the yes/no is
  used: the reply's text never reaches the card for this. At `turn.complete`, an answer that asks becomes needs-me
  `question` in **any** session, interactive ones included. An error or abort still wins.
- **It outlasts the idle that follows.** The probe logs (`sandbox/out/*.jsonl`) show `turn.complete` and then
  `session.state idle`. The idle branch used to clear any question, so it would have wiped this one at once. It now
  clears a permission or question only when the card was `waiting`, meaning a dialog's wait has ended.
- **A peer's message doesn't answer it.** Sessions message the brain all the time. A prompt, `busy` and a plain
  `turn.complete` used to clear the question, so one ping from another session hid it while it was still unanswered.
  Now a question asked in a reply (not a live dialog) stays through a turn a peer started, and only a prompt from the
  person clears it. A dialog that ends in `busy` was answered, so it still clears, peer turn or not.
- **Privacy.** Only the yes/no from `endsWithQuestion` is new on the card. The "what it said" shown for needs-you
  rows and digest lines is the card's existing `state`: the session's own `card` report (refused if it holds PHI or
  a secret), or the fallback's first prose line of the reply, replaced by `(hidden…)` when it looks sensitive. Both
  are clipped to 160 characters. No other reply text reaches the card.
- **Banner: yes, interactive too** (the person's call). It goes through the same `shouldNotify`, so the same reason
  doesn't ping twice in a row, and it is debounced 30 s. The trade-off: a reply ending "Want me to…?" now raises a
  banner in an interactive window, which it didn't before.
- **The brain's own wait** is a line at the top of its pane (`selfLine`), framed in the warning colour:
  `This brain needs you (question, 3m): answer below.` It shows only for a question, a permission or an error.
  Every brain answer ends `finished`, so showing that would mean a line after every reply.
- **The why.** A needs-you row's detail line leads with what the session said (its card state), then where it is.
  In the digest, a finished or errored line ends with what it reported:
  `SSO renewal (finished, 2h) · redcapcloud — New SAML cert installed…`. The action bar has a line on how to reach
  the session: `Open attaches it · or: claude attach <id>` (since spelled out further and verified: see "Review"), or for a window,
  `A Terminal window: switch to it to answer.`

**Verified.**
- Unit tests: the detector's cases, the turn rule in both kinds, the question surviving idle, a dialog's question
  still clearing.
- Hooks test: an interactive turn ending in a question gives `question` and one banner, the text isn't on the card,
  asking again doesn't banner again, and a prompt clears it.
- Mounted pane: the brain's line for a question and none for a finish, and the hint for both kinds.
- End to end: `test-q2` (same prompt as `test-q1`, fixed code) gave card `question`, still there after idle. The rig
  brain ending a reply with a question made its pane show the line ([shot](pane/needs-brain-question.png)).

## Review: a finished session is not an ask (2026-12-08)

Asked for by the brain after the person used the merged pane: "i am still confused about needs you and i still
[can't] see or do action on it". The direction (Review apart from the asks, the whole result, Seen, Open spelled out)
was approved by the person through the brain.

**Reproduced** in the rig (`SCENARIO=review node make-fleet.mjs`): two finished sessions sat under "Needs you" in alarm
yellow, their results cut at one line, the bar showing no result, and nothing to clear them.

![before](pane/review-before.png)

Found while reproducing: the results go **stale** because `applyFallback` returned early for a self-reported card,
so a turn's final answer never replaced a report made mid-turn. r2p2's card still said "waiting on DNS owner…"
after it had gone on to finish a log audit.

**Decision.**
- **Two groups.** "Needs you" holds only the asks: permission, question, error, in red or yellow. "Review" holds the
  finished ones, in blue, with the status `done · 45m` and the heading `Review · 2 · done: read the result, then
  Seen`. Header and digest count them apart: `Fleet · 14 · 1 needs you · 2 to review`, with `Review (done):` as its
  own digest section.
- **The whole result.** The bar shows the selected session's latest state in full: the card's `state`, at most 160
  characters, wrapped to at most 3 lines (`wrapText`). It is labelled `Result:` for a finished session and `Latest:`
  otherwise. It is the same privacy-checked line as before: no new reply text reaches the card or the pane.
- **A fresh result.** At turn end, a self-reported card takes the final answer's first substantive prose line as its
  state (`withResult`): lines ending in ":" are skipped, under 20 characters ("Done.") leaves the state as it was, and
  it is privacy-checked and clipped like every state. Title and topic stay the session's own.
- **Seen**, first in the bar for a finished session, clears it from Review **without touching the session**. It is
  kept in the brain's own store key `seen` (session id → that finish's `since`), not on the card, because each card
  has one writer, its session. A later finish has a new `since`, so it shows again. Seen applies to a finish only,
  never to an ask. It is view state like Group, so it isn't a policy action and isn't confirmed or audited.
- **Open, spelled out.** The bar says `Open: this terminal switches to it; ← then Esc comes back here · or: claude
  attach <id>`. **S5 is now verified**: in the rig (fullscreen), Open on a real `test-*` session handed the terminal
  to `claude attach` and that session filled the screen ([shot](pane/open-attached.png)). ← opened Claude Code's
  agent view, and Esc came back to the brain.

![after](pane/review-after.png)

**Nits from the person's review of the screenshots (same PR).**
- **The frame is one neutral colour** (`suggestion`, blue) in every state. It used to follow the name's colour, or
  fall back to `claude`, the red-pink accent, for an idle selection: after Seen the frame turned red. Red now means
  Stop or danger only. How much a session needs you shows on its name (red permission/error, yellow question, blue
  review).
- **One button row at the usual widths.** With Seen, the five buttons and Stop need 73 columns at the old spacing, so
  Stop wrapped in a 160-column terminal's dock. The bar now keeps 2 cells between buttons when the whole row fits,
  tightens to 1 to keep one row (never `][`), and wraps only below that. Stop keeps at least 3 cells and the right
  edge. A Review row fits one row from 68 columns (roomy from 72), others from 59 (roomy from 62). The dock asks for
  80 columns. At a 110-column terminal it wraps to two rows, with Stop at the right of the last
  ([narrow](pane/review-narrow.png), [wide](pane/review-wide.png)).
- **Seen is the primary button** on a Review item (Open is on every other row).

**Verified.** Unit tests cover the groups, header, digest, the seen filter (this finish only; a new one shows again;
never an ask), wrapping, the hint, Seen first in the bar, and the result at turn end. Mounted pane: the Review
heading, the whole result in 2 lines at 82 columns, Seen storing the finish's `since`, the row leaving Review while
staying selected, and nothing stopped or sent. In the rig, a **real click** on Seen moved r2p2 out of Review
(`1 to review`) and kept it selected as idle ([shot](pane/review-seen.png)).

## Read: open a finished session to see it, marked seen on return (2026-12-08)

> In the brain's own window Read now shows the session on the left, and it counts as seen once it leaves there
> ("Session on the left"). What follows still holds for a brain viewed any other way.

The person, after #2: "UI says seen, but in reality I can't see it. I want Seen to actually display it, not just
dismiss the notification." Their decision, relayed by the brain: Read replaces Seen on Review items.

**Reproduced** (main, bdf17ef, in the rig with a real throwaway session `test-read1` that had written a report): Seen
moved it out of Review, and its reply was never shown. Only the card's one state line was ever on screen
([before](pane/read-before.png), [after Seen](pane/read-before-seen.png)).

**Decision.**
- **Read** sits on a Review item where Open sits on other rows, and is its primary (blue) button. It uses the same
  mechanism as Open: `claude attach` gets this terminal, so the session's **whole last reply is on screen in its real
  transcript**. When the person comes back (← then Esc), the attach returns with exit 0 and the item is marked seen.
  A Review row never shows both Read and Open, because they would do the same thing.
- **Seen only after a real attach.** If the attach fails (no terminal to hand over, or a non-zero exit), the command
  is copied and the toast says `Couldn't open it here. It stays in Review. Copied, paste in a shell: claude attach
  <id>`, and nothing is marked ([wide](pane/read-failed.png), [narrow](pane/read-failed-narrow.png)). A Terminal
  window can't be attached: the toast says to switch to it, and it stays too.
- **The toast fits its box.** The terminal draws a toast as a fixed box, 35 characters a line under its "fleet"
  line and at most 3 lines, at 110 and 200 columns alike. The first wording named the session and ran past it ("…or
  press ← and pic…"). The name is gone (the selected row says which), the wording is shorter, and the command's
  words are joined by non-breaking spaces, so the terminal's word wrap keeps `claude attach <id>` whole on one line.
  `reachToast` (pane.ts) is tested to fit 34 × 3 in every variant.
- **Dismiss**, kept quiet: a dim, bracketless control at the right of the bar's title line, so it adds no width to
  the button row. It is the way to clear an item whose result the bar already showed in full, without opening it.
  (Dropping it would have left Read as the only way out of Review.)
- **Words.** The heading is `Review · 2 · done: Read to open the result`. The hint is the longest wording that fits:
  `Read: this terminal switches to it and marks it seen; ← then Esc comes back here`, then `Read: opens it here, marks
  it seen; ← then Esc returns`, then `Read: opens it here and marks it seen`. Open has a short form too.
- **Presses don't wait for the attach.** The first real Read showed `fleet: ui.press hook skipped: … did not answer
  within 10000ms`: the press waited for the whole attach, and the engine gives a press 10 s. Open and Read now start
  the attach and return at once; marking seen happens when the attach returns. A 15 s stay then marked it seen with
  no error.
- **Privacy is unchanged.** The brain never reads a transcript: the person reads it in the session itself. The card
  still holds only the privacy-checked state line.

**Verified.** Unit tests: Read in Open's place (never both), primary, the hint wordings at each width, and the same
bar widths as other rows. Mounted pane: Read with a failed attach (not seen, stays, the toast says why), then a
successful one (seen, out of Review, still selected, Open back), and Dismiss (seen with no attach), with the frame
neutral throughout. In the rig, for real: Read on `test-read1` showed its full report in this terminal
([shot](pane/read-attached.png)); ← then Esc came back with it marked seen and still selected
([shot](pane/read-back.png)); Read on a session that can't be attached left it in Review with the toast. Shots at
200 ([wide](pane/read-after-wide.png)) and 110 columns ([narrow](pane/read-narrow.png)).

## Stopped: a session whose process is gone shows stopped everywhere (2026-12-08)

The brain's report: "Cloud Armor prod preview" (ee211aa1, background) had stopped on its own (idle about an hour,
process gone) but showed "idle" in fleet_list, the digest and the pane. fleet_send to it then failed with the
engine's "no live session on this machine has id ee211aa1-…", and the person had to `claude attach` it by hand.

**Why.** Fleet knew "stopped" only from a card marked `ended`, which comes from a session end. An idle-out writes
none, so the card stayed `idle`. `claude agents --json --all` does say it, but fleet read only `state`, and that
keeps its last value (`done`, `blocked`). Seen in the real list: a live background session has a `pid` and a `status`
(`busy`, `idle`). One that idled out, or was stopped with `claude stop`, has neither. Only an explicit stop mid-turn
showed `state: "stopped"`.

**Decision.**
- **One liveness flag**, `Agent.isLive`, read in `parseAgents`: a window is live; a background session is live when
  it has a `pid` or a `status` and its state isn't `stopped`. The join makes every non-live one `ended` ("stopped"),
  whatever its card says. The list table, the digest (`(stopped)`), the pane (status `stopped`; for a needs-you or
  Review row, `stopped` on its detail line) and fleet_send all read that one flag, so they can't disagree.
- **fleet_send** to a stopped session returns at once, with no question and nothing sent: `"<name>" is stopped (idle
  background sessions stop after about an hour; its process is gone). Resume it with: claude attach <id>, then send
  again.` There is no resume-then-send: resuming means handing a terminal to `claude attach`, which a tool call can't
  do. A `--bg --resume` would be a new start, outside what fleet_send is allowed to do.
- **The pane** says what Open does for one, and why two buttons wait: `Stopped: Open resumes it; Message and Hand
  off need it running` (`Stopped: Open first to Message, Hand off` in a narrow dock), or for one to review, `Stopped:
  Read resumes it and marks it seen…`. Open and Read are unchanged (`claude attach` resumes a stopped session), and
  Open stays primary.
- **Message and Hand off are disabled on a stopped session** (the person's review of #4): both need its process, to
  take the message or to write the brief. A Button has no disabled state, so each is drawn as dim text in its usual
  `[ … ]`, same width, nothing to press (a real click on it in the rig left the prompt empty). Rename and Stop stay.
  The brain path matches: `fleet_handoff request` to a stopped source gets the same "Resume it with: claude attach
  <id>, then ask it for a brief again." Disabled was chosen over a relabel ("Message (Open first)"): it keeps the row
  one line, and the hint says why.
- **"stopped" looks like itself**, not idle's grey: italic in the theme's purple (`merged`), never red.
- **"Cardless and blocked" means a permission wait only while the process runs**: a stopped one shows `blocked` too
  (seen), and nothing waits in it.

**Verified.** The test fixtures now carry `pid` and `status` as the real list does. Tests: the liveness rule
(pid, status only, neither, `stopped`, a window); a stopped row ended despite an idle card; a cardless blocked stopped
one not a permission wait; the digest, table, pane status and detail line; fleet_send refused with the message and
nothing asked or sent; the bar's stopped hints at every width. Reproduced first (the test failed with "Idle: Cloud Armor
prod preview"), and in the rig on main ([before](pane/stopped-before.png)); after: [wide](pane/stopped-after.png),
[narrow](pane/stopped-narrow.png). For real: `test-stop1` was stopped with `claude stop` (its record: `done`, no
pid, no status) and shown as a stopped Review item ([shot](pane/stopped-review.png)). Read resumed it in this
terminal ([shot](pane/stopped-resumed.png)): the real list then showed a pid and `idle`. Back with ← then Esc it was
marked seen and showed live ([shot](pane/stopped-back.png)).

## Focus: the main area previews the selected session, from its card (2026-12-08)

> **Removed on 2026-12-22.** The session itself on the left does what this was for ("Session on the left"). Its list window
> stays, as the list's own ("The list window").

The person: "I want the left pane to change based on the selected session from the right menu." The plan below went to
them through the brain first, and they approved it as written.

**What the host allows.**
- There's no way to show another session live inside the brain. `$.ui.view({ agentId })`, the one call that puts
  another transcript in the main view, takes agents running in this process (subagents, forks, teammates) from
  `$.agent.list()`. Fleet sessions are separate processes.
- The only live view is `claude attach` (Open and Read). It takes the whole terminal: the brain's transcript, prompt
  and pane are hidden until ← then Esc. So "the left switches live, the right stays" can't be done.
- A pane can take the whole window: `$.ui.open({ placement: "full" })`, from the person's own input. While shown, it
  takes the keys; Esc, or typing text, returns to the brain's view and prompt.

**Decision: a focus view, card only.**
- `[ Focus ]` in the pane's header, or `/fleet focus`, opens the pane in the full window. On the left is the selected
  session's **preview**; on the right is the list. It is two columns from 95 columns of body (list 44 to 64 wide);
  under that, the preview stacks above the list. Esc, or typing, returns to the brain.
- **Selecting only previews.** Click a row, or Tab to it and press Enter: the left changes, nothing attaches, so
  moving through the list never switches the terminal and needs no settle delay. Open (or Read) in the preview does
  the real attach, as before.
- **What the preview shows**, from the card and `claude agents` only (`previewLines`):
  - status (or stopped), title, topic, where (folder, branch, worktree), kind;
  - for whom (requester, ticket, PIDs) and open fix-ledger items;
  - when it started and when its card last changed;
  - its id with `claude attach <id>`;
  - the bar: the latest state in full, how Open/Read gets there, the actions.
  Fields the card lacks are left out, and a session without a card says so.
- **What it can't show:** the transcript, the full last reply, tool output or diffs. The brain still never reads
  transcripts; `claude logs` would, and the person kept that rule. The heading says so: `Previewing · card only (Open
  shows the session itself)`.
- **Stopped** sessions are shown stopped and offered Open; selecting one never resumes it. **Review** items are not
  marked seen by a preview (you saw one card line, not the reply); Read still is what marks them.
- **The list scrolls on its own; the preview stays put** (the person's review of #5; at first the whole window
  scrolled, which could push the preview off screen). A scrolling Box may have nothing beside it, so in the focus view
  the pane draws a **window** of the list (`listItems`, `windowCount`) sized to its rows, with `↑ n more` / `↓ n more`
  marks. Its `ui.scroll` hook keeps the pane's own window still and moves the list window instead: a wheel tick one
  item, a page key about a page (`scrollStep`). Two columns: the preview sits beside it, fixed. Stacked: the preview
  is pinned at the top and the list window takes the rows left (`previewRows`).
- **The pick stays in view.** The list window follows the selected row as it draws (`ensureVisible`, moving as
  little as it takes), so a resize or a re-sort can't leave it out of sight. That stops once you scroll by hand,
  and picking a row starts it again. Tab reaches the rows shown; the wheel and page keys reach the rest.
- **One go-back hint and the title once** (same review). The host already draws "Esc to go back" on the full
  window's top row, and before the title it draws the plugin's name ("fleet"). So the pane drops its own hint, and the
  title is `· focus`: the top row reads `fleet · focus`.

**Found on the way.**
- Once, right after the rig brain started, `/fleet focus` left the pane docked. `ui.open` and `ui.panes` don't report
  the seat, so the command can't tell. I couldn't reproduce it later (0 of 6 tries right after start, at either key
  timing). The command now asks again 300 ms later, which is harmless because an open pane is retitled in place. Its
  reply still says to press `[ Focus ]` if the pane stays docked; the button seated it every time.
- The full view also dropped back once when I edited the mod's source (the host reloads it). It held 40 s untouched.

**Verified.**
- Unit tests: the column split and stack threshold, the preview's fields with a full card and with a bare one
  (window, stopped, no card, topic equal to the result).
- Mounted:
  - Focus opens `placement: "full"` focused;
  - the full view has two columns at 200 (120 + 64) and a stack at 80, no line too wide, and no Focus button inside;
  - picking rows changes the left;
  - a Review item stays unseen, and a stopped one gets italic "stopped" and a primary Open;
  - no attach and no send happens while previewing.
- Rig, with real clicks in fullscreen: [before](pane/focus-before.png) (main: selecting changes nothing on the left);
  after at [200](pane/focus-wide.png), a [Review](pane/focus-review.png) and a [stopped](pane/focus-stopped.png)
  selection, [110](pane/focus-narrow.png), [80, stacked](pane/focus-stacked.png); Esc returned to the brain with the
  docked pane.
  After the review fixes: a long list in a 30-row window, wheel-scrolled and a row picked, with the preview still in
  place ([shot](pane/focus-scrolled.png)); the stacked view keeps the pick in view after a resize.

## Filter: a click on a session shows only its messages (2026-12-08)

> **Removed on 2026-12-22**, for the same reason ("Session on the left"). `/fleet gc` drops the tags it kept.

The whole record (cause, host facts, design, verification, screenshots): [decisions/filter.md](decisions/filter.md).
This file is long; new sections go under `decisions/`.

- **Why.** PR #7 (a docked click opened the focus view) got the person stuck: their brain is a background session
  viewed with `claude attach`, where Open can't switch and its toast hid under the full view. They asked instead for
  the docked layout to stay and a click to filter the brain's conversation. Plan and mockups approved first.
- **PR #7 reverted.** A docked row's press (click or Enter) selects it and filters the conversation to it; again or
  `[ Show all ]` shows everything, and Esc too while the pane holds the keyboard (not right after a row click). `[ Focus ]` and `/fleet focus` stay; there a pick only previews.
- **Tagged by turn, not draw order.** A row is about S when it is S's message (envelope socket pid, else a unique name),
  in a turn S's message started or was delivered into, in a turn whose fleet tool names S, or typed while filtered
  to S. Rows drawn while a turn runs show when that turn is about S.
- **The pane line:** `Filtered: <name> · N messages · N new elsewhere · [ Show all ]`, on two lines when narrow;
  `»` (accent) marks the filtered row wherever the selection `▶` is.
- **Open and Read where this terminal can't switch** (a background brain): the hint says `Open: copies claude attach
  <id> to paste in a new terminal tab`, and after a press the bar says `Copied: …` once (Read: it stays in Review), no
  toast. Read marks seen only after a real attach. This replaces the toast "Read" describes.
- **Docked list window:** its marks count hidden sessions, not lines.
- **Privacy:** ids only (message and tool ids to session ids, turn counts), never text; the newest 1,000 rows in the
  store under `thread:<brain id>`.
- **Can't:** hide the host's command echo, `∷` notices and the newest turn's duration line; tag history from before this (peer messages aren't in
  `session.messages`).

## Stop: only the worktree a session created (2026-12-08)

Record: [decisions/stop-worktree.md](decisions/stop-worktree.md). `fleet_stop` treated a session in a subfolder of
another session's worktree as owning it: it refused to stop it, or would have said it deletes it. Reproduced:
`claude rm` of such a session leaves the worktree. Now a worktree is a session's own only when it runs at its root;
from a subfolder, a stop just stops and removes the session.

## Card origins: who a turn is from; a notice isn't the person (2026-12-08)

Record: [decisions/card-origins.md](decisions/card-origins.md). Whether a turn is a peer's is now kept per turn id from
`turn.start` (a message queued into a running turn raised its `prompt.submit` before that turn ended, and the one
session-wide flag took its origin). A background task's `<task-notification>` prompt no longer names an untitled
session or answers its waiting question.

## Question text: what a waiting dialog asks (2026-12-08)

Record: [decisions/question-text.md](decisions/question-text.md). A session waiting on an AskUserQuestion dialog showed
only `question: AskUserQuestion`. Now its card holds what it asks (`needsMe.ask`), from the session's own tool call,
never a transcript: the first question clipped to 120 characters, option labels when short, `(+N more)`, privacy-checked
whole with `(hidden: looks sensitive)` as the fallback, gone when answered. The row, the digest, the bar (`Asks: …`)
and the focus preview say it.

## Lighter context: fewer tokens on each prompt (2026-12-10)

The person asked to cut what fleet adds to prompts; every brain turn resends the whole conversation.

- **The card reminder** used to ride on every prompt once a card was a guess or an hour stale. Now it goes once per
  card state: the conversation's card, its start and its last self report. It goes again only after the card is
  updated and goes stale again, or a new card begins (`/clear`). It never goes on a peer's message or a task notice.
- **The brain's digest** on a prompt (after 10 minutes away) is skipped when nothing changed since the last digest the
  brain saw (`digestFingerprint`: each session, its activity, its needs-me reason and since). Digests the brain sees
  count: on attach, on `/fleet`, `/fleet digest` and `fleet_list`.
- **Idle sessions are counted, not named** (`Idle: 12 (10 stopped, 2 idle 7d+)`) in what rides on a prompt, the
  attach log and `fleet_list`, whose table names every session anyway. `/fleet` and `/fleet digest`, which the person
  runs, name them.
- **The brain's own instructions** (`brain-template/CLAUDE.md`) gain a "Token budget" section: screenshots, briefs,
  relays, batching, no polling, and suggesting `/clear` in a long conversation.

Verified: register tests for the reminder (once, then not; again after an update goes stale; never on a peer's or a
notice's prompt; a new card after `/clear`), a mounted test for the digest (rides once, skipped when unchanged,
again after a change, whole on `/fleet digest`), and unit tests for the compact line and the fingerprint. The
reminder and digest tests fail on main.

## Remove: the bar's Remove, and "Remove stopped (N)" (2026-12-14)

Record: [decisions/remove.md](decisions/remove.md). The bar's `Stop` is now **Remove**. On a running session it reads
**Stop & remove** when that label costs the bar no extra line. It works on stopped sessions, with a question that
fits them. The header gains a red **Remove stopped (N)**, hidden at 0, on its own line when the pane is narrow. It
fills the prompt for `fleet_remove_stopped`, which removes every stopped or finished background session after **one**
confirmation naming them. Never one that works, asks or is a window. Each goes through `decide` as `stop` (a denied
one is skipped and logged) and the worktree guard (unsaved work is skipped and named). It is always confirmed, each is
re-checked before it goes, and there is one audit line per session. The bar's one-row widths change from 59/62 to
61/64 (`Remove`) and 68/71 (`Stop & remove`), superseding the figures in "Review" above. Verified with real
removals in the pane rig.

## Remove on click: the pane's Remove buttons act, through the policy's dialog (2026-12-14)

Record: [decisions/remove-on-click.md](decisions/remove-on-click.md). A click on Remove (or Stop & remove) or Remove
stopped used to fill the brain's prompt and wait for Return. Now it runs the removal at once through `decide` and the
policy's own confirmation. A click always asks, even where the policy would let a stop run by itself. One dialog at a
time; the audit log as before; the outcome under the header and as a `fleet:` notice. Message, Hand off, Rename and New
still fill the prompt: they need words. Reproduced and verified in an attached background brain (`attach-rig.sh`).


## New: the folder as an @ mention, from a set default (2026-12-17)

Record: [decisions/new-folder.md](decisions/new-folder.md). The pane's New used to fill `Start a session in ~/ about `.
Now it fills `Start a session in @<folder>/` with the caret at the end, so the host's `@` typeahead lists that folder's
subfolders at once. The folder comes from `newFolder` in the brain's `.fleet-brain` marker (the person's:
`/Users/ihabz/php`), else the home folder. `fleet_start` and hand-offs take an `@` folder (`resolveFolder`). Verified
in the pane rig with real clicks. At narrow widths, with the pane inline, the host draws no typeahead, but Tab still
completes.

## The list window (2026-12-08, once part of "Focus")

A scrolling Box may have nothing fixed beside or under it, so the pane draws a **window** of its list (`listItems`,
`windowCount`) sized to the rows it has, with `↑ n more` / `↓ n more` counting sessions. Its `ui.scroll` hook keeps the
pane still and moves the list: a wheel tick one item, a page key about a page. The window follows the selected row as it
draws (`ensureVisible`) until the person scrolls by hand. So the header and the bar never move.

## Session on the left: a click opens the session itself (2026-12-22)

Record: [decisions/session-on-the-left.md](decisions/session-on-the-left.md). The person found the brain's left side useless:
a click filtered the brain's chat, which shows what was said *about* a session, not the session. Now `brain` opens a window
with two sides (a tmux split nobody sees), and **a click runs `claude attach` on the left**: the real session, live, to read
and answer. The list stays on the right with **Next question (N)**, **Back to the brain** and a box to ask the brain. A
finished session counts as read once it leaves the left. tmux is the one source for what is there. The filter, `Show all` and
Focus are gone.

What is typed on the left counts as the person's words, so the brain's guard now refuses tmux, AppleScript typing and
`claude attach` from the model: a guard against a slip, not a sandbox. Without tmux 3.3, on the phone, or for a session with a
window of its own, the pane works as before. Verified in the split rig with real mouse events; the real Terminal.app is still
to be checked.
