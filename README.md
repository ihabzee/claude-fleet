# claude-fleet

Keep track of many [Claude Code](https://claude.com/claude-code) sessions from one place: who needs you, who is
working, who finished, and what each one is asking, without attaching to them one by one.

![The fleet pane docked beside the brain's conversation: sessions grouped into Needs you, Review and Working, with
the selected session's question and actions in the bar](docs/images/pane-docked.png)

claude-fleet has two parts:

- **The `fleet` plugin**, loaded in every session. Each session keeps a small **card**: its topic, its state, its
  folder and branch, and whether it **needs you** (a permission prompt, a question, an error, or finished work to
  review). When a session waits on a question dialog, the card says what it asks. A macOS banner tells you when a
  session starts needing you. Cards are privacy-checked and never carry secrets or record-level data.
- **The brain**, one background session (named `brain`, in `~/claude-brain`) that reads every card. It shows the
  fleet as a digest and in a pane, and it can **start, message, hand off to, rename, stop and migrate** sessions for
  you. Every action goes through `policy.json`, is confirmed by you, and is logged in `log/actions.jsonl`.

Status: a personal project, built for my own daily workflow on macOS. It relies on Claude Code's plugin hooks API
(hooks modules, panes and background sessions), so it moves with that API.

## Requirements

- macOS (banners use `osascript`; the pane was built and tested in Terminal.app)
- A recent [Claude Code](https://claude.com/claude-code) with plugin hooks modules and background sessions
  (`claude --bg`, `claude attach`, `claude agents`)
- `git` and `jq`

## Install

Clone the repo, then run the installer. It asks before every step; `--dry-run` only prints the plan.

```sh
git clone https://github.com/ihabzee/claude-fleet.git ~/claude-fleet
~/claude-fleet/scripts/install.sh --dry-run   # see every step, change nothing
~/claude-fleet/scripts/install.sh             # asks before each step
```

The steps:

1. Adds the repo as the `claude-fleet` plugin marketplace and installs `fleet@claude-fleet` for every session.
2. Creates `~/claude-brain` from `brain-template/` (set `FLEET_BRAIN_HOME` for another folder).
3. Asks you to open `~/claude-brain` once in Claude Code, so the folder is trusted.
4. Starts the brain as a background session.
5. Adds a `brain` command to `~/.zshrc` that attaches to it.
6. Optional: adds a note to `~/.claude/CLAUDE.md` saying the brain may act on peer sessions within its policy
   (useful if your instructions forbid subagents or delegation).
7. Optional: adds a pointer line to `~/.claude/mods/MODS.md`.

Each step is skipped when it's already done. Running sessions pick up the plugin after `/reload-plugins` or a restart.

## Daily use

Run `brain` to attach to the brain, then `/fleet` to open the pane.

| You want | Do |
| --- | --- |
| See who needs you | `brain`, or ask it "what needs me?". `/fleet digest` prints the digest |
| The pane | `/fleet` (opens at any width). `/fleet focus` opens it in the whole window; `/fleet gc` drops stale cards |
| See what a session and the brain said to each other | Click the session in the pane (or Enter on it): the brain's conversation shows only that session's messages. Click it again, or **[ Show all ]**, for everything |
| Look over sessions without leaving the brain | **[ Focus ]** (or `/fleet focus`): pick a session on the right, its card shows on the left. Esc returns |
| Switch to a session | Select it, then **Open**. From an interactive brain this terminal switches to it (← then Esc comes back). From a brain you attached to, Open copies `claude attach <id>` for you to paste in a new terminal tab, and the bar says so |
| Answer a question a session is waiting on | Its row and the bar say what it asks (`Asks: …`); **Open** takes you there |
| Done with a finished one | It is under **Review**: select it and press **Read** to open it with its last reply on screen; it's marked seen once you were there. **Dismiss** clears it without opening |
| Start one | "start a session in ~/src/api-service about the OOM restarts", or **New** |
| Message one | "tell OOM restarts to rerun the tests", or **Message** |
| Hand off | "hand off OOM restarts to a new session": the brain asks it for a brief, you review it, it's delivered |
| Rename one | **Rename** changes the name the fleet shows; the session's own name changes only if you `/rename` in it |
| Stop one | "stop api-check", or **Stop**. Always confirmed; refused if its worktree has unsaved work |
| Move Terminal windows to the background | "migrate my sessions": one at a time, you close each window when asked ⏳ |

**In the pane**, a click on a session selects it; its actions are in the framed bar under the list, and Stop sits
apart at the right. Pane buttons fill the brain's prompt (for example `Stop "api-check"`), so every action takes the
same confirmed path. The keyboard works too once the pane has it (click its header): the arrow keys move between
its buttons and rows, Enter presses or filters, and Esc clears the filter.

![Filtered: after a click on "Deploy check", the brain's conversation shows only that session's message and the
reply; the pane line says "Filtered: Deploy check · 1 message · [ Show all ]"](docs/images/pane-filtered.png)

![The focus view: the selected session's card on the left (status, topic, where, kind, id) with its bar, and the
fleet list on the right](docs/images/focus-view.png)

**Clicks do nothing in the pane but the keys work?** That's the terminal window, not fleet. In Terminal.app, check
View › Allow Mouse Reporting (⌘R), or open a new window and run `brain`.

⏳ marks behaviour not yet verified end to end; see [docs/TESTING.md](docs/TESTING.md).

## Privacy and safety

- **Local only.** Cards live in Claude Code's plugin store on your machine. Nothing is sent anywhere.
- **Checked before stored.** Card text (titles, states, what a question asks) goes through a privacy check for record
  values, contact details, identifiers and secrets (tokens, keys). Anything that fails is stored as
  `(hidden: looks sensitive)`. Tool calls are recorded by name only, never their input.
- **No transcripts.** The brain never reads another session's transcript; it sees only cards and `claude agents`.
  Filtering the brain's own conversation keeps only message ids, never their text.
- **Confirmed and logged.** The brain acts only through its `fleet_*` tools. Direct `SendMessage` and
  `claude --bg / stop / rm` on its shell are refused. Each action is decided by `policy.json`, confirmed by you in a
  dialog, and appended to `log/actions.jsonl`.

## Policy

`~/claude-brain/policy.json`:

- `mode`: `dispatcher` (everything confirmed) or `orchestrator`.
- `actions`: `confirm`, `auto` or `deny` for each action.
- `alwaysConfirm`: `stop`, and anything matching `prodPatterns`, are confirmed in any mode.
- `targetPattern`: optional; limits which session names the brain may act on.

A missing or broken policy confirms everything. The confirmation dialog lists **Cancel** first, and only the exact
**Do it** counts as yes.

## Known limits

- A background brain you view with `claude attach` can't hand its terminal to another session (Claude Code allows that
  only in an interactive session), so there Open and Read copy the `claude attach` command instead.
- The conversation filter can't hide Claude Code's own rows (slash-command echoes, notices), and it can only sort
  messages from after it was installed.
- Starting a session in a new git worktree, and the guided migration, are not verified yet (⏳).

## Develop

```sh
claude plugin validate plugins/fleet   # manifest, hooks and type checks
claude plugin test plugins/fleet       # unit and mounted tests (hooks/*.test.ts)
```

End-to-end runs use throwaway sessions in `sandbox/` and a sandbox brain. `sandbox/pane-rig` drives the pane in tmux
with a fake fleet, real clicks and screenshots. See [docs/TESTING.md](docs/TESTING.md).

Docs: [docs/SPEC.md](docs/SPEC.md) (design), [docs/DECISIONS.md](docs/DECISIONS.md) and
[docs/decisions/](docs/decisions) (what was found and decided, and why), [docs/TESTING.md](docs/TESTING.md).

## License

[MIT](LICENSE)
