# Session on the left: a click opens the session itself (2026-12-22)

Summary in [DECISIONS.md](../DECISIONS.md) "Session on the left". This file has the whole record: why, what it does, how it
works, what went wrong on the way, what was checked. Code: `plugins/fleet/hooks/split.ts` (what to ask tmux), `left.ts`
(running it), `app.ts` (the app that holds a session), `brain-hooks.tsx` (the pane), `scripts/brain` and
`scripts/brain.tmux.conf` (the window).

## Why

The person: "the left pane is useless and I can't use it". The brain's window had its own chat on the left and the fleet
list on the right. A click on a session filtered that chat to the turns about the session ([filter.md](filter.md)), so it
showed what the brain said about the session, and nothing at all for one the brain had never talked about. To read or
answer the session itself, the person had to copy a command into another terminal tab.

## What it does

`brain` opens the brain in a window that can hold two sides. **A click on a session opens that session itself on the left**,
live, with its history, its dialogs and its prompt. The list stays on the right. Until the first click the brain has the
window to itself, with the list docked beside its chat ([shot](../pane/left-docked.png)).

![a session's question, answered on the left](../pane/left-question.png)

| Press | What happens |
| --- | --- |
| A session in the list | It opens on the left and has the keyboard. A stopped one resumes, with no model call |
| **Next question (N)** | Opens the next session that waits on you: questions first, then finishes (**Next to review**). It goes round, and never opens the one you are on |
| **Ask the brain…** | The brain's chat takes the right side, with its own prompt ([shot](../pane/left-brain.png)). When the brain replies while the list is up, this box says so |
| **Fleet list** | The list again |
| **Back to the brain**, **Close left side**, the pane's ✕ | The left side closes and the brain has the whole window |
| A title over a side, a click in it, or F6 | Moves the keyboard. The highlighted title is the side you type into |
| The border | Drag it to resize |

- **Nothing here stops a session.** The left side is one more `claude attach`. Closing it, closing the window, `←`,
  `/exit`, Ctrl+Z or Ctrl+C twice in it all leave the session running.
- **A finished session counts as read when it leaves the left side**, unless it never opened.
- **Your words in the brain's prompt stay.** With a draft there, the list opens above the prompt instead of over the chat.
  Message, Hand off, Rename and New put their words before yours.
- **A session with a window of its own can't open there.** Its row and bar name the app that holds it (Terminal, iTerm,
  PhpStorm…) and **Show** brings that app forward. Next skips these.
- **On the phone, or without this window,** a click selects, and Open and Read copy `claude attach <id>` as before.

It replaces the filter with its `Show all`, and the Focus view with `/fleet focus`: both showed something *about* a session.

## The options

| | How | For | Against |
| --- | --- | --- | --- |
| **A. Split window (chosen)** | The brain runs in a tmux split nobody sees; a click runs `claude attach <id>` on its left | The real session. Fleet reads nothing of it, so the card-only privacy rule stands | Needs tmux, and `brain` to open the window |
| B. Draw it in the brain's chat | Fleet reads the transcript and draws it, and passes on what's typed | No tmux; works for a session in its own window | Fleet would read transcripts. A relayed reply is a peer's message, which a session doesn't take as approval; dialogs can't be answered |
| C. A second Terminal window | The session opens on the left half of the screen | No tmux | The brain gets half the screen, where the docked list shows one session and cuts its buttons |
| D. Claude Code's own list (`←`) | Built in | Nothing to build | One thing at a time. No cards, groups or policy |

## How it works

- **The window** is a tmux server of its own, named after the brain's background id (`fleet-<id>`), with
  `scripts/brain.tmux.conf`: no tmux keys, status line or menus. `~/.tmux.conf` is neither read nor changed. A second
  `brain` moves the content to the new window instead of opening it twice.
- **tmux says what is on the left, never the plugin's memory.** Each side carries a mark (`@fleet` brain or left, and
  `@session`). Only a marked side is reused or closed. The plugin finds its own window by the brain's id, so two brains
  never touch each other's.
- **Two views on the right.** The list takes the host's full seat, over the chat. The host gives that seat only after a
  press or command of the person's and only while the prompt is empty, and takes it back for any dialog, Esc or typed text.
  So whatever needs the person is never hidden behind the list.
- **A moving press swallows the next one.** For 600 ms after a press that changes what stands where, presses do nothing: the
  second half of a double click would land on another row by then, or on Remove. The keyboard then goes to the left again.
- **Under 80 columns** two sides are too narrow to read: a click selects, and says to widen the window.
- **The window opens on a picture that is right.** Nothing tells a plugin that a terminal opened (`session.attach` is for
  phones and the desktop app), so the pane keeps offering the left side while the window is closed. Only a press that finds
  no window (a plain `claude attach`) takes that back, and says how to get it. Until a window is known, one short tmux call
  a second looks for it.

## Safety

What is typed on the left counts as the person's own words, so an approval there counts. A brain that could type there could
approve things in the person's name. In the brain, a tool call that runs a command is refused when it runs tmux, types by
AppleScript, or uses `claude attach` (as `--bg`, `stop` and `rm` were already). `typesForPerson` in `brain-hooks.tsx` has the
patterns. **This guards against a slip; it is not a sandbox**: a script file that calls tmux would pass.

## What went wrong on the way

- **The first click was lost** when the keyboard was on the other side: Claude Code swallows a click that comes with a focus
  event. The window has `focus-events` off.
- **"The left" by its place was the brain's own pane** once the left one had closed by itself. Hence the marks.
- **A selection that ran past the border** moved the border, and let go over the list it stayed highlighted with nothing
  copied. The text on the left runs right up to the border, so this happens a lot. The release now goes back to the side the
  selection began in. Exactly on the border tmux gives no row: what is highlighted is what is copied.
- **`←` or `/exit` on the left** turned that side into Claude Code's own session list, under the old title. The left side
  closes instead: a tmux hook knows the list by the terminal title it sets.
- **The titles stayed behind** after that: tmux runs no hook for what another hook does, so that hook hides them itself.
- **"Fleet list" did nothing with a draft in the prompt**: the host refuses the full seat then. Hence the list above the
  prompt.
- **A session that couldn't open** closed its side before anyone could read why. It now stays, and its title says so.
- **The header told the person to start `brain` right after they had**, for up to 5 s: the timer had noticed that the window
  was closed, and only its next turn noticed that it was open again. A unit test had passed on `session.attach`, which a
  terminal never raises. Found in the first run of `split-rig.sh try`.
- **The host refuses a state write from a draw.** What the draw itself finds out (which view is up) lives in the module.

## Checked

In the split rig ([TESTING.md](../TESTING.md) "Split rig"): a simulated terminal with real mouse events, Claude Code 2.1.357,
tmux 3.7b, a made-up fleet and two throwaway Haiku sessions, at 186×46 unless said otherwise.

- A session is on screen 0.15 s after the click. Two clicks 0.08 to 0.7 s apart: the last one wins, and the title, the bar and
  the session agree.
- A question answered with one key; accents, emoji, Option+Enter, a 3-line and a 30-line paste in the prompt on the left;
  an unsent draft there survives a switch to another session and back.
- Selecting with a drag, a double and a triple click on both sides, and across the border in both directions. The copy was
  read from a stand-in for `pbcopy`.
- Every way of leaving: Back, Close left side, ✕, `←`, `/exit`, Ctrl+Z, Ctrl+C twice, the window closed by force. The
  session kept running each time.
- Remove on the session that is on the left: refused by policy, cancelled, and done (the side closes by itself).
- 186, 140, 110 ([shot](../pane/left-narrow.png)), 95, 79 and 78 columns, live and fresh; dark and light.
- Two checks to run again after a change: `sandbox/pane-rig/split-check.py` (the presses above with real clicks, each held
  against what tmux says is on the left) and `sandbox/pane-rig/window-check.mjs` (which side gets a click, a drag, a key;
  without Claude).

**Not checked yet:** the real Terminal.app (copying from the left, pasting text and an image, the light theme). The rig's
terminal is tmux itself. `sandbox/pane-rig/split-rig.sh try` opens the whole thing in the person's own window, before a
merge too, with nothing of theirs in it.

## Limits

- It needs tmux 3.3 or later (`brew install tmux`). That is by tmux's change log, where the newest options the window uses came
  with 3.3; only 3.7b was run. Without it `brain` opens the brain alone, as it always did, and the list says what is missing.
- Attached to a background session, Claude Code always draws full screen, so the layout without it is covered by a unit test
  only.
- Claude Code copies what a double click selects, in the list too: a double click on a session opens it and copies its name.
- A click in the first half second after the window opens does nothing. Claude Code isn't listening to the mouse yet, in a
  plain `claude attach` too. Keys are kept: what is typed 0.1 s after a click on a session arrives whole.
- The ✕ on the phone's list also closes the left side on the Mac: the host says which pane it closes, not on which screen.
