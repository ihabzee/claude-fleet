# UX round 2: the height budget, and what came with it (2026-12-09)

What was built from the [round 2 UX review](../ux/README.md), on branch `ux-round2`. Each change was
reproduced first in the pane rig on main `8fc0217` (Claude Code 2.1.340–341) and checked again after it, with real
screenshots in `docs/pane/after-r2-*.png`. DECISIONS.md links here as "Height budget".

## Height budget (P0)

**Problem.** Below 110 columns the fullscreen renderer seats the pane below the conversation and gives it a third of
the window: 6 body rows at 80×24, 11 at 80×40. The list always drew at least 4 rows (its first item, plus both scroll
marks even when empty), nothing above it gave way, and the bar had grown to 6+ rows. So at 80×40 the bar's button row
was cut off, and at 80×24 there was no bar at all ([before](../pane/r2-80x24.png), [before](../pane/r2-80x40.png)).

**Decision.** `planDock` (pane.ts) budgets from the bottom: the bar's title and buttons always fit, and the rest
gives way in this order until the list shows at least 3 sessions:
1. the rows that don't need you take one line (only when the whole fleet doesn't fit);
2. the hint line under the header;
3. `[ Group ]` (it stays in the focus view);
4. the bar's how-to line (a note after a press still shows, on one line);
5. Latest or Asks, down to one line;
6. the brain's own wait, from a frame to one line;
7. every row on one line;
8. the blanks between groups;
9. the list itself: a stepper in the bar, `[ < ] 3 of 15 [ > ]`, which walks every session by id;
10. Latest, then the header's buttons.

Other parts of the decision:
- **The list window** (`listWindow`) may show no item, draws a mark only when it counts something, never ends on a
  heading, and the first item drawn never has a blank above it.
- **Docked, the spare rows go above the bar**, so the bar sits on the pane's last rows. Every refresh, re-sort,
  note or wrapped filter line then moves the list, not the buttons. This restores "Pane rows": "fixed under a
  scrolling list, so a re-sort never moves it".
- **The fewest rows the bar needs:** 6 at 58–74 columns (7 with a note, 9 with a filter line and the brain's wait),
  5 at 108+, 7 at 40, 9 at 22. These are pinned in `pane.test.ts`.
- **Mounted tests** (`brain.test.tsx`) measure the drawn tree at the sizes the rig gave (80×24, 80×40, 80×50, 44×60,
  the docks) and require the bar's first action and Stop.

**Density.** With the fleet overflowing, rows that need you keep their second line (the why), and Working and Idle
take one: `name  what it is doing  12m`, with the names padded so the summaries line up. That shows all 15 rig
sessions at 140×45 (7 before) and at 200×60 (13 before). The skeptic's alternative, one density for all groups, was
weighed in docs/ux/layout.md §2. A row never grows on select: that would move the rows under the pointer.

## Order and motion

- **Working and Idle sort by start time**, then id, not by the card's last write (`compareForDigest`). Every prompt
  and state change writes the card, so the old order moved rows on each refresh.
- **The bar is pinned to the bottom** docked (above).

## Row content

- **Whole parts only** (`fitParts`, `rowHead`, `barTitle`). A line drops whole ` · ` parts from its end, and only its
  first part is ever cut. No more `· ⎇…` or `· r…` stubs.
- **The status takes its longest wording that fits** (`statusFits`): `permission: Bash · 12m`, then
  `permission · 12m`, then `12m`. The wait is never cut. `stopped` moved into the status, where clipping keeps it.
- **What it does first**, then where. The folder is dropped when it equals the name or the group heading.
- **Ages for Working and Idle** come from the card's new `activitySince`, stamped when the activity changes, not from
  `updatedAt`. A session working 30 minutes with no card write is drawn quiet: its time in the warning colour.
- **A cardless `blocked` session** shows `waiting? · no card`, with no made-up wait, and sorts after the carded asks.
- **`clip` counts cells and never splits a grapheme**: an emoji was cut into a lone surrogate, and a CJK name
  overflowed its row.

## Review clears when the session is opened (P0)

**Problem.** In a background brain viewed with `claude attach`, Read copies the attach command. Opening the session
in another tab never marked it seen, yet the bar said "It stays in Review until you open it".

**Found in the rig (spike).** A terminal's `claude attach` raises no `session.attach` in the target session. The host
doc says so too: "the terminal's attachment is the REPL's binding and raises nothing". But an attached tab draws the
transcript, and a background session with nothing attached draws nothing.

**Decision.** The session's own mod (register.ts) takes its `finished` out of Review once one of its replies is on
screen (`ui.render` for AssistantMessage, `onScreen` not null), in a background session only. A Terminal window
draws whether anyone looks or not. `session.attach` (a phone, the desktop app) does the same. The session writes
its own card, so the brain still reads no transcript. That makes the bar's sentence true. Right after a reload or a plugin update, the module holds no card in memory yet, so the first reply drawn reads it
from the store once. Without that, every session finished before an upgrade would stay in Review. This is covered by
a test in `register.test.ts` that fails without it.

**Verified for real.**
- `test-attach2`, a Haiku background session, finished a reply. Its card stayed `finished` for 30 s with nothing
  attached.
- `claude attach` from a separate tmux server cleared it within 2 s.
- The session was then stopped and removed.

## Keyboard triage

- **The bar's buttons have hotkeys:** `o` Open (and Read, in its slot), `m` Message, `h` Hand off, `r` Rename, with
  the letter underlined in the label.
- **No hotkey on Stop or Dismiss.** The host drops Shift (`S` presses `s`), and a stray letter must never reach them.
- **`[ Next ]` (`n`)** on the bar's title line walks what needs you, then Review, by id in the list's order:
  `2 of 4 · [ Next ]`. It is there under the focus view's preview too.
- **The empty bar** offers the next item to handle.
- **The stepper's buttons** take `<` and `>`.
- **The keys line.** While the pane holds the keys (ctrl+x tab), the line under the header says which letters do
  what.
- **Not done: a row click doesn't hand the pane the keys** (decision D2 in the review). Then typing a prompt right
  after a click would press hotkeys: the `h` of "hi" would fill Hand off. Hotkeys start after ctrl+x tab, or a click
  on the pane's own text.

Verified in the rig: ctrl+x tab showed the keys line, `n` moved to the next ask (`2 of 4`), and `m` filled
`Tell "Jen request" …`.

## Per action

- **Fills name the session and its id:** `Tell "OOM restarts on som-prod" (1ab7a221): `. `resolveTarget` resolves
  `name (id)` by the id, so two sessions with one name no longer cost a refused turn.
- **Message keeps a draft**: what the person had typed becomes the message. The other fills start fresh, as before.
- **After a fill** the bar says for 10 s what comes next: `In the prompt: … Return sends it to the brain, then
  confirm.`
- **After Dismiss** it says `Dismissed: it left Review.` with `[ Undo ]` for 10 s.
- **The policy template stays all-confirm.** Loosening is the person's later, logged choice (SPEC §6.1).

## The digest and words

- **`/fleet` prints one line** (`Fleet · 15 sessions · … · all in the pane`) when the pane is already shown and its
  last draw held every session. The model still gets the whole digest as context. Otherwise it prints the digest, as
  before.
- **Every needs-you line says why**, and a finish is `done` everywhere: the digest `(done, 2h)`, `Review:`, and the
  banner `is done`. The Review heading lost its `done: Read to open the result`.
- **The brain template's example digest** has its Review section. Brains made before this keep their copy of the
  template: `~/claude-brain/CLAUDE.md` needs the same edit by hand.
- **Hints fit the seat.** "On the left" became "above" when the pane is below the conversation. In the classic
  renderer, which reports no clicks, the hint names the keys. The focus view's empty bar says where the list is.

## Light theme

- **The docked pane asks for a transparent background**, so its text sits on the terminal's own background rather
  than a fixed grey. In the light theme, measured on white: permission and error 4.54:1 (3.91 before), question
  3.25:1 (2.80), Review and the primary button 3.03:1 (2.61). The focus view keeps the surface's look, because the
  conversation is behind it.
- **An ask's status word** (`permission: Bash · 12m`) is bold and full strength. That cue doesn't rest on the
  name's colour, which matters for the light theme and for red-green colour blindness.

## Not done here

These are still open, with their reasons in docs/ux/:
- Open via a new Terminal window: a spike, needing macOS Automation consent.
- The text of a reply's question on the card: decision D3, about privacy.
- An input in the bar for Message and Rename: the `$.prompt.submit` route is not probed.
- The focus view as a triage sheet.
- The lull digest listing only what changed.
- The status badge (D5) and the selection band (D6).
- A screen-reader layout.
- The filter wording when only host notices remain.
