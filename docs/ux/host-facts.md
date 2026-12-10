# Host facts: what Claude Code 2.1.340 allows the pane

Part of the [round 2 UX review](README.md). Established on 2026-12-09 from three sources:
- the host's plugin types (the local `plugins/fleet/.claude-plugin/types/claude-code/index.d.ts`, "Written by Claude
  Code 2.1.340"). That file is gitignored and generated per host version, so the `d.ts:` line numbers below will
  drift;
- the plugin-authoring reference;
- live probes in throwaway interactive sessions (`test-r2-a`, `-b` and `-c` in `tmux -L r2probe`, with a probe plugin
  and `fleet` disabled).

**None of the probes ran in an attached background brain**, which is the setup you use.

This file is reference material for anyone building on the pane. It could become part of a skill for fleet
development.

## Q1. Answering another session's dialog

**Not possible.** Probe:
- `test-r2-c` opened an AskUserQuestion dialog.
- `test-r2-a` sent it a message with `$.session.send`, which returned `isDelivered: true`.
- The target's `session.receive` fired at once, but for 15 s no turn started and the dialog stayed.
- After the dialog was answered by hand, the message arrived as a prompt inside the same turn.

The types say delivered "means queued at the recipient … the receiver's turn is its own" (`d.ts:18278-18280`). The
permission prompt is drawn by the engine, "whose props, keys and answers no hook changes". No CLI subcommand answers
a dialog. SPEC §6.2.5 says the brain never answers permission prompts.

**Implication.** What to build instead is in [actions §5](actions.md#5-answering-a-dialog-from-the-pane-not-possible).

## Q2. Letter keys in the pane

**Partly.**
- **Docked or below the conversation,** `ui.key` hears every printable key with its Shift flag, and can take it so
  it never reaches the prompt. It must answer within 50 ms; after that the key goes on.
- **In the focus view,** `ui.key` is never raised (`d.ts:6024-6038`).
- **Button hotkeys** work in all three seats. A hotkey is one digit, lowercase letter or ASCII punctuation; "Shift+w
  is 'w'"; "Two plugins on one hotkey: it presses neither" (`d.ts:1622-1630`).
- **Probed:**
  - `k` was taken by the hook.
  - `o` and `j` pressed their Buttons.
  - `S` pressed the `s` hotkey.
  - `?` pressed its Button.
  - An unbound `x` took the keyboard back to the prompt and was typed there.
  - A Button click left the keys at the prompt, unless its `onPress` re-opened the pane with focus.

## Q3. A text input in the pane

**Possible.**
- `Input` is in the terminal's elements (`d.ts:5656`). Printable keys reach it through the same ring as Buttons, and
  Esc returns them (`d.ts:8332-8334`).
- Probed in the pane below the conversation and in the focus view: typing reached the field, hotkey letters didn't
  fire while it held the ring, and Enter submitted. The host adds a colon after the label, so give the label none.
- `$.prompt.submit({ text, consent })` starts a turn that counts as the person's (`d.ts:4169-4180`). That keeps the
  model and the policy confirmation in the path. This part comes from the types and was not probed.

## Q4. Text styling

**Possible.**
- `Text` has colour, background, dim, bold, italic, underline, strikethrough and inverse (`d.ts:19741-19800`). `Box`
  has border styles, border colour and background (`d.ts:1431-1434`).
- A Button draws its string and `Text` children in its place, so `[ <Text underline>M</Text>essage ]` underlines one
  letter (probed). A plain Button with a hotkey draws `j: Next`.
- Use theme keys (`error`, `warning`, `suggestion`) rather than hex: Terminal.app gets 256 colours.

## Q5. Hiding host notices in the filtered view

**Not possible.**
- The `∷` lines are transcript system rows (`name: 'informational'`, `door: 'notice'`) with no render site.
- `session.append` can't drop an engine row, and a rewrite there would be permanent rather than per view.
- fleet's `InfoNotice` hook (`brain-hooks.tsx:540`) reaches only the dim status lines under the logo, which the
  filter already hides.

**Upstream ask:** a render site, or a per-view filter, for system notice rows.

## Q6. Does `/fleet` know the pane is showing?

**Yes.**
- `$.ui.panes()` lists this plugin's panes with `isShown`, `isFocused` and `isPlaced` (`d.ts:3428-3439`). The seat
  (dock, below or full) comes only from the render's `placement`.
- A command can return `{ text, context, isTextDisplayOnly }`: text for the person, context for the model
  (`d.ts:2540-2565`).
- Probed: `panes()` reported the pane shown right after it opened. `isFocused` lagged by a few milliseconds, so
  don't rely on it right after an open.

## Q7. Pane height

**Probed on 2.1.339 and 2.1.340 alike.**

| Seat | Body rows probed |
| --- | --- |
| Fullscreen, below 110 columns: below the conversation, held to a third of the window | 14 at 80×50, 11 at 109×40 |
| Docked from 110 columns | 33 at 110×40 |
| Focus view | 49 at 80×50 |
| Classic renderer (`CLAUDE_CODE_NO_FLICKER=0`) | 37 at 80×50: it honours `rows` |

- **Asking doesn't help.** In the fullscreen seat below the conversation, neither `rows` nor a keyed grow gets past
  the third; shrinking works.
- **`e.props.scroll.bodyRows`** is set in every seat and equals the rows on screen. A height change re-renders with
  the new value.
- **A pane widened past 110 columns** while it is below the conversation docks only about 40 wide until it is opened
  again.
- **The tall pane in `docs/pane/after-80.png`** came from the classic renderer.

## Q8. Banners

**No actions.**
- `NotifyOptions` has no action, button or URL (`d.ts:9973-10002`), and `$.ui.notify` has no channel in Terminal.app
  (`no-channel` in tmux).
- `osascript display notification` can't carry an action, and no notifier tool (terminal-notifier and the like) is
  installed.
- A `claude-cli://` URL scheme is registered by "Claude Code URL Handler.app". No attach action was found in it.

## Q9. More on the card

**Partly.**
- At `turn.complete` a session's own mod gets the answer, and fleet already keeps its first prose line, at least 20
  characters, privacy-checked and clipped to 160 (`card.ts:148-181`). A longer field is technically easy, and the
  store's 4 MiB is plenty.
- **The limit is privacy.** The checks find formats and secrets but not names (`privacy.ts:10-17`,
  `secrets.ts:15-32`), and `$.session.redact` covers credentials only.
- **Safe:** structured facts (duration, tool names, how the turn ended, ledger items, PR or commit ids) and one
  self-reported result line through the card tool.
- **Not without a decision record on PHI:** a reply excerpt or a model-written summary.

## Q10. Remembering UI state

**Yes.** `$.store` survives restarts, reloads and `/clear`, and fleet already keeps `seen`, renames and thread tags
there. Put per-person UI flags (hints seen, collapsed groups) under one key the brain owns, such as `ui:<brain id>`.
Every fleet session can read the store, which is fine for UI flags.
