# The session itself on the left (prototype, 2026-12-22)

**Status: a prototype on branch `spike/left-shows-session`, not in main.** It answers one question: can a click in the
fleet list show the session itself, live, in the left half of the brain's window? Yes. Nothing ships until the person
picks it. Code: `brain-hooks.tsx` (`splitPanes`, `showLeft`, `closeLeft`), the state `left`, and the rig
(`split-rig.sh`, `fleet-left.conf`).

## The problem

The brain's window has its own chat on the left and the fleet list on the right. The person wants a click on a session
to show that session on the left. What a click does today is filter the brain's chat to the turns about that session
([filter.md](filter.md)). A session the brain never talked about leaves the left side empty, and even a filled one
shows what the brain said about the session, not the session. To read or answer it, the person has to copy a command
into another terminal tab.

## Options

| | How | For | Against |
| --- | --- | --- | --- |
| **A. Split window (this prototype)** | The brain runs inside a tmux split nobody sees. A click runs `claude attach <id>` on the left | The real session: its history, its dialogs, its prompt. Fleet reads nothing, so the card-only privacy rule stands | Needs tmux and a new way to open the brain. A session in its own Terminal window can't be shown |
| B. Draw it in the brain's chat | Fleet reads the session's transcript and draws it, and passes on what's typed | No tmux. Also works for a session in its own window | Fleet would read transcripts. Replies arrive as a peer's messages, which sessions don't accept as approval, and dialogs can't be answered |
| C. A second Terminal window | A click opens the session in its own window on the left half of the screen (branch `fleet-open-left`) | No tmux | The brain gets half the screen, about 95 columns, where the docked list shows one session and cuts its buttons |
| D. Claude Code's own list (`←`) | Built in: `Space` peeks and answers, `Enter` opens | Nothing to build | One thing at a time, not side by side. No fleet cards, groups or policy |

**Recommended: A.** D stays useful as it is, and the split keeps it: `←` works on the left side too.

## Measured

In a simulated terminal (tmux inside tmux) with real mouse events, Claude Code 2.1.356, a made-up fleet and throwaway
Haiku sessions:

- A click shows the session in about 0.5 s. A stopped one opens in about 0.4 s with its history and no model call.
- A waiting question was answered on the left with one key. A typed reply reached the session as the person's own words
  (`origin: human`), so an approval counts. One relayed by the brain doesn't.
- `Back to the brain` gives the brain the whole window again, also when the left view has already ended by itself.
- New splits at 186, 110 and 95 columns leave the session 106, 62 and 54 columns, and the list stays whole.
- `claude plugin validate`, `tsc` and the existing 137 tests pass. The prototype has no tests of its own.

Three traps, all handled in the prototype:

- **The first click was lost** when the keyboard was on the left: Claude Code swallows a click that arrives with a
  focus event. The split's settings turn `focus-events` off.
- **`fleet:0.0` is the brain's own pane once the left one is gone**, so closing "the left" by index closed the brain's
  view. The left pane now carries a mark (`@fleet left`), and only a marked pane is closed or reused.
- **A new pane gets the PATH of the client**, so commands in it use the full path to `claude`.

## Before it ships

1. **Safety:** the brain's guard must refuse `tmux` commands from the model. Text typed on the left counts as the
   person's, so `tmux send-keys` would let the brain approve things in their name. The guard covers only `claude` today.
2. A `brain` launcher that opens the split from the brain's own folder. From a folder that isn't trusted, `←` asks
   "Trust this folder?" first, with "No, exit" preselected.
3. A way to type to the brain while a session is on the left. Typing in its prompt now squeezes the list to one row.
4. A session in its own Terminal window: the click brings that window forward.
5. The list notices when the left view ends, and the bar always shows the session that is on the left.
6. The chat filter, `Show all` and `Focus` go: the split replaces them.
7. Without tmux, a click falls back to `Open`.
8. The real Terminal.app: select and copy, paste an image, scroll, Shift+Enter, resize, and the light theme.
9. Unit tests for the split's state, and a rig run.

## Run it

Set up the made-up fleet and one `test-*` session as in [TESTING.md](../TESTING.md) "Pane rig" (`make-fleet.mjs`,
`add-real.mjs`), then:

```
cd sandbox/pane-rig
./split-rig.sh start            # the rig brain, alone in the split
./split-rig.sh click test-left  # a click on that session's row
./split-rig.sh panes            # left and brain, with their widths
./split-rig.sh shot left        # out/left.png
./split-rig.sh stop
```
