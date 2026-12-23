# claude-fleet

Keep track of many Claude Code sessions from one place.

- **`fleet` mod** (in every session): each session keeps a **card** with its topic, state, folder/branch, open
  fix-ledger items and whether it **needs you** (permission, question, error, finished). It raises a macOS banner
  when a session starts needing you. Cards never carry PHI or secrets.
- **The brain** (`~/claude-brain`, a background session named `brain`): shows the whole fleet as a digest and in a
  pane, and can **start, message, hand off to, rename, stop and migrate** sessions. Every action goes through
  `policy.json`, is confirmed by you, and is logged in `log/actions.jsonl`.

Design: [docs/SPEC.md](docs/SPEC.md) · spike findings: [docs/DECISIONS.md](docs/DECISIONS.md) · tests:
[docs/TESTING.md](docs/TESTING.md).

## Install

```
~/claude-fleet/scripts/install.sh --dry-run   # see every step, change nothing
~/claude-fleet/scripts/install.sh             # asks before each step
```

It asks before each of these:
1. Installs `fleet@claude-fleet` user-wide, read from this folder.
2. Creates `~/claude-brain` from `brain-template/`.
3. Asks you to open `~/claude-brain` once to trust it.
4. Starts the brain.
5. Adds a `brain` command to `~/.zshrc`, or offers to update an older one.
6. Adds the no-subagent carve-out to `~/.claude/CLAUDE.md` (SPEC §6.4).
7. Adds a pointer line to `~/.claude/mods/MODS.md`.

Each step is skipped when it's already done.

## Daily use

| You want | Do |
| --- | --- |
| See who needs you | `brain`, or ask it "what needs me?" |
| Read or answer a session | Click it in the list: it opens on the left, live. **Back to the brain** closes it again; the session keeps running |
| Go through everything that waits on you | **Next question (N)**: each press opens the next one on the left, questions first, then finished work to review |
| Ask the brain while a session is open | **Ask the brain…** under the list. **Fleet list** brings the list back |
| The pane | It opens by itself in a wide window; `/fleet` opens it at any width. `/fleet digest` prints the digest; `/fleet gc` drops stale cards |
| Done with a finished one | It is under **Review**. Click it to read its whole last reply on the left; it counts as read once you move on. **Dismiss** (dim, top right of the bar) clears it without opening |
| Start one | "start a session in ~/php/redcap-deploy-gcp about the OOM restarts", or pane **New**: it fills `Start a session in @<folder>/` and the `@` typeahead lists the folders there (↓ and Tab pick one), then type ` about …`. The folder is `newFolder` in `~/claude-brain/.fleet-brain` (e.g. `"newFolder": "~/php"`), else your home folder |
| Message one | "tell OOM restarts to rerun the tests", or pane **Message** |
| Hand off | "hand off OOM restarts to a new session": the brain asks it for a brief, you review it, it's delivered |
| Remove one | "remove test-a", or pane **Remove** (**Stop & remove** on a running one). Stops it if it runs, then takes it out of the fleet; works on stopped ones too. Always confirmed; refused if its worktree has unsaved work |
| Remove every stopped one | Pane header **Remove stopped (N)**: every stopped or finished background session, after one confirmation that names them. Never one that works, waits on you or is a window; one whose worktree has unsaved work is skipped and named. Each removal is logged |
| Move your Terminal windows to the background | "migrate my sessions": one at a time, you close each window when asked (⏳ rehearsal pending) |

![A session's question, answered on the left; the fleet list on the right](docs/pane/left-question.png)

**The window.** `brain` opens a window with two sides. A click gives a side the keyboard, and so does F6; the highlighted
title is the side you type into. Drag the border to resize. Copying works as in any Claude Code session: what you select is
copied. `←`, `/exit`, Ctrl+Z or closing the window leave a session; they never stop it. It needs tmux 3.3 or later
(`brew install tmux`), which you never see. Without it `brain` opens the brain alone, and Open copies `claude attach <id>`.

**A session with a window of its own** (one you started in Terminal or in an editor) can't open on the left. Its row names the
app, and **Show** brings that app forward.

**The bar.** The selected session's actions are in the framed bar under the list, titled with its name. Remove sits apart at
the right, in red. **Remove** and **Remove stopped** act on the click: the policy's confirmation opens at once, and nothing is
removed without your yes. **Message**, **Hand off**, **Rename** and **New** start the words in the brain's prompt (e.g.
`Tell "test-a": `), because they need the rest from you; what you had typed there stays. **Rename** changes the name the fleet
shows; the session's own name changes only if you `/rename` in it.

**Clicks do nothing in the pane but the keys work?** That's the terminal window, not fleet. In macOS Terminal,
check View › Allow Mouse Reporting (⌘R), or open a new window and run `brain`. (Seen 2026-12-08: the old window
ignored clicks, and a new one worked.)

⏳ marks behaviour not yet verified end to end; see [docs/TESTING.md](docs/TESTING.md).

## Policy

`~/claude-brain/policy.json`:
- `mode`: `dispatcher` (everything confirmed) or `orchestrator`.
- `actions`: `confirm`, `auto` or `deny` for each action.
- `alwaysConfirm`: `stop` and anything matching `prodPatterns` are confirmed in any mode.
- `targetPattern`: optional; limits which session names the brain may act on.

A missing or broken policy confirms everything. The confirmation dialog lists **Cancel** first and only the exact
**Do it** counts as yes. AskUserQuestion can resolve by itself when you are away (`afkTimeoutMs`); which option it
then picks is unverified, so Cancel is first to be safe. An unattended background dialog was seen waiting 2 h
without resolving.

## Develop

```
claude plugin validate plugins/fleet
claude plugin test plugins/fleet
```

E2E runs use throwaway `test-*` sessions in `sandbox/` and a sandbox brain (`sandbox/brain`, limited to `test-*`).
See [docs/TESTING.md](docs/TESTING.md).
