# Round 1 (superseded)

This is round 1 of the fleet pane UX review, as written on 2026-12-09 from screenshots of 2026-12-08. **Round 2
supersedes it: [README.md](README.md).** Round 2 checked every item below against the code, the design records and
fresh rig shots on main `8fc0217` (Claude Code 2.1.340), with a reviewer whose job was to refute each one.

## What happened to each item

| # | Item | Claim today | Verdict | Where it went |
| --- | --- | --- | --- | --- |
| 1 | Answer a waiting session from the pane | partly | **Dropped** | Not possible: a message to a session waiting on a dialog only queues ([host facts Q1](host-facts.md#q1-answering-another-sessions-dialog)), and SPEC §6.2.5 says the brain never answers permission prompts. What to build instead: [actions §5](actions.md#5-answering-a-dialog-from-the-pane-not-possible) |
| 2 | Three steps per action | yes | **Revised** | `rename: auto` and `send: auto` defaults were wrong: loosening is the person's later, logged choice (SPEC §6.1), and a Message runs as a prompt in the target, Bash included (S6). The inline input does *not* break the confirmed path when its submit goes through `$.prompt.submit`: [actions §4](actions.md#4-less-friction-per-action-same-confirmed-path) |
| 3 | Rows too tall | yes | **Revised** | Density chosen by the height budget, no expand-on-select: [layout §2](layout.md#2-at-laptop-size-half-the-fleet-is-off-screen-p1) |
| 4 | Line 2 field order | yes | **Kept** | Plus: drop the folder when it equals the name or the group heading: [layout §5](layout.md#5-one-field-order-on-line-2-p2) |
| 5 | Status shown by colour alone | partly | **Revised** | Wrong as stated: every row prints its status word. Kept the SPEC order and colours; the CVD and light-theme problems are real: [accessibility](accessibility.md) |
| 6 | No age on Working and Idle | yes | **Revised** | Time in the current activity, not since the card's last write; no re-sort: [content §2](content.md#2-ages-for-working-and-idle-p2) |
| 7 | `/fleet` prints the digest beside the pane | yes | **Revised** | One line only when the pane already shows every session; the model still gets the digest: [content §3](content.md#3-fleet-and-the-digest-p2) |
| 8 | Instruction text takes room | partly | **Revised** | The hint line keeps a fixed height and is the first to go in a short pane: [layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0) |
| 9 | Bar repeats the row | yes | **Revised** | Worse today (8 rows at 110). Keep full labels; trim the title and hint: [layout §2](layout.md#2-at-laptop-size-half-the-fleet-is-off-screen-p1) |
| 10 | Single-key actions | yes | **Revised** | Feasible, probed live; no Stop hotkey (Shift is lost): [actions §3](actions.md#3-keyboard-triage-hotkeys-and-next-p1) |
| 11 | Open's label | partly | **Revised** | The far toast is gone (stale). The real cost is copy, new tab, paste: [actions §2](actions.md#2-open-in-your-setup-is-copy-new-tab-paste-p1-spike) |
| 12 | Focus view half empty | partly | **Revised** | "Last reply" conflicts with the no-transcript rule; fill it with card data: [content §5](content.md#5-the-focus-view-as-a-triage-sheet-p2) |
| 13 | Filtered vs selected marks | yes | **Dropped** | You already reviewed `»` vs `▶` (filter.md) |
| 14 | Group toggle hides options | yes | **Dropped** | A wider toggle costs a header row in short panes |
| 15 | Empty and calm states | partly | **Revised** | Needs you already disappears when empty: [content §6](content.md#6-empty-and-calm-states-p3) |
| 16 | Hidden question text | yes | **Dropped** | The bar's hint already says how to answer |
| 17 | Disabled buttons look pressable | yes | **Revised** | Keep the width (Stopped decision): [actions §8](actions.md#8-disabled-buttons-and-click-spacing-p3) |
| 18 | Filter shows host notices | yes | **Kept** | With a precise upstream ask: [host facts Q5](host-facts.md#q5-hiding-host-notices-in-the-filtered-view) |
| 19 | Banners | yes | **Revised** | Text only (no actions possible), after `n` exists: [content §9](content.md#9-banners-p3) |
| 20 | Light theme needs a pass | stale | **Merged** | Into the contrast findings: [accessibility](accessibility.md#contrast) |

Also wrong in round 1: **"Responsive layout" under What already works.** Below 110 columns the pane can't act:
[layout §1](layout.md#1-below-110-columns-the-bar-is-cut-off-p0).

---

The original text follows unchanged.

## Fleet pane UX review (2026-12-09)

A senior UI/UX pass over the brain's fleet pane, focus view and `/fleet` digest, as of `8fc0217` (PR #10).
Ranked by impact on the core job: **"18 sessions are running. Which one needs me, what does it want, and how do I
deal with it fast?"** Build cost was not weighed.

**Screens reviewed** (all in `docs/pane/`): `ask-dock-wide`, `ask-dock-narrow`, `ask-focus-wide`,
`filter-filtered-wide`, `read-failed`, `stopped-after`, `after-44`, `after-110-light`, `focus-stacked`.
**Code checked**: `pane.ts`, `brain-hooks.tsx` (render, keys, focus, scroll), `thread.ts` (`isShown`),
`card.ts` (`compareForDigest`, `PRIORITY`), `brain-template/policy.json`.
The shots at 44 and 80 columns and in light theme are older than PRs #8–#10, so the narrow-width findings below
should be checked again on fresh shots.

### What already works

- **Triage order is right.** Needs you, then Review, then Working, then Idle. Within Needs you, the order is by
  priority, then longest wait (`compareForDigest`).
- **One action bar bound to the selection.** It is safer and calmer than per-row buttons, and Stop stands apart in
  red.
- **Explaining disabled states.** For example, a stopped session's bar says "Open resumes it; Message and Hand off
  need it running", which is excellent.
- **Responsive layout.** The header buttons wrap and the bar re-flows. `MAX_WIDTH` 120 keeps the status near the
  name.
- **Privacy is visible.** Sensitive text shows as "(hidden: looks sensitive)" instead of vanishing silently.

---

### P1: changes that cut the most time per triage

#### 1. Answer a waiting session from the pane (needs a feasibility check)

**Seen:** `ask-dock-wide`. The bar shows `Asks: Apply rule 1500 to prod (preview) and dev? [Apply both / Cancel]`,
but the options are text only. To answer, you press Open, which attaches or copies `claude attach`. You answer
there, then press ← and Esc to come back.

**Why it hurts:** questions and permissions make up most of "needs you". Each one costs a context switch plus a
trip back to the brain.

**Proposal:** draw the options as buttons in the bar.

```
┌ ▶ test-ask-a · question · 2m ─────────────────────────┐
│ Apply rule 1500 to prod (preview) and dev?            │
│ [ Apply both ]  [ Cancel ]        [ Open to answer ]  │
└───────────────────────────────────────────────────────┘
```

For a permission, show the command being asked about, and offer `[ Allow once ]  [ Deny ]  [ Open ]`.
- Each press goes through the brain's confirmed path.
- `prod` targets always confirm, as they do today.

**Feasibility:** I could not confirm that a session's pending AskUserQuestion or permission dialog can be answered
remotely, through SendMessage or attach. Spike this first. If it can't be done, the fallback is that Open lands
straight on the dialog and returns to the brain on its own once the dialog is answered.

#### 2. Every action is three steps, even safe ones

**Seen:** in `policy.json`, every action is `confirm`. A bar button fills the prompt (for example
`Tell "x": `), you press Enter, and a dialog asks you to pick the exact **Do it** (Cancel comes first).

**Why it hurts:** Rename and Message are low risk. Three interactions for them teaches people to click through
confirmations without reading. That erodes the confirmation that matters, on Stop and prod.

**Proposal:** keep the README rule that every action takes the same confirmed path through the brain, and the
rules from DECISIONS S10 (confirmations come from the person, and relayed approval is refused). Scale the friction
to the risk inside that path:
- Default `rename: auto`, and `send: auto`, in `brain-template/policy.json`. `alwaysConfirm` and `prodPatterns`
  still force the dialog for a message that mentions prod.
- Rename submits its filled prompt (`Rename "x" to …`) once the person has typed the new name. They don't have to
  press Enter again on a line they just wrote.
- Stop, Hand off and anything prod keep the full dialog.

*Trade-off I'm not recommending:* an inline Message input in the bar, where Enter is the confirmation. It is faster,
but it adds a second path that skips the brain and `tool.check`, so it breaks the same-path rule.

#### 3. Rows are too tall to scan the fleet

**Seen:**
- `ask-dock-wide`, at 200 columns: `↓ 8 more`, with only 10 of 18 sessions visible.
- `after-44`: `↓ 16 more`.
- Every row takes three lines (name and status, detail, blank), whatever its group.

**Why it hurts:** the pane's job is an at-a-glance overview. Idle sessions take the same room as one asking for
prod access.

**Proposal:** set row density by group.

```
Needs you · 3                                   (2 lines, gap)
 ⚠ OOM restarts on som-prod        permission: Bash · 14m
   Raising the memory limit on the web pods · deploy-gcp
Working · 4                                     (1 line, no gap)
 ● REDCap upgrade 15.2   Running the migration tests    12m
 ● claude-fleet          Making the pane rows roomier    3m
Idle · 7  [ show ]                              (collapsed)
```

The selected row expands to show its project and branch. The bar already shows them.

#### 4. Line 2 orders its fields differently by group, so truncation hides different things

**Seen:** `ask-dock-wide`.
- Needs-you rows read `summary · project · ⎇branch`.
- Working rows read `project · ⎇branch · summary`.

At 110 and 44 columns (`ask-dock-narrow`, `after-44`), Working rows lose the summary (`Runni…`, `Psalm t…`) and
keep the project name.

**Why it hurts:** the summary ("what it's doing") is the most useful text. The project is often the same as the
name.

**Proposal:** put the summary first everywhere, then a dim `project · ⎇branch`. Truncate from the end so the meta
goes first. Drop the project when it equals the session name (for example `claude-fleet · claude-fleet`).

#### 5. Status is shown by colour alone, and colour and sort order disagree

**Seen:**
- Name colours: red for permission and error, yellow for question, blue for finished.
- Red is also Stop's colour.
- `PRIORITY` sorts error (2) *below* question (1), so a red row sits under yellow ones (`ask-dock-wide`: Survey
  invite bounce comes after three questions).
- In light theme, yellow turns ochre and is close to the red (`after-110-light`).

**Why it hurts:** colour-blind users and light-theme users lose the signal. Red reads as "most urgent", but the
order says otherwise.

**Proposal:** add a status glyph before every name. Keep the colour as a second cue.

| State | Glyph | Colour |
| --- | --- | --- |
| permission | `⚠` | red |
| error | `✕` | red |
| question | `?` | yellow |
| done | `✓` | blue |
| working | `●` | default |
| idle | `○` | dim |
| stopped | `■` | dim italic |

Glyph widths need checking in the rig at 44 columns. `⚠` can draw two cells wide in some terminals, which would
shift the right-aligned status column. The host also uses `⚠` for its own warnings. If either is a problem, pick
glyphs that are reliably one cell wide, such as `!` for permission.

Then do one of two things: give errors a non-red colour (orange or `warning`), or rank error with permission.
Either way, colour and order should say the same thing.

#### 6. No age on Working and Idle rows, so a stuck session looks healthy

**Seen:** Working rows show `working` with no time (`ask-dock-wide`). Needs-you rows have `· 14m`.

**Why it hurts:** the riskiest silent failure is a session that says "working" for 3 h on a hung command.

**Proposal:** show the time since the card last updated on every row (`working · 12m`). Past a threshold (for
example 30 min with no update while busy), show it dimmed-warning as `quiet 40m`. Optionally sort quiet sessions to
the top of Working.

---

### P2: clarity and noise

#### 7. `/fleet` prints the whole digest next to a pane that shows the same

**Seen:** in `ask-dock-wide`, the transcript holds two full digests (Needs you, Review, Working, Idle), and the pane
beside them has the same rows. At 110 columns the digest fills the conversation.

**Proposal:** with the pane open, `/fleet` prints one line, `Fleet · 18 · 6 need you · 1 to review`.
`/fleet digest` stays the way to get the full text, for an attached terminal or a log.

#### 8. Instruction text takes permanent room

**Seen:**
- `Click a session to show only its messages on the left` under the header.
- `Review · 1 · done: Read to open the result`, cut to `…open the…` at 110 columns.
- `Open: copies claude attach b01019ac to answer it in a new terminal tab` in the bar.

Experts pay for these on every glance.

**Proposal:**
- Show each hint until it has been used once, then hide it (a flag in pane state).
- Put a `?` in the header that brings all hints back.
- The Review header becomes just `Review · 1`. Read is already the bar's primary button.

#### 9. The action bar repeats the row and wraps too tall when narrow

**Seen:** `ask-dock-narrow`, at 110 columns. The bar is 7 lines:
- the name, status, age and project (all already on the selected row),
- the question over 3 lines,
- the hint,
- buttons on 2 lines,
- Stop on its own line.

**Proposal:**
- Bar title is the name only.
- The question wraps to at most 2 lines, with `…` and the full text in focus view.
- The hint is hidden after first use (#8).
- At narrow widths, labels shorten (`Msg`, `Hand off`, `Ren`).
- That gives 4 lines at most.

#### 10. Single-letter actions and a "next that needs me" key (needs a feasibility check)

**Seen:** you can move between rows with Tab, the arrows (through the host's focus ring, which `ui.focus` keeps in
the list window) and the page keys. Acting still means Enter on the row, then Tab across to a bar button. `ui.key`
handles only Esc (`brain-hooks.tsx:544`).

**Proposal:** while the pane holds the keyboard:
- `o` Open/Read, `m` Message, `h` Hand off, `r` Rename. `S` (shift) for Stop, so it can't be hit by accident.
- `n` jumps to the next session that needs you.
- `g` toggles Group.
- `?` shows the keys.

Show the key in each button: `[ o Open ]`, or underline the letter if the renderer supports it.

**Feasibility:** I haven't checked whether `ui.key` on the Pane receives printable keys, or whether the prompt takes
them. Spike this first, as with #1.

#### 11. Open's label doesn't say what it will do

**Seen:**
- In an attached brain, `[ Open ]` copies a command instead of opening (`ask-dock-wide`). Only the hint line says
  so.
- In `read-failed`, the result ("Couldn't open it here… Copied") appears as a toast at the top of the
  conversation, far from the bar that was clicked.

**Proposal:**
- When `canSwitch` is false, label the button `[ Copy attach ]`.
- Show the result where the click happened: the bar's note line, which the code already has (`noteFor`).
- Drop the far-away toast, or keep it only as a second cue.

#### 12. The focus view leaves its best space empty

**Seen:** `ask-focus-wide`. The left side is about 60% blank below the card. The `Title` field shows the first
prompt ("This is a pane rig test from the person…") right below a different session name, which is confusing.

**Proposal:**
- Fill the space with the session's last reply (or the question with its options), its fix-ledger items and its
  recent turns with the brain.
- Rename `Title` to `First prompt`, or drop it.
- Move `Id` and `Kind` into a dim footer.

#### 13. The filtered row and the selected row use similar marks

**Seen:** `filter-filtered-wide`: `»` marks the filtered row and `▶` the selected one. They look alike, and both
can sit on different rows.

**Proposal:** show the filter with a background tint or a left bar (`▌`) on the filtered row, and keep `▶` for
selection only. Repeat the name in the header's `Filtered:` line, as it does today.

---

### P3: polish

14. **`[ Group: status ]` hides its options.** Make it a two-state toggle, `Group: [status] project`, so the
    alternative is visible.
15. **Empty and calm states.** When nothing needs you, the header could say `All clear · 12 working`, and Needs you
    disappears. Check how the pane looks with 0 sessions, with only stopped sessions, and with no cards yet.
16. **Hidden question text.** `(hidden: looks sensitive)` could add `· Open to read` so the next step is obvious.
17. **Disabled buttons.** Dim `[ Message ]` still has brackets and reads as pressable (`stopped-after`). Drop the
    brackets on disabled buttons, the way Dismiss is drawn, or strike them through.
18. **The filter shows host notices.** Notices such as `session-status: its … hook was skipped` stay visible in a
    filtered view (`filter-filtered-wide`). `docs/decisions/filter.md:40` records this as a host limit. It is worth
    an upstream request for a way to hide `InfoNotice` rows.
19. **Banners.** A macOS banner can't jump to a session. Its body could say what to do next
    (`fleet · OOM restarts — needs permission (Bash) · brain → n`).
20. **The light theme needs a fresh pass.** The only light shot predates the neutral bar border and the blue Review
    colour.

---

### Suggested order

1. **#3, #4, #5, #6**: row density, field order, glyphs and ages. These change pure layout in `pane.ts` and
   `fleet.ts` and are easy to test with the rig at 44, 80, 110 and 200 columns, dark and light.
2. **#7, #8, #9, #11**: less noise and honest labels.
3. **#10**: keyboard triage.
4. **#2**: policy defaults and inline Message. This needs a short decision record, because it touches the
   confirmation model.
5. **#1**: spike remote answering first, then build it. It is the biggest single win if the platform allows it.
6. **#12, #13** and the P3 items.

Each change should land with before and after rig shots at 44, 80, 110 and 200 columns, in dark and light themes.
