# Actions: Open, Read, keys, confirmations, feedback

Part of the [round 2 UX review](README.md). Host behaviour cited here is in [host-facts.md](host-facts.md). Its live
probes ran in interactive sessions, not in an attached background brain.

## 1. Read never clears Review in your setup (P0)

**Seen.** You run the brain as a background session and view it with `claude attach`. There, Read can't switch this
terminal, so it copies the command. The bar then says:

> Copied: claude attach 1e9f2dcf. Paste it in a new terminal tab to open it. It stays in Review until you open it.

`docs/pane/filter-read-copied-focus.png` is from 2026-12-08, an attached background brain. The header keeps
"1 to review" after the session has been opened in the other tab.

**Why** (checked in the code):
- `readSession` marks a session seen only when `reachSession` returns `'attached'` (`brain-hooks.tsx:249-254`). A
  background brain never gets that: it copies instead.
- `register.ts` has no `session.attach` handler, and the card keeps `finished` while the session idles
  (`card.ts:251-278`).
- So opening the session in another tab and coming back changes nothing. Only Dismiss clears it, or a prompt typed in
  that session.
- The promise in the text comes from `pane.ts:413`.

**Proposal.** The finished session's own fleet mod clears its own `finished` when a client attaches to it. That
keeps one writer per card, and the brain still reads no transcript. It also honours "Read: seen only after a real
attach", because an attach from another tab is a real attach. Then copy plus attach means seen in both setups.

- **Spike first:** does a target session receive `session.attach` when someone runs `claude attach <id>`? The brain
  already handles the event for its own attach (`brain-hooks.tsx:497`).
- **Until it ships, say what is true:**

```
╭──────────────────────────────────────────────────────────╮
│ ▶ SSO renewal · done · 2h                        Dismiss │
│ Result: New SAML cert installed and tested on staging    │
│ Copied: claude attach 1e9f2dcf. Paste it in a new tab;   │
│ back here, Dismiss it when you are done.                 │
│ [ Read ] [ Message ] [ Hand off ] [ Rename ]    [ Stop ] │
╰──────────────────────────────────────────────────────────╯
```

## 2. Open in your setup is copy, new tab, paste (P1, spike)

**Seen.** In a background brain, Open and Read copy `claude attach <id>` (`brain-hooks.tsx:224-237`, `:416-417`).
`docs/pane/ask-dock-wide.png` and `filter-open-copied-dock.png` (2026-12-08) show the hint and the Copied note.

**What it costs.** Handling one item takes: select, Open, ⌘T, ⌘V, Return, act, then find the brain's tab again.
That is about six actions and two context switches. Open and Read are the actions you use most.

**Proposal (spike).** In copy mode, Open and Read first ask Terminal to open a window that runs the command, then say
"Opened in a new Terminal window: claude attach 1ab7a221":
- Run `tell application "Terminal" to do script "claude attach <id>"` through `$.process.run`.
- Pass the values as argv, the way the banner code does (`register.ts:157-170`).
- Copy stays as the fallback.

Unknowns:
- macOS Automation consent asked from a background process may not appear, or may be attributed oddly.
- Where the new window lands.
- The `session.attach` signal from §1, so the session can also mark itself seen.

The host registers a `claude-cli://` URL scheme ("Claude Code URL Handler.app"), but no attach action was found in
it ([host facts Q8](host-facts.md#q8-banners)).

## 3. Keyboard triage: hotkeys and Next (P1)

**Seen.** The pane's only key handler is Esc (`brain-hooks.tsx:544-547`). Tab walks every row before it reaches the
bar. Estimated from the code ([accessibility](accessibility.md#keyboard-cost)):
- **28 keystrokes plus the text** to Message the 3rd session;
- **30** to Stop it;
- **28** to type the request at the prompt instead.

**What the host allows** (probed live, [host facts Q2](host-facts.md#q2-letter-keys-in-the-pane)):
- **Hotkeys.** A Button `hotkey` (one digit, lowercase letter or ASCII punctuation) presses it while the pane holds
  the keys. That works docked, below the conversation, and in the focus view.
- **`ui.key`** hears every printable key, with its Shift flag, in the docked and below-the-conversation seats, and
  can consume it. It is never raised in the focus view.
- **Shift is lost for hotkeys**: `S` presses the `s` hotkey.
- **"Two plugins on one hotkey: it presses neither."**
- **An unbound letter** that isn't consumed takes the keyboard away from the pane and is typed into the prompt.
- **A click on a Button** leaves the keys at the prompt, unless its `onPress` re-opens the pane with focus.
- **Timing.** A `ui.key` hook that takes letters must decide within 50 ms without waiting on anything. The current
  Esc hook awaits a store read first.

**Proposal.**
- **Hotkeys on the bar:** `o` Open or Read, `m` Message, `h` Hand off, `r` Rename.
- **No hotkey on Stop or Dismiss.** Stop can't have a Shift-only key, because the host drops Shift, and a bare `s` is
  too easy to hit.
- **`n` and `p`, or `[ Next ]`**, move the selection to the next or previous session that needs you, then Review.
  They go by that order and by session id, never by position on screen, because the 5 s refresh re-sorts the list.
  The bar shows `1 of 4 · [ Next ]` (mockups in [layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0)).
- **When nothing is selected**, the bar offers the next item instead of "No session picked": `Next to handle: Jen
  request (question · 40m) [ Select ]`.
- **Show the letter underlined** in each label. Button children can carry `<Text underline>`, which was probed, and
  it costs no width.
- **Check collisions** with your other mods' hotkeys before choosing letters.
- **Decision D2:** should a row press re-focus the pane, so hotkeys work right after a click? Esc right after a click
  would then clear the filter at once.

Estimated with this: Message the 3rd session that needs you in 9 keystrokes plus the text, and Stop in 11. Every key
still presses the same Button, which fills the prompt and is confirmed, so the confirmed path is unchanged.

## 4. Less friction per action, same confirmed path

P2. Keep `brain-template/policy.json` all `confirm` (SPEC §6.1), and cut steps elsewhere:
- **An input in the bar for Message and Rename** ([host facts Q3](host-facts.md#q3-a-text-input-in-the-pane)).
  - The host has an `Input` element. Printable keys reach it, and Enter submits it.
  - Its submit calls `$.prompt.submit({ text: 'Tell "OOM restarts on som-prod" (1ab7a221): …', consent })`. That
    starts a turn that counts as yours, so the model runs the tool and the policy confirmation appears as today.
  - It saves the trip to the prompt. This comes from the types; it was not probed end to end.
- **A bar press wipes a draft.** `fill()` calls `$.prompt.fill({ text })` (`brain-hooks.tsx:402-404`), which replaces
  the prompt by default. A half-typed message to the brain is lost when you press Message. Keep the draft or append.
- **Fills name the session, not its id.** Message and Stop fill `Tell "<name>": ` and `Stop "<name>"`
  (`brain-hooks.tsx:650-652`, `:679`), and a duplicate name is refused (`fleet.ts:143-154`). Add the short id; the
  confirmation already names it.
- **Nothing says a fill happened.** The prompt is at the bottom left, far from the bar. Show a 10 s note in the bar:
  `In the prompt: Tell "OOM restarts on som-prod": type, Return, then confirm.`
- **Dismiss can't be undone.** Seen entries are only ever added (`brain.ts:85-93`). Show `Dismissed · [ Undo ]` for
  10 s.
- **The confirmation itself.** Check whether the policy dialog can be answered with one deliberate key. It lists
  Cancel first and accepts only the exact "Do it".

## 5. Answering a dialog from the pane: not possible

A message to a session waiting on a dialog only queues. The target hears `session.receive` at once, but its model
reads the message only after the person answers, inside the same turn ([host facts Q1](host-facts.md#q1-answering-another-sessions-dialog),
probed live). Nothing on `$`, in the CLI or in SendMessage answers another session's dialog, and SPEC §6.2.5 says the
brain never answers permission prompts.

Don't draw a dialog's options as buttons that look like answers. Build this instead:
- Open lands on the dialog (it already does).
- The asking session's own mod notes `1 message waiting behind its dialog` on its card, from its `session.receive`.
- Message on a session with a dialog open warns that the message waits until the dialog is answered.

## 6. Esc and where the keys are (P2, decision D1)

**Seen.**
- **Esc does two jobs.** The Esc hook clears the filter, then passes the key on, which hands the keys back to the
  prompt (`brain-hooks.tsx:544-547`).
- **Nothing shows that the pane holds the keys.** `props.isFocused` is unused.
- **Dismiss comes before Read.** The Review bar draws Dismiss on its title line, before the buttons, so Tab reaches
  Dismiss (quiet, unconfirmed, no undo) first.

**Proposal.**
- While `isFocused`, the hint line reads `Keys here · Tab move · Enter pick · Esc back`.
- Route the ring so Dismiss is reached after Read.
- **D1:** should Esc only hand the keys back? You approved "Esc too" in "Filter", so I would keep it and fix the
  visibility instead.

## 7. The keyboard ring after a re-sort (P3)

Low confidence. `docs/decisions/filter.md` records that the ring goes by position: a Button added above the rows moved
it onto the next row. `keepRing` runs only after a press (`brain-hooks.tsx:292-299`), never after the 5 s refresh.
If a session moves between groups while you hold a row, Enter may pick its neighbour.

Fix: remember the ring's session from `ui.focus` (`row-<id>`), and refocus by key after a refresh that reorders
rows. Rig check: Tab to a row, flip another session to waiting, press Enter.

## 8. Disabled buttons and click spacing (P3)

- **Disabled buttons look pressable.** A stopped session draws `[ Message ]` and `[ Hand off ]` dim but with brackets,
  and a click does nothing (`brain-hooks.tsx:658-664`). Keep their width (decision "Stopped"). Either draw spaces
  instead of brackets, the way Dismiss is drawn, or make the press write `Message needs it running: Open first` in the
  note line.
- **Wrapped button rows touch.** When the bar wraps (110 and 44 columns), its button rows sit on adjacent lines, 17.5
  px apart at the rig's scale, less than WCAG 2.5.8's 24 px. A blank row between them helps, but only where the
  height budget allows: the button row comes first ([layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0)).
