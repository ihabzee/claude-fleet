# Fleet pane UX review, round 2 (2026-12-09)

The job the pane serves: **15–20 sessions are running. Which one needs me, what does it want, and how do I deal with
it fast?** The list below is ranked by how much each change helps with that. Build cost was not weighed.

**How this round was done**
- **Fresh screenshots** from the pane rig on main `8fc0217` with Claude Code 2.1.340. The fake fleet has 15 sessions:
  3 need you, 1 to review, 4 working, 7 idle (1 of them stopped). Shots were taken at 80×24, 80×40, 80×50, 44×60,
  110, 140 and 200 columns, in dark and light themes, docked and in the focus view.
- **Four independent reviewers**:
  - a UX designer who did not see round 1;
  - a skeptic whose job was to refute every round-1 item;
  - an accessibility and terminal-rendering reviewer, who measured contrast from the captured colours;
  - a feasibility engineer, who read the host's plugin types and ran live probes in throwaway `test-r2-*` sessions.
- **Merged and checked.** The P0s were checked again against the code and fresh captures. Items that rest on a
  layout simulation or a live probe say so where they appear.

**Files**
- [layout.md](layout.md): height, density, stability, clipping.
- [actions.md](actions.md): Open, Read, keys, confirmations, feedback.
- [content.md](content.md): what rows, the bar, the digest and the focus view say.
- [accessibility.md](accessibility.md): contrast, colour vision, glyphs, keyboard cost, targets.
- [host-facts.md](host-facts.md): what the host allows, with evidence.
- [round-1.md](round-1.md): round 1, with what happened to each of its items.

## Status: built on branch `ux-round2` (2026-12-09)

What was built, and why, is in [decisions/ux-round2.md](../decisions/ux-round2.md). Before and after shots are in
`docs/pane/r2-*.png` and `docs/pane/after-r2-*.png`.

| # | Item | Status |
| --- | --- | --- |
| 1 | Below 110 columns the pane can't act | **Done.** Height budget and stepper; the bar is whole from 6 rows. Rig at 80×24, 80×40, 110, 140, 200 |
| 2 | Read never clears Review in your setup | **Done.** Cleared once the reply is on screen in an attached tab; verified with a real background session |
| 3 | Half the fleet off screen at laptop size | **Done.** Calm rows on one line when it overflows; 15 of 15 at 140×45 |
| 4 | Keep the buttons still | **Done.** Bar on the dock's last rows; Working and Idle by start time |
| 5 | Keyboard triage | **Done.** `o m h r`, `n` Next, keys line. D2 not done: typing after a click would press hotkeys |
| 6 | Open via a new Terminal window | Open: spike (macOS Automation consent) |
| 7 | What a reply's question asks | Open: your decision D3 |
| 8 | Clip by parts | **Done.** Whole parts, status wordings, grapheme- and width-aware `clip` |
| 9 | What it does, for how long | **Done.** Summary first, folder only when it says something, activity ages, quiet sessions |
| 10 | `/fleet` and the digest | **Done.** One line when the pane shows all; why on every line; `done`; template example. Not done: a lull digest of changes only |
| 11 | Friction per action | **Done.** Ids in fills, Message keeps a draft, a note after a fill, Undo for Dismiss. Not done: an input in the bar |
| 12 | Light-theme contrast | **Partly.** Transparent dock (4.54 / 3.25 / 3.03:1 on white) and bold status words; names still in theme colours |
| 13 | Focus view as a triage sheet | Open (`[ Next ]` is there now) |
| 14 | One word per concept; hints by seat | **Done** for `done`, the hint lines and the empty bar; the Focus → Preview rename not done |
| P3 | Polish items | Cardless waits done; the rest open |

## Corrections

- **Round 1 was wrong in places:**
  - It proposed `rename: auto` and `send: auto` as template defaults. Loosening the policy is your later, logged
    choice (SPEC §6.1). A Message also runs as a prompt in the target session, Bash included (S6).
  - It said an inline Message input would break the confirmed path. That is wrong when the input's submit goes through
    `$.prompt.submit` with consent: the model still runs the tool, and the policy still asks. This comes from the
    types and was not probed.
  - It proposed answering a dialog from the pane. That can't be done ([host facts Q1](host-facts.md#q1-answering-another-sessions-dialog)).
  - It said status is shown by colour alone. Every row prints its status word.
  - It listed "Responsive layout" as working. It doesn't below 110 columns.
- **Two early guesses in this round were wrong:**
  - "The host now caps the pane lower." Below 110 columns the fullscreen renderer has always held the pane to a third
    of the window. That is the same on 2.1.339 and 2.1.340. Yesterday's tall 80-column shot came from the classic
    renderer. Your settings now say `"tui": "fullscreen"`, and the rig inherits that, so today's "classic" rig shots
    were fullscreen too. They are renamed `r2-inline-*` here.
  - "The list's `Math.max(3, …)` floor causes the cut-off bar." It doesn't. The real cause is in
    [layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0).
- **One fresh-eyes finding was dropped.** The ragged row backgrounds in the rig's PNGs are a capture artifact. With
  `capture-pane -N`, every pane row has an even background ([r2-dock-140](../pane/r2-dock-140.png)).

## Ranked list

### P0: broken

1. **Below 110 columns, the pane can't act on a session.** In the fullscreen renderer the pane drops below the
   conversation and gets a third of the window's rows.
   - At 80×24 (Terminal.app's default) that is 6 rows: one session and **no action bar at all**
     ([shot](../pane/r2-80x24.png)).
   - At 80×40 the bar's buttons and bottom border are cut off ([shot](../pane/r2-80x40.png)).
   - The list never draws fewer than 4 rows and nothing above it gives way. The bar has grown from 4 rows to 6, and 9
     at 44 columns.
   - Fix: budget from the bottom so the button row never goes. Use compact tiers down to a one-line stepper, and add
     height tests. The plan is in [layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0).
2. **In your setup, Read never clears Review, and the bar says it will.** You use a background brain viewed with
   `claude attach`, so Read copies `claude attach <id>`.
   - The bar then says "It stays in Review until you open it" (`pane.ts:413`). But opening it in another tab never
     marks it seen: only a real attach from this terminal does (`brain-hooks.tsx:251`), and `register.ts` has no
     attach handler. Today only Dismiss clears it.
   - Fix: the finished session clears its own finish when a client attaches to it. That depends on the target session
     receiving `session.attach`, which is **not verified yet**. Until then, make the text true. Details:
     [actions §1](actions.md#1-read-never-clears-review-in-your-setup-p0).

### P1: high impact

3. **At laptop size, half the fleet is off screen.** At 140×45 the dock shows 7 of 15 sessions. Each session takes 3
   rows, and the bar spends 2–3 of its 7 rows repeating the selected row. When the fleet overflows, sessions that
   need you or wait for review keep 2 lines, and Working and Idle take one. That fits all 15 sessions, and the mockup
   is measured. Rows never expand on select. [layout §2](layout.md#2-at-laptop-size-half-the-fleet-is-off-screen-p1)
4. **Keep the buttons still.**
   - The button row moves 1–2 rows when a "Copied" note appears, a Review item arrives, the filter line wraps or the
     selected row's text rewraps. This comes from a layout simulation that reproduces the captures; it was not
     captured itself.
   - Working and Idle rows also re-order on every card write.
   - Fix: pin the bar to the bottom, sort Working and Idle by a stable key, and give the lines above the list a fixed
     height. [layout §3](layout.md#3-keep-the-buttons-still-p1)
5. **Keyboard triage: hotkeys and Next.**
   - Today about 28 keystrokes reach Message on the 3rd session, and 30 reach Stop.
   - Probed live: Button hotkeys work docked and in the focus view.
   - Fix: `o` Open/Read, `m` Message, `h` Hand off, `r` Rename and `n` Next, which walks what needs you, then Review.
     That makes it 9 keystrokes plus the message text. Stop gets no hotkey, because the host drops Shift: `S` presses
     `s`. [actions §3](actions.md#3-keyboard-triage-hotkeys-and-next-p1)
6. **In your setup, every Open is copy, new tab, paste.**
   - Open and Read are the most frequent actions. Each costs about 6 actions and two context switches.
   - Fix: try opening a Terminal window that runs `claude attach <id>` through AppleScript, and keep copy as the
     fallback. **Spike first**: it needs macOS Automation consent from a background process.
     [actions §2](actions.md#2-open-in-your-setup-is-copy-new-tab-paste-p1-spike)
7. **Say what each question asks.** When a reply ends in a question, the card keeps only that it asked, so the row
   shows the reply's first line. Dialog questions already show `Asks: …`. Fix: put the question on the card as
   `Asks: …`. **Needs your privacy decision (D3)**: the checks can't detect names, so I recommend the session writes
   the question itself through the card tool rather than copying it from the reply.
   [content §1](content.md#1-say-what-each-question-asks-p1-needs-your-decision)

### P2: medium

8. **Clip by parts, and never cut the wait time.**
   - At 44 columns the wait reads `permission: Bash · 1…`.
   - Rows end in stubs like `· ⎇…`.
   - A window can end on a heading with no row under it.
   - Emoji split into broken characters.
   [layout §4](layout.md#4-clip-by-parts-never-cut-the-wait-p2)
9. **Rows say what each session does and for how long.**
   - Put the summary first on every row.
   - Drop the folder when it repeats the name.
   - Give Working and Idle the time in their current activity, plus the running tool's name.
   [layout §5](layout.md#5-one-field-order-on-line-2-p2), [content §2](content.md#2-ages-for-working-and-idle-p2)
10. **`/fleet` and the digest.**
    - When the pane already shows every session, `/fleet` answers with one line, and the model still gets the full
      digest as context (feasible: [host facts Q6](host-facts.md#q6-does-fleet-know-the-pane-is-showing)).
    - Every needs-you line says why.
    - Use one word, "done", everywhere.
    - The brain template's example digest still lists a finished session under Needs you.
    [content §3](content.md#3-fleet-and-the-digest-p2)
11. **Less friction per action, on the same confirmed path.**
    - An input in the bar for Message and Rename.
    - A bar press replaces whatever you had typed in the prompt (`$.prompt.fill` default); keep the draft instead.
    - Fills name the session but not its id.
    - Add a note after each fill, and an Undo for Dismiss.
    [actions §4](actions.md#4-less-friction-per-action-same-confirmed-path)
12. **Light-theme contrast fails** (P1 if you use the light theme):
    - question names 2.80:1;
    - Review names, the primary button and the bar frame 2.61:1;
    - permission and error 3.91:1.
    These were measured through tmux at 256 colours. The host appears to give Terminal.app 256 colours too, which is
    unverified; in full colour the question name passes as bold. [accessibility](accessibility.md#contrast)
13. **The focus view shows one card in a whole window.** Fill it with card data only: every ask with its whole text,
    and the selected one's bar. When stacked, put the list first and pin the bar at the bottom.
    [content §5](content.md#5-the-focus-view-as-a-triage-sheet-p2)
14. **One word per concept, and hints that fit where the pane sits.**
    - A finished session is called finished, done, Review, to review and Result.
    - "On the left" is wrong when the pane is below the conversation.
    - In the classic renderer the hint says "Click", but that renderer reports no clicks.
    [content §4](content.md#4-one-word-per-concept-hints-that-fit-the-seat-p2)

### P3: polish

All in the area files:
- empty and calm states ([content §6](content.md#6-empty-and-calm-states-p3));
- rows without a card ([content §7](content.md#7-rows-without-a-card-p3));
- filter wording when only host notices remain ([content §8](content.md#8-the-filtered-view-p3));
- banner text ([content §9](content.md#9-banners-p3));
- disabled buttons and spacing between wrapped button rows ([actions §8](actions.md#8-disabled-buttons-and-click-spacing-p3));
- the keyboard ring after a re-sort ([actions §7](actions.md#7-the-keyboard-ring-after-a-re-sort-p3));
- glyph and width robustness ([accessibility](accessibility.md#glyphs-and-cell-width));
- a screen-reader layout ([accessibility](accessibility.md#screen-readers)).

## Your decisions

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Esc in the docked pane: today it clears the filter and hands the keys back. Should it only hand the keys back? | Keep today's (you approved it in "Filter"). Instead, show where the keys are ([actions §6](actions.md#6-esc-and-where-the-keys-are-p2-decision-d1)) |
| D2 | Should a row press re-focus the pane, so hotkeys work right after a click? Esc right after a click would then clear the filter | **No** (changed when building it): typing a prompt right after a click would then press hotkeys, the `h` of "hi" filling Hand off. Keys start after ctrl+x tab |
| D3 | Should a reply's last question go on the card (privacy)? | Yes, but written by the session itself through the card tool and then checked, not copied from the reply ([content §1](content.md#1-say-what-each-question-asks-p1-needs-your-decision)) |
| D4 | Density on overflow: calm groups on one line, or one density for all groups set by the budget? | Calm groups on one line: what needs you keeps its "why" line |
| D5 | A one-cell status badge (`!` `?` `✓`) before each name, besides the status word? | The bold, undimmed status word on needs-you rows is built (no width). The badge: still to try in the rig at 44 and 80 columns |
| D6 | A brighter band on the selected row? | Optional; check the light theme first |
| D7 | Should the focus view show the brain's own turns about the selected session? That is new reading of row text | Only after D3; card data first |

## Still open

These spikes are needed before building:
1. Does a target session get `session.attach` when someone attaches to it? (P0 #2)
2. AppleScript opening a Terminal window from a background brain, and macOS Automation consent. (#6)
3. Does `$.prompt.submit` with consent from an input submit reach the policy confirmation? (#11; types only)
4. Hotkeys in an attached background brain. (#5; the probes used interactive sessions)
5. Hotkey collisions with your other mods. "Two plugins on one hotkey: it presses neither."
6. Where the keyboard ring lands after a re-sort. (Low confidence.)

Not possible, so closed:
- answering another session's dialog or permission prompt from the brain;
- banners with actions (no notifier is installed);
- hiding the `∷` host notices in the filtered view. There is a precise upstream ask in
  [host facts Q5](host-facts.md#q5-hiding-host-notices-in-the-filtered-view).

## Testing gaps found

The rig and tests missed the P0. Fix these alongside it (also noted in [TESTING.md](../TESTING.md#pane-rig-the-pane-as-the-person-sees-it-screenshots-clicks)):
- **No height tests.** The mounted tests use the dock or full window at 24+ rows, and check widths only.
- **`rig.sh start` without `fullscreen` isn't classic** when your settings say `"tui": "fullscreen"`. Force the
  renderer explicitly; the probe used `CLAUDE_CODE_NO_FLICKER=0`.
- **`rig.sh shot` drops background-coloured blank cells.** Add `-N` to `capture-pane`. `shot.mjs` also leaves gaps
  between line backgrounds, and pins every glyph to one cell, so it can't show width bugs.
- **No 80×24 shot,** and no rig mode for your attached background brain (copy-mode Open and Read, the Copied note,
  Review not clearing).

## Suggested order

1. **Height budget:** P0 #1, #4 and the height tests, in one PR.
2. **The session.attach spike**, then P0 #2. Make the bar's text true now.
3. **Rows:** #3, #8 and #9.
4. **Keys:** #5, with the collision check.
5. **Words:** #10 and #14.
6. **The rest:** the #6 spike, #7 after D3, #11, #12, #13, then P3.

Each change ships with rig shots before and after at 80×24, 80×40, 110, 140 and 200 columns, in dark and light
themes, with captures taken with `-N`.
