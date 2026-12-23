# Filter: a click on a session shows only its messages (2026-12-08)

> **Removed on 2026-12-22**: a click now opens the session itself ([session-on-the-left.md](session-on-the-left.md)). The host
> facts below still hold; `thread.ts` is gone.

Summary in [DECISIONS.md](../DECISIONS.md) "Filter". This file has the whole record: cause, host facts, design,
verification. Code: `plugins/fleet/hooks/thread.ts` (pure), `brain-hooks.tsx` (hooks, pane), `pane.ts`
(`reachNote`, `barHeight`).

## Why: PR #7 got the person stuck

PR #7 made a click on a docked row open the focus view. The person's brain is a **background session they view with
`claude attach`**, so it has no terminal of its own:

- Open and Read run `claude attach <id>` with `terminal: true`. The host hands a terminal over **only in an
  interactive session on this machine** (`ProcessRunInit.terminal`), so in the attached brain the call rejects, and
  fleet falls back to copying the command and showing a toast.
- In the focus view (a full-window `ui.open`) that toast draws **behind** the view. Open looked like it did nothing
  ([before](../pane/before-focus-open-attached.png), main in an attached background brain: a docked click opened the
  focus view, and Open there showed nothing).
- Read only copied, so it never marked the session seen (correct, but invisible).
- Every click landed in that full view. PR #7's "verified" came from an interactive rig brain, the wrong setup.

The person then asked for something else: keep the docked layout, and let a click on a session **filter the brain's
own conversation** to that session. They approved a plan with mockups (rig probe, not fleet code) before any code.

## What the host allows (checked in an attached background brain)

- **No API replaces or filters the transcript wholesale.** Each transcript row goes through `ui.render`:
  UserMessage, AssistantMessage, ToolUse, TurnDuration, CommandOutput, InfoNotice, Welcome. An empty `<Box/>` hides
  the row; `next(e)` draws it.
- **Row ids.** `e.requestId` is the message uuid for user and assistant rows, and the `tool_use_id` for a ToolUse row.
- **A peer's message row** has `origin: { kind: 'peer' }` and `from: { name }`, a name only.
- **The sender's id.** `turn.start`'s text, and `prompt.submit`'s, start with the envelope
  `<cross-session-message from="uds:/tmp/cc-socks/<pid>.sock" from-name=…>`. That pid is the sender's `pid` in
  `claude agents --json` (checked: 67553 was this session's).
- **Turns.** `turn.start` carries a `turnId` and the text the turn starts with. A queued peer message delivered into
  a running turn raises `prompt.submit` with that `turnId`. In the rig, a queued message's `prompt.submit` fired
  **before** the running turn's `turn.complete`, and its row drew before the reply to the one ahead of it, so tagging
  by draw order gave session A's reply to session B (seen with the probe).
- **`$.session.messages`** lists the person's prompts, the brain's replies (with their `toolUses`) and tool results by
  uuid, and reads on `{ after: uuid }`. **Peer messages are not in it**, so old history can't be tagged after the fact.
- **It can't hide** the host's own rows: the slash-command echo (`❯ /fleet`), notices such as `∷ <plugin>: its …
  hook was skipped` and `∷ fleet: reloaded`, and the newest turn's `Brewed for 4s · done 4:40 PM` line (logged: the
  hook hid every TurnDuration row it was handed, and that one still drew). Older duration lines hide. A click types
  no command, so only notices and that one line stay.
- **No "N hidden" marker** can go inside the transcript. Counts go in the pane.
- **Keys.** `ui.key` hears Esc on the pane only while the pane holds the keyboard. A click on a row did not leave the
  keyboard there (Esc right after it did nothing); a click on the pane's header text did. The focus ring
  goes by position: a Button added above the rows moves it onto the next row (seen: a second Enter filtered the
  neighbour), so fleet puts it back with `$.ui.focus` after the redraw.
- **No other way to switch sessions** from an attached client: nothing on `$` attaches another session, and
  `terminal: true` rejects there.

## Decision

**A row's press in the docked pane** (a click, or Enter on it) selects it and filters the brain's conversation to that
session. The same row again or `[ Show all ]` shows everything, always; Esc does too while the pane holds the
  keyboard (not right after a click on a row, which leaves it at the prompt). Another row switches. The pane
stays docked; the focus view opens only from `[ Focus ]` or `/fleet focus`, and there a pick only changes the preview.

**The line under the header** (`thread.ts` `filterLine`):
- unfiltered: `Click a session to show only its messages on the left` (shorter when narrow);
- filtered: `Filtered: <name> · 3 messages · 2 new elsewhere · [ Show all ]`, `Filtered:` in the accent,
  "new elsewhere" in the warning colour. When that doesn't fit, two lines rather than drop a part: the name on the
  first, then the count, "new elsewhere" and the button (the news first when only one fits);
- `nothing from it yet` when the session has no tagged turn.

**Marks.** The filtered session's row has its own mark, `»` in the accent, wherever the selection is, docked and in
the focus view; `▶` is the selection (the bar's session). When both are the same row, `»` shows. (The first build used
`▶` for both, in the accent when filtered; the person found it read as a plain selection.)

**What belongs to session S** (`brain-hooks.tsx` turnStarted, deliveredInto, noteTargets, turnEnded):
1. a peer message from S: its envelope's socket pid matched to S, else its name if exactly one session has it;
2. every row of a turn S's message started, or that S's message was delivered into;
3. every row of a turn that calls `fleet_send`, `fleet_handoff`, `fleet_stop` or `fleet_rename` naming S (target or
   source), the person's own prompt included. A row can belong to several sessions. (SendMessage is refused in the
   brain, so it never names one.)
4. while a filter is on, what the person types and the brain's reply join the filtered session (the person approved
   this: the conversation they're having stays visible).

When a turn ends, its rows are the conversation's rows since the last turn (`session.messages({ after })`), plus their
tool calls and the turn id. While it runs, its rows aren't tagged yet: they show when the running turn is about S.

**New messages while filtered.** From S, they appear live. From others, they stay hidden and each turn counts as
"new elsewhere"; their rows in the pane still show their status. Show all brings everything back.

**Open and Read, when this terminal can't switch.** The bar says it, in place of its hint, for that session, for 3
minutes: `Copied: claude attach <id>. Paste it in a new terminal tab to open it.` Read adds `It stays in Review until
you open it.`, and marks seen only after a real attach. If the copy fails: `Couldn't copy. In a new terminal tab,
run: claude attach <id>`. **Said once:** the toast is gone (the first build showed it and the bar line, the same thing
twice); the bar is always in view where Open and Read are pressed.

**The hint says what Open really does.** A background brain (`CLAUDE_CODE_SESSION_KIND=bg`) can't hand its terminal
over, so from the start its bar's hint reads `Open: copies claude attach <id> to paste in a new terminal tab` (Read
and stopped sessions likewise), never "this terminal switches to it; ← then Esc comes back". An interactive brain keeps
the switch wording. An attach that couldn't hand over the terminal turns the copy wording on; one that worked turns the
switch wording back (`canSwitch`).

**The list window docked too.** The docked list draws its own window (as the focus view does), so its marks count
hidden **sessions**, not lines (`↓ 9 more`), and `ui.focus` keeps the keyboard ring's row and its neighbours in view.
An empty mark keeps its row as an empty Box (a Text space drew one cell of the pane's background).

**Privacy.** Kept: message and tool ids mapped to session ids, and per-session turn counts. **No text.** The render
hook decides on `e.requestId` and, for a peer's row, `from.name`; it never reads a row's text. From the envelope only
`from` and `from-name` are read. Saved in fleet's store under `thread:<brain session id>` (overwritten, the newest
1,000 rows) so a reload or a restart keeps the tags. `$.state` with `lasts: "transcript"` was the other option; it
would append the whole map to the transcript on every turn. Only the brain's own conversation; other sessions'
transcripts are never read.

## Verified

- Unit (`thread.test.ts`, `pane.test.ts`): the envelope (the opening tag only, not quoted text), sender by pid
  then a unique name, own prompts versus a peer's or a notice, tagging with several sessions and turn counts, the
  1,000 cap, a bad stored value, every `isShown` rule, the filter line at every width, the bar note, the bar height.
- Mounted (`brain.test.tsx`): press filters, again or Show all clears, bar buttons don't filter, nothing opens full;
  real `turn.start` / `prompt.submit` / `turn.complete` / `tool.call` events tag a peer's turn, a turn that sends to
  Jen, the person's turn while filtered (live and after), a message delivered into another's turn, and count
  "elsewhere"; the store holds ids, not text; Open and Read notes docked and in the focus view, gone after 3 minutes,
  Read not marking seen; the marks; the list window's counts.
- E2E, an **attached background brain** on this branch (`claude --bg`, then `claude attach`), real peers (this
  session and throwaway `test-peer-*` sessions with their real pids in the rig's fleet), real clicks:
  - [unfiltered, 200](../pane/filter-unfiltered-wide.png) and [110](../pane/filter-unfiltered-narrow.png);
  - a click on a session: [filtered, 200](../pane/filter-filtered-wide.png), only its message and the reply, the
    other peer's and the person's prompt hidden, and [110](../pane/filter-filtered-narrow.png);
  - another session's message while filtered: [hidden, "1 new elsewhere"](../pane/filter-elsewhere-wide.png);
  - Esc cleared it once the pane held the keyboard (after a click on its header text; right after a row click it
    did nothing); Enter on a row toggled the same row four times (after the ring fix);
  - what the person typed while filtered, and the reply, stayed visible during and after the turn; a new peer
    (`test-peer-g`) resolved by its pid and its thread filtered alone;
  - [Open docked](../pane/filter-open-copied-dock.png) and [Read in the focus view](../pane/filter-read-copied-focus.png)
    said what happened in the bar; Review still 3 (not seen);
  - [» and ▶](../pane/filter-marks-dock.png) after a pick in the focus view;
  - the hint read `Open: copies claude attach <id> to paste in a new terminal tab` in every bar, and Open and Read said
    `Copied: …` once, in the bar, with no toast;
  - `/reload-plugins`, and a real `claude stop` then `claude attach` resume: the session's thread was still tagged.
