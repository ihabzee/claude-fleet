# claude-fleet — Spec

**Status:** v0.1 · approved 2026-12-07 · M0 spikes in progress, findings in [DECISIONS.md](DECISIONS.md).
**Working name:** `claude-fleet` (repo), `fleet` (mod), `brain` (the managing session). See [Open questions](#12-open-questions).

---

## 1. Problem

Measured on 2026-12-07 (Claude Code 2.1.339):

- 13 live interactive sessions, each its own Terminal.app window, across 8 folders; some 20 days old.
- 4 sessions in `redcap-deploy-gcp` named `-59 / -9c / -8e / -78` — indistinguishable. 5 sessions renamed by hand.
- 2 background sessions from July stuck in `blocked`.
- History: 35× `/clear`, 6× `/rename`, 2× `/resume`, 0× `claude agents` / `attach`.

Your pains, in your words: **telling sessions apart**, **knowing who needs me**, **switching & starting**,
**managing many sessions**.

## 2. Scope

### v1 goals

1. Every session has a self-maintained **card** and a meaningful auto **name**.
2. You learn when a session **needs you** (macOS notification + brain digest).
3. A **brain** session shows the whole fleet in a live **pane** and can **start, message, hand off, stop and migrate**
   sessions — each action confirmed by you (Dispatcher mode).
4. Every brain action goes through a **policy layer** + audit log, so Orchestrator mode later is a policy change,
   not a rewrite.
5. Your 13 existing sessions are **migrated** to background sessions without losing history.

### Not in v1 (designed for, not built)

Orchestrator autonomy · phone / Remote Control · Desktop app · cloud/teleport · scheduled digests ·
per-folder model presets · archive/revive · fuzzy switcher · relay questions between sessions · fork-based hand-off.

## 3. Decisions (from the Q&A)

| Topic | Decision |
| --- | --- |
| Where sessions live | **Background sessions + attach** (`claude agents`, `claude attach`), one terminal |
| Brain authority | **Dispatcher + confirm** now; foundation for **Orchestrator** later |
| "Transfer" means | Switch focus · hand off a task · (continue elsewhere: later) |
| Card fields | Topic + current state · needs-me reason + wait time · folder/branch/worktree · who/ticket/PID + open fix-ledger items |
| Naming | **Auto-title**, re-titled when the topic shifts, until you `/rename` — then yours sticks |
| Summaries | **Self-reported** by each session (mod tool, like fix-ledger), no PHI; heuristic fallback |
| Alerts | **macOS notification** per event + **brain digest** |
| Scale | Up to ~15 sessions |
| Fleet list order | Default **by status**; toggle **by project/folder** |
| Same folder busy | **Ask; offer worktree** if git repo; non-git folders share |
| Remove | **Hard remove** (stop + drop card; transcript stays on disk as Claude Code keeps it) |
| Brain home | **Dedicated folder** `~/claude-brain`, long-lived background session named `brain` |
| Fleet view | **Pane in the brain** (built-in agent view can't be extended by mods) |
| No-subagent rule | **Carve-out line** in global CLAUDE.md (text in §6.4) |
| Continue elsewhere | **Not in v1** |
| Migration | **Guided**: per session, approve name → you close the window → resumed in background |
| Start sessions | **Ask the brain** + **New button in the pane** |
| Switch | **From the brain pane**; native agent view / `claude attach <name>` is an accepted fallback |
| Hand-off | **Brief + confirm** |
| Always confirm (even as Orchestrator) | **Prod / deploy actions**, **stopping sessions** |
| Digest | **When you open (attach to) the brain**, and on demand |
| Launch defaults | **Inherit global** (Opus · effort xhigh · auto mode) |
| Code home | **Local git repo** `~/claude-fleet`, registered as a plugin marketplace; remote on your **personal GitHub** (`ihabzee`), **not susom** |
| Worktree on stop | **Guard, then clean**: refuse if work would be lost; clean → remove folder, keep branch |
| Spikes | **Throwaway sessions allowed, sandbox only** (`test-*` in `sandbox/`); real sessions never touched |
| Name | **fleet** (`/fleet`, mod `fleet`, repo `claude-fleet`) |
| Shell alias | **`brain`** in `~/.zshrc`, added by the install script |

## 4. Architecture

```
            you ──attach──► brain (bg session, ~/claude-brain)
                              │  fleet pane · digest · fleet_* tools
                              │  policy layer ─► audit log
                              ▼
   ┌──────── native Claude Code ───────────────────────────────┐
   │ claude --bg / stop / rm / attach · claude agents --json    │
   │ SendMessage (peer sockets) · --name · --worktree           │
   └────────────────────────────────────────────────────────────┘
          ▲                ▲                 ▲
     session A        session B         session C      (each runs the fleet mod)
     card + state     card + state      card + state ─► shared card store
     notifications    notifications     notifications ─► macOS notification
```

### 4.1 The `fleet` mod (installed user-wide; runs in every session)

| Piece | How |
| --- | --- |
| **Card tool** `mcp__fleet__card` | Model tool the session calls when its topic or state changes. Its description says when and states the no-PHI rule; a short reminder rides on `prompt.submit` while the card is a guess or an hour stale, once per card state (again only after the card is updated and goes stale, or a new card begins), never on a peer's message or a task notice (DECISIONS "Lighter context"). (`prompt.compose` is skipped by sec-default: DECISIONS S7.) |
| **Heuristic fallback** | Until the session reports: last prompt (envelope stripped, cut) + first prose line of the last reply. Text that fails the privacy check becomes a placeholder. |
| **State tracking** | `session.state` (`busy` / `waiting` + `waitingFor` / `idle`) and main-loop `turn.complete` (`answer` / `error` / `aborted`) → `needsMe`. **Default:** `finished` is set only for delegated work (a background session, or a turn the brain started by message); an interactive session answering you is just idle, so open windows don't all "need you". An answer whose last prose paragraph ends with `?` is `question` in any session, and outlasts the idle that follows (DECISIONS "Needs you"). `claude agents --json` is a cross-check (DECISIONS S3). |
| **Naming** | The card's `title` (≤ 40 chars) is the proposed name. A mod can't set the native name (S2), so the brain sets it with `--name` at launch and migration; later re-titles show on the card. After `/clear` the card starts fresh under the new id. |
| **Where** | cwd, repo root, git branch, linked-worktree folder (from `git rev-parse`). |
| **Notifications** | On entering a needs-me reason: `$.ui.notify`, else a macOS banner through `osascript` (`fleet · <name>` / `needs permission (Bash)`). Once per new reason, 30 s debounce. Not yet: skipping the session you are attached to (waits on the attach signal, DECISIONS §Spec changes 5). |
| **Card store** | `$.store` key `card:<sessionId>`, written only by that session; brain reads all. Kept, marked `ended`, when the session ends (a stop or a closed window comes back under the same id); removed by the brain. **The brain's GC must exist before the M6 user-wide install**: ended cards and every `/clear` add entries under the store's 4 MiB cap. The store is per plugin *source*, so the brain and every session load fleet from the same install (S1). |

`session-status` stays as is (status line shows the name); `fleet` does not duplicate it.

### 4.2 Card schema

```json
{
  "v": 1, "sessionId": "97e9648a-…", "kind": "background",
  "title": "OOM restarts on som-prod", "source": "self",
  "topic": "Investigate OOM restarts on som-prod pods",
  "state": "Raised memory limit in values-prod.yaml; checking rollout",
  "needsMe": { "reason": "permission", "since": "2026-12-07T21:58:00Z", "tool": "Bash" },
  "activity": "waiting",
  "where": { "cwd": "~/php/redcap-deploy-gcp", "repoRoot": "~/php/redcap-deploy-gcp", "branch": "fix/oom", "worktree": null },
  "who": "Jen", "ticket": "REDCAP-1234", "pids": [279], "ledgerOpen": 2,
  "startedAt": "…", "updatedAt": "2026-12-07T21:58:03Z", "selfReportedAt": "…", "endedAt": null
}
```

The type is `Card` in `plugins/fleet/types/index.d.ts`. `activity` ∈ `busy | waiting | idle | ended`. The native name
and the `agents --json` state are joined in by the brain on read.

`needsMe.reason` ∈ `permission | question | error | finished`. Digest priority: permission > question > error >
finished, then longest wait first. `needsMe` never carries command text (it can contain record data): tool name only.
For a question dialog, `needsMe.ask` holds what it asks: the first question clipped to 120 characters, its option
labels when short, `(+N more)`; privacy-checked whole, `(hidden: looks sensitive)` when that fails; taken from the
session's own AskUserQuestion call, never a transcript; gone when it is answered (DECISIONS "Question text").

### 4.3 The brain

- Folder `~/claude-brain`: `CLAUDE.md` (role, rules, digest format; symlinked from the repo), `policy.json`,
  `log/actions.jsonl`, `handoffs/`, `.claude/settings.json`.
- Runs as a background session named `brain`; you open it with `claude attach brain`.
- **The brain keeps no state in its own context.** Cards, pending hand-offs, confirmations and the audit log live in
  the store or in files. The digest and pane are rebuilt from those every time, so `/clear` or auto-compaction of the
  brain loses nothing.
- The `fleet` mod turns on **brain mode** when the session's root holds a `.fleet-brain` marker (JSON: `pluginDirs`, `newFolder`; `~/claude-brain`
  has one, and so does the sandbox brain):
  - **Pane**: header `Fleet · 13 · 3 need you  [New] [Group: status|project]   [Remove stopped (N)]` (the last only
    when some background session is stopped or finished; one confirmation for all, DECISIONS "Remove"); a scrolling list of sessions (name and
    status, then folder · branch · state), grouped, that **only selects**; under it one fixed **action bar** for the
    selected session: **Open · Message · Hand off · Rename**, and **Remove** (Stop & remove on a running one) apart at the right, in red (none for a
    Terminal window), with a line on getting there (`claude attach <id>`). A needs-you row leads its detail line with
    what the session said. Finished sessions are a separate **Review** group (not "Needs you"): the bar shows the
    whole result, and **Read** (in Open's place) opens the session here to read its last reply, marking it seen on
    return. A quiet **Dismiss** clears it without opening it. A **click on a session** (or Enter on it) **filters the
    brain's own conversation** on the left to that session: its messages, the brain's replies, and turns that send to
    it; the line under the header says `Filtered: <name> · N messages · N new elsewhere · [ Show all ]`, and the same
    row again or Show all shows everything (Esc too while the pane holds the keyboard; DECISIONS "Filter"). Where this terminal can't switch (a background
    brain viewed with `claude attach`), Open and Read copy `claude attach <id>` and the bar says so. **Focus**
    (`[ Focus ]` or `/fleet focus`) opens the pane in
    the whole window: the list on the right, a card-only preview of the selected session on the left (DECISIONS "Focus"). When the brain itself waits on you (question, permission, error), a line at the top says so. The bar is bound to the session id (DECISIONS "Pane rows"). A pane opened automatically only appears when the terminal is at
    least 110–144 columns wide, and Terminal.app defaults to 80. So **`/fleet` is the reliable way in** (it opens at
    any width). The brain auto-opens the pane only when the window is wide enough.
  - **Digest** on `session.attach`: needs-me queue first, then working, then idle, then an info line
    `idle 7d+: N sessions` (no action taken). It is **plain text in the chat**, so it works without the pane. What
    rides on a prompt (after 10 minutes away), the attach log and `fleet_list` count the idle sessions
    (`Idle: 12 (10 stopped)`); `/fleet` and `/fleet digest` name them. A digest rides on a prompt only when the fleet
    changed since the last one the brain saw (DECISIONS "Lighter context").
  - **Tools** (only in the brain): `fleet_list`, `fleet_start`, `fleet_send`, `fleet_handoff`, `fleet_rename`,
    `fleet_stop`, `fleet_migrate`. Each goes through the policy layer (§6).

## 5. Flows (v1)

1. **Open the brain:** `claude attach brain` → plain-text digest: "3 need you: OOM restarts (permission, 12m) · Jen
   request (question, 40m) · SSO renewal (finished)". The pane opens too if the window is wide enough; `/fleet` opens
   it at any width.
2. **Start:** "start a session in redcap-deploy-gcp about the OOM restarts", or pane **New** → the prompt reads
   `Start a session in @<newFolder>/` and the `@` typeahead picks the folder → topic (DECISIONS "New"). If the folder already has a live session and is a git repo, it asks: **share folder** or **new worktree**
   (branch `fleet/<slug>`). Confirm screen shows folder, name, worktree choice and first prompt. It launches with
   `claude --bg --name …` (+ `--worktree`) and sends the first prompt.
3. **Switch** (as built: Open runs `claude attach <id>` with the terminal handed over, else copies that command):
   pane **Open** attaches that session; ← returns to the agent view list, then `brain` again. If the
   spike shows a pane can't trigger an attach, **Open** copies `claude attach <id>` and native switching is the path.
4. **Message:** pane **Message** or "tell the gcp OOM session to …" → confirm → sent with SendMessage.
5. **Hand off:** brain asks the source session for a brief (goal · state · key files · open fix-ledger items · next
   step, no PHI) → you edit/approve → sent to an existing session or used as the first prompt of a new one; saved to
   `~/claude-brain/handoffs/`.
6. **Stop:** confirm (always) → `claude stop` + `claude rm` → card dropped. Interactive (not yet migrated) sessions
   can't be stopped by the brain; it tells you to close the window.
   **Sessions in a worktree** (proposed default, see open question 1): before stopping, the brain checks the worktree
   the session **created**, the one it runs at the root of (`claude -w`, EnterWorktree). A session in a subfolder of a
   worktree is just stopped: `claude rm` leaves that worktree, so there is nothing to guard (DECISIONS "Stop").
   - Uncommitted changes, or commits not merged or pushed anywhere: **refuse** and list what would be lost. You choose
     commit, keep the worktree, or discard (discard is a second, explicit confirmation).
   - Clean: stop the session and remove the worktree folder. The `fleet/<slug>` branch is **kept**.
7. **Guided migration** (`fleet_migrate`, once): list of the 13 interactive sessions with a proposed name each →
   per session: approve name → you close its window → `claude --bg --resume <id> --name <name>` → verified in
   `claude agents --json`. Also offers to remove the 2 July background sessions (confirm each).

## 6. Policy layer and guardrails

### 6.1 `~/claude-brain/policy.json`

```json
{
  "mode": "dispatcher",
  "actions": { "start": "confirm", "send": "confirm", "handoff": "confirm",
               "rename": "confirm", "stop": "confirm", "migrate": "confirm" },
  "alwaysConfirm": ["prod", "stop"],
  "prodPatterns": ["kubectl", "gcloud", "helm", "docker push", "terraform apply",
                   "deploy", "production", "\\bprod\\b", "som-prod"]
}
```

Orchestrator later = `"mode": "orchestrator"` + actions set to `"auto"`. `alwaysConfirm` overrides any mode.

### 6.2 Enforcement

1. Every `fleet_*` tool asks `policy.decide(action, target, payload)` → `confirm | auto | deny`.
2. In the brain, a `tool.call` guard routes the native `SendMessage` and Bash `claude --bg/stop/rm/kill/respawn`
   through the same policy (direct use is denied with "use fleet_send / fleet_stop").
3. Confirmation shows the exact action; payloads matching `prodPatterns` get a **PROD** label. Confirmation must not
   be skippable by auto mode (spike S10).
4. Every decision is appended to `log/actions.jsonl` (time, action, target, payload hash, decision, approved by).
   That's the record that justifies loosening the policy later.
5. Target sessions keep their own permission mode; the brain never answers their permission prompts.

### 6.3 Privacy

- Cards, briefs and notifications: no PHI, record values, participant names or secrets (requester names like "Jen"
  are fine). Rule enforced in the card tool's instructions and a pattern check on write.
- The brain never reads other sessions' transcripts in v1; it only sees cards and what sessions send it.
- Everything stays local (plugin store / files under `~`); nothing is sent to outside services.

### 6.4 CLAUDE.md carve-out (to add to `~/.claude/CLAUDE.md`, with your OK)

> * The fleet brain session (`~/claude-brain`) may start, message, hand off to and stop peer Claude sessions within
>   `~/claude-brain/policy.json`; each action needs my confirmation unless that policy says otherwise. This is not
>   subagent use. Peer sessions still follow the no-subagent rule.

## 7. Repo layout (`~/claude-fleet`, local git, remote `ihabzee/claude-fleet` on personal GitHub)

```
.claude-plugin/marketplace.json     marketplace "claude-fleet"
plugins/fleet/                      the mod: hooks (TS), types, tests
brain-template/                     CLAUDE.md, policy.json, settings.json for ~/claude-brain
scripts/install.sh                  marketplace add, plugin install, create ~/claude-brain, trust ~/claude-brain and
                                    sandbox/ once (the mod stays off in untrusted folders), asks before CLAUDE.md edit
sandbox/                            throwaway E2E folders (a git repo + a plain folder)
docs/SPEC.md  docs/TESTING.md  docs/DECISIONS.md
README.md                           install + daily use
```

`~/.claude/mods/MODS.md` gets one pointer line to this repo.

## 8. Spikes to run before building

Each one is a short experiment in `sandbox/` using throwaway sessions only. Your live sessions are never touched.

| # | Question | Fallback if "no" |
| --- | --- | --- |
| S1 | Is the plugin store shared and consistent across concurrently running sessions (incl. background)? | One JSON file per session in `~/.claude/fleet/cards/` via the mod's file access |
| S2 | Can a mod set the session name? Do background sessions' native auto-titles already re-title? | Name set at launch (`--name`) and at migration; re-titles shown on the card only |
| S3 | Which events signal "waiting on permission" / "asked a question" in a background session? | `claude agents --json` state polling (`blocked`) + `AskUserQuestion` tool hook |
| S4 | Does a native notification fire from a background session (no terminal)? | `osascript display notification` via the mod's process access |
| S5 | Can the brain pane trigger attaching another session? | **Open** copies `claude attach <id>`; native ← switching |
| S6 | Does a background session act on a SendMessage from the brain as a task? Does `--bg --resume --name` keep history + name? | First prompt via launch argument; brief pasted by you |
| S7 | Do hooks, tools and prompt sections behave the same in background sessions? | Limit card updates to hooks that do |
| S8 | Does `--bg` combine with `--worktree`? What does `claude rm` ("removes if it's safe") do with a session's worktree? | Create/remove the worktree with git ourselves, launch in it |
| S9 | Can `fleet` read fix-ledger's open items? | Session self-reports the count on its card |
| S10 | In auto mode, are confirmations for `fleet_*` tools guaranteed (not auto-approved)? | Brain folder runs in a non-auto permission mode; policy layer shows its own confirm |
| S11 | Does `claude --bg` in a folder not yet trusted (new worktree path, new folder) hang on the trust prompt? Does the mod stay off there? | Brain trusts the path first (or asks you to open it once interactively) before launching |

## 9. Milestones

| M | Delivers | Done when |
| --- | --- | --- |
| M0 | Spikes S1–S10, findings in `docs/DECISIONS.md` | Each has a yes/no + chosen path |
| M1 | Mod in every session: card tool, fallback, state, auto-naming, notifications | 3 sandbox sessions show correct cards/needs-me; banner fires once per event |
| M2 | Brain: folder, pane, digest, policy layer, audit log, message | Digest on attach matches sandbox reality; every action confirmed + logged |
| M3 | Start (ask + New button, worktree prompt) and stop | New sessions appear named and carded; stop always confirmed |
| M4 | Hand-off brief | Brief reviewed, sent, saved; target continues the task |
| M5 | Guided migration + removing the stale July sessions | Your 13 sessions are background sessions with history and good names |
| M6 | Install script, README, MODS.md pointer, CLAUDE.md carve-out | Fresh install from the repo works end to end |

## 10. Quality bar

- `claude plugin validate`, `tsc -p`, and `claude plugin test` green; pure logic (policy, prod patterns, sorting,
  naming, card validation) in its own modules with unit tests.
- E2E per milestone in `sandbox/` with throwaway sessions, run as you would use it: attach, wait, read the pane.
- Pane checked with 14 sessions at 24–200 columns (tests), in the rig at 44–200 columns, inline and in the fullscreen
  dock, and in light/dark themes, with real mouse clicks in fullscreen. No line wider than the pane, no name cut
  where it fits, no misaligned buttons, Stop never next to another button. (The rig renders its terminal captures
  to PNG with Playwright's Chromium; see TESTING.)
- Docs updated with every milestone; split `docs/` files when one grows large.

## 11. Risks

- **Internal formats change between versions.** Use supported surfaces only: hooks, plugin store,
  `claude agents --json`, CLI, SendMessage. `~/.claude/sessions/*.json` is read only as an optional extra.
- **Self-reported cards go stale** if a session forgets to update them. Mitigated by state from hooks, the fallback
  line, and an "updated N min ago" marker.
- **Cost:** card updates are short tool calls only when topic/state changes.

## 12. Defaults and next steps

Resolved in the Q&A: worktree guard, spike sessions, name, alias (see §3).

**Stated defaults** (say if you want them changed):
- The digest shows an `idle 7d+` info line and takes no action.
- The brain inherits Opus · xhigh.
- Paths are `~/claude-fleet` and `~/claude-brain`.
- Commits never carry a co-author line.
- GitHub repo `ihabzee/claude-fleet` is **private**. It is created and pushed only after you OK it, because this spec
  names your sessions, folders and requesters.

**On approval:** `git init`, commit the docs, create the private GitHub repo and push, then start M0 spikes.
