# claude-fleet

Keep track of many Claude Code sessions from one place.

- **`fleet` mod** (in every session): each session keeps a **card** with its topic, state, folder/branch, open
  fix-ledger items and whether it **needs you** (permission, question, error, finished). It raises a macOS banner
  when a session starts needing you. Cards never carry PHI or secrets.
- **The brain** (`~/claude-brain`, a background session named `brain`): shows the whole fleet as a digest and in a
  pane, and can **start, message, hand off to, rename, stop and migrate** sessions. Every action goes through
  `policy.json`, is confirmed by you, and is logged in `log/actions.jsonl`.

Design: [docs/SPEC.md](docs/SPEC.md) · spike findings: [docs/DECISIONS.md](docs/DECISIONS.md) · tests:
[docs/TESTING.md](docs/TESTING.md) · UX review: [docs/ux/README.md](docs/ux/README.md).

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
5. Adds a `brain` command to `~/.zshrc`.
6. Adds the no-subagent carve-out to `~/.claude/CLAUDE.md` (SPEC §6.4).
7. Adds a pointer line to `~/.claude/mods/MODS.md`.

Each step is skipped when it's already done.

## Daily use

| You want | Do |
| --- | --- |
| See who needs you | `brain` (attaches the brain), or ask it "what needs me?" |
| The pane | `/fleet` in the brain (opens at any width). `/fleet focus` opens it in the whole window; `/fleet digest` prints the digest; `/fleet gc` drops stale cards |
| Switch to a session | Pane: select it, then **Open**: this terminal switches to it; ← then Esc comes back to the brain. In a brain you attached to (`brain`), Open copies `claude attach <id>` and the bar says so: paste it in a new terminal tab |
| See what a session and the brain said | Click the session in the pane (or Enter on it): the brain's conversation on the left shows only its messages. Click it again or **[ Show all ]** for everything |
| Look over sessions without leaving the brain | Pane **[ Focus ]** (or `/fleet focus`): pick a session on the right, its card shows on the left. Card only, not its transcript: Open shows the session itself. Esc returns |
| Done with a finished one | It is under **Review**: select it and press **Read**. This terminal switches to it, with its whole last reply on screen. ← then Esc comes back, and it's marked seen. In a brain you attached to, Read copies `claude attach <id>`: open it in another tab and it leaves Review as soon as its reply is on screen there. **Dismiss** (dim, top right of the bar) clears it without opening; **Undo** brings it back for a few seconds |
| Go through what needs you | Pane **[ Next ]** (or `n`) selects the next session that needs you, then what waits for review, and the bar says where you are (`2 of 4`). Nothing moves by itself |
| Work from the keyboard | **ctrl+x tab** gives the pane the keys; the line under its header then lists them: `o` Open (or Read), `m` Message, `h` Hand off, `r` Rename, `n` Next, Esc back. Stop has no key |
| Start one | "start a session in ~/php/redcap-deploy-gcp about the OOM restarts", or pane **New** |
| Message one | "tell OOM restarts to rerun the tests", or pane **Message** |
| Hand off | "hand off OOM restarts to a new session": the brain asks it for a brief, you review it, it's delivered |
| Stop one | "stop test-a", or pane **Stop**. Always confirmed; refused if its worktree has unsaved work (worktrees: ⏳ S8) |
| Move your Terminal windows to the background | "migrate my sessions": one at a time, you close each window when asked (⏳ rehearsal pending) |

In a short pane (below 110 columns the fullscreen layout gives it a third of the window), calm rows take one line, and with no room for a list, a stepper in the bar, `[ < ] 3 of 15 [ > ]`, walks the sessions; the bar's buttons are always there. Message, Hand off, Rename and Stop name the session and its id in the prompt; Message keeps what you had typed as the message.

In the pane, **click a session (or Tab to it and press Enter) to select it**. Its actions are in the framed bar under
the list, titled with that session's name. Stop sits apart at the right. Pane buttons fill the brain's prompt (e.g.
`Stop "test-a"`) so that every action takes the same confirmed path.
**Rename** changes the name the fleet shows; the session's own name changes only if you `/rename` in it.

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
