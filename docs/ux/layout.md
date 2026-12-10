# Layout: height, density, stability, clipping

Part of the [round 2 UX review](README.md). Shots are in `docs/pane/r2-*.png`. The mockups below were built by a
script and checked cell by cell: 80 cells for the pane below the conversation at 80 columns, and 60 for the dock at
140.

## 1. Below 110 columns the bar is cut off (P0)

**Seen**, in the fullscreen renderer you use:

| Terminal | What the pane gets | What shows | Shot |
| --- | --- | --- | --- |
| 80×24 (Terminal.app default) | 6 body rows | header, hint, 1 session; **no action bar** | [r2-80x24](../pane/r2-80x24.png) |
| 80×40 | 11 body rows | 1 session; the bar's **button row and bottom border are cut off** | [r2-80x40](../pane/r2-80x40.png) |
| 80×50 | 14 body rows (probe) | 1 of 15 sessions, the bar fits | [r2-inline-80x50](../pane/r2-inline-80x50.png) |
| 44×60 | about 19 body rows | 1 of 15 sessions, a 9-row bar | [r2-inline-44x60](../pane/r2-inline-44x60.png) |
| 80×50, yesterday's plugin (`5bd26c4`) | 14 body rows | 2 sessions; its 4-row bar fits | [r2-old-5bd26c4-inline-80](../pane/r2-old-5bd26c4-inline-80.png) |

**What the host does.** Below 110 columns the fullscreen renderer puts the pane below the conversation and holds it
to a third of the window. This was the same on 2.1.339 and 2.1.340, and asking for more rows (`rows`, up to 48 today)
doesn't get past it. `e.props.scroll.bodyRows` is set in every seat and matches the rows on screen. From 110 columns
the pane docks beside the conversation ([host facts Q7](host-facts.md#q7-pane-height)).

**Why fleet overflows.** These counts are checked line by line against the 80×40 capture:
- **The arithmetic.** In 11 body rows the pane draws a 2-row header (the buttons wrap), 1 hint row, 4 list rows and a
  6-row bar. That is 13 rows, so the bar's last 2 fall outside.
- **The list can't draw fewer than 4 rows.** `windowCount` always takes its first item (`pane.ts:356`), and both scroll
  mark rows are drawn even when empty (`brain-hooks.tsx:860` and `:875`). The `fit = Math.max(3, …)` floor
  (`brain-hooks.tsx:848`) isn't the cause: with 0 the list comes out the same.
- **Nothing above the list gives way.** The bar grew from 4 rows (`5bd26c4`: frame, title, buttons) to 6, adding
  Latest and the Open hint, and to 9 at 44 columns.
- **The cut rows can't be scrolled to.** The pane's `ui.scroll` hook moves the list window and returns `{}`
  (`brain-hooks.tsx:569-576`).
- **No test caught it.** The tests mount only the dock or full window at 24+ rows, and check widths, not heights
  (`brain.test.tsx:286`, `:837`).

**Proposal: budget from the bottom.** The bar's button row is the one line that never goes. Everything else gives
way in this order:
1. The scroll marks: draw them only when they count something, or merge them into one line.
2. The hint line when nothing is filtered.
3. `[ Group ]`, so the header fits on one line. Group stays in the focus view.
4. The bar's hint line, then the bar's title while the selected row is drawn right above it.
5. Latest or Asks, down to one line. Always keep the Asks options.
6. Rows, down to one line each.
7. No rows at all: a stepper in the bar, `[ < ] 1 of 15 [ > ]`, walks every session in the list's order. `[ Focus ]`
   shows everything.

`windowCount` must be able to return 0. When the pane is this short, `/fleet` can say that the focus view shows the
whole bar and 5 sessions at 80 columns ([r2-focus-80](../pane/r2-focus-80.png)).

80×24, 6 body rows, as drawn in the rig on branch `ux-round2` ([shot](../pane/after-r2-dock-80x24.png)):

```
╭────────────────────────────────────────────────────────────────────────────✕─╮
│ Fleet · 15 · 3 need you · 1 to review                   [ Focus ]  [ New ]   │
│ ╭────────────────────────────────────────────────────────────────────────╮   │
│ │ [ < ] 1 of 15 [ > ] ▶ OOM restarts on som-prod                         │   │
│ │ Latest: Raising the memory limit on the web pods; needs kubectl        │   │
│ │ [ Open ]  [ Message ]  [ Hand off ]  [ Rename ]               [ Stop ] │   │
│ ╰────────────────────────────────────────────────────────────────────────╯   │
╰──────────────────────────────────────────────────────────────────────────────╯
```

80×40, 11 body rows, as drawn ([shot](../pane/after-r2-dock-80x40.png)):

```
╭────────────────────────────────────────────────────────────────────────────✕─╮
│ Fleet · 15 · 3 need you · 1 to review                   [ Focus ]  [ New ]   │
│ Needs you · 3                                                                │
│  ▶ OOM restarts on som-prod  Raising the memory limit o…  permission · 12m   │
│    Jen request               Asked which survey queue set…  question · 40m   │
│    Survey invite bounce      SMTP relay refused the test batch  error · 3m   │
│ ↓ 12 more                                                                    │
│ ╭────────────────────────────────────────────────────────────────────────╮   │
│ │ ▶ OOM restarts on som-prod · permission: Bash · 12m  1 of 4 · [ Next ] │   │
│ │ Latest: Raising the memory limit on the web pods; needs kubectl        │   │
│ │ [ Open ]  [ Message ]  [ Hand off ]  [ Rename ]               [ Stop ] │   │
│ ╰────────────────────────────────────────────────────────────────────────╯   │
╰──────────────────────────────────────────────────────────────────────────────╯
```

`[ < ]` and `[ > ]` step through every session; `[ Next ]` (`n`) goes to the next one that needs you, then Review
("1 of 4" counts the 3 that need you plus the 1 to review). All select by session id: nothing moves by itself, and
the bar stays bound to the id, as "Pane rows" requires.

**Tests to add.** Mount the pane below the conversation at `bodyRows` 6–14 and widths 24–120. Cover every row kind,
plus the Copied note, a wrapped filter line and the brain's own wait line. Assert that the drawn height is at most
`bodyRows` and that `open-<id>` and `stop-<id>` are present.

## 2. At laptop size half the fleet is off screen (P1)

**Seen.**
- **140×45 dock** ([r2-dock-140](../pane/r2-dock-140.png)): 7 of 15 sessions.
- **110×50** ([r2-dock-110](../pane/r2-dock-110.png)): 8, and the window ends on an `Idle · 7` heading with no row
  under it.
- **200×60** ([r2-dock-200](../pane/r2-dock-200.png)): 13.

**Where the rows go.**
- Each session takes 3 rows: 2 lines and a blank.
- Two blank rows sit above Needs you: the empty ↑ mark and the first heading's margin.
- The hint line is always there.
- The bar takes 7–8 rows. Two or three of them repeat the selected row (its title, and Latest when the row already
  shows it whole), or say the same thing on every pick (the Open hint).

**Proposal**, only when the fleet doesn't fit (decision D4):
- **Rows by group.** Needs you and Review keep their 2-line rows: the second line is the "why". Working and Idle
  take one line: the name, what the session is doing, and its age.
- **Blanks.** One blank only between groups. Never end the window on a heading. The ↓ mark says what is hidden
  (`↓ 11 more: 4 working, 7 idle`).
- **The bar.** Its title is the name plus what the row lacks. It shows the Open hint only where it is needed: in a
  background brain, where Open copies instead of switching, or after a press.
- **When everything fits,** keep today's roomy rows.
- **Never expand the selected row.** It would push the rows under it down, the reason "Pane rows" rejected reveals.
  The bar already shows the detail.

140×45 dock, all 15 sessions in 34 rows of the roughly 39 the dock gets there:

```
Fleet · 15 · 3 need you · 1 to review     [ Focus ]  [ New ]
Click a session to show only its messages
Needs you · 3
 ▶ OOM restarts on som-prod           permission: Bash · 12m
     Raising the memory limit on the web pods; needs kubectl

   Jen request                                question · 40m
     Asked which survey queue setting to keep · redcap

   Survey invite bounce                           error · 3m
     SMTP relay refused the test batch · redcap-mailer
Review · 1
   SSO renewal                                     done · 2h
     New SAML cert installed and tested on staging
Working · 4
   REDCap upgrade 15.2    Running the migration tests    12m
   claude-fleet           Making the pane rows roomier    3m
   EM security review     Psalm taint scan, 3 of 9 hook… 40m
   Data dictionary diff   Comparing PID 1342 against PID… 8m
Idle · 7
   Helm chart bump        Chart 4.1 ready, waiting for t… 1h
   Alerts cron audit      Cron schedule documented        2h
   MLM Lexie questions    Answered the API rate questions 3h
   PICD SOW               SOW draft sent for review       5h
   Old export cleanup     Deleted 14 stale export folders 6h
   redcap-deploy-gcp-8e                                 idle
   Cloud Armor prod prev… Preview policy staged on … stopped

╭──────────────────────────────────────────────────────────╮
│ ▶ OOM restarts on som-prod             1 of 4 · [ Next ] │
│ Latest: Raising the memory limit on the web pods; needs  │
│ kubectl                                                  │
│ [ Open ] [ Message ] [ Hand off ] [ Rename ]    [ Stop ] │
╰──────────────────────────────────────────────────────────╯
```

**The alternative** (the skeptic's): one density for every group, chosen by the budget, so 2-line rows while all
sessions fit and 1-line rows otherwise. It is simpler, and a session keeps its height when it changes group. It
loses the "why" line for what needs you exactly when the fleet is busiest, so I recommend the split above. Rows only
select, so a row moving under the pointer costs a re-pick. A moving bar costs a wrong action, which is what §3
fixes.

## 3. Keep the buttons still (P1)

**Seen.** These figures come from a simulation of the layout code that reproduces the 140×45 and 80×40 captures. They
were not captured themselves:
- **The button row moves.**
  - At 140×45 it drops one row when the 2-line "Copied:" note appears, when a session finishes into an empty Review,
    or when the filter line wraps. It drops two rows when the note and the filter line come together.
  - At 200×60 it moves when the selected row's Latest rewraps to 3 lines.
  - At 110 columns the two button rows touch, so a one-row rise puts `[ Rename ]` under a pointer aimed at
    `[ Open ]`.
- **Working and Idle rows re-order on every card write.** They sort by `updatedAt`, oldest first
  (`card.ts:364-371`), and `updatedAt` is set on every prompt, state change and self-report. "Pane rows" names only
  "a session starts waiting and moves up".
- **Lines above the list change height.** The brain's own wait line takes 3 rows, and the filter line takes 1 or 2.

**Proposal.**
- **Pin the bar.** Put the slack between the list and the bar, let the bar grow upward, and keep the button row on
  the pane's last body row.
- **Stable order for Working and Idle**: start time, then name. Keep the urgency order for Needs you and Review only.
- **Fixed heights above the list.** Reserve the filter line's second row, or move the brain's wait into the header
  line.

This restores what "Pane rows" decided ("fixed under a scrolling list, so a re-sort never moves it"). The list window
that came with "Filter" replaced the fixed-height list without padding it.

## 4. Clip by parts; never cut the wait (P2)

**Seen.**
- **The wait cut first:** `permission: Bash · 1…` at 44 columns, for 15m ([r2-inline-44x60](../pane/r2-inline-44x60.png)).
  `rowHead` clips the status from its end (`pane.ts:168-175`), so the age goes first.
- **Stubs:** `· redcap · ⎇…` at 140, `· r…` in a bar title, `·…` in the focus view.
- **The copy command cut:** `claude attach 1ab7…` in the 44-column focus view ([r2-focus-44](../pane/r2-focus-44.png)).
- **The name cut instead of the label:** `OOM restarts on so…` beside a whole `permission: Bash · 12m` at 110.
- **`stopped` lost:** it comes last on needs-you and Review rows (`fleet.ts:287-290`), so it is the first part cut.
- **Headings:** a heading hidden above the window shows no mark, and a window can end on a heading.
- **Broken characters:** `clip()` slices UTF-16 code units. `clip('Deploy 🚀 prod', 9)` leaves half an emoji, and a
  CJK name overflows its row.

**Proposal.**
- **Clip whole parts.** Drop whole ` · ` parts from the end, and never leave a fragment under 4 cells or a bare glyph.
- **The status gives up the tool first:** `permission: Bash · 12m` → `permission · 12m` → `12m`. Show `stopped` in the
  status column.
- **The copy command** gets its own line in the focus view.
- **Headings.** Never end the window on a heading, and show a heading hidden above as `↑ Needs you`.
- **Clip by grapheme and cell width**, using `Intl.Segmenter` and a width table.

## 5. One field order on line 2 (P2)

**Seen.** Needs-you rows read `summary · folder · ⎇ branch`, while Working and Idle read `folder · ⎇ branch · summary`
(`fleet.ts:290`). So at 110 and 140 columns a Working row loses its summary (`Running the mi…`) and keeps its
folder, which is often the session's own name (`claude-fleet · claude-fleet`).

**Proposal.**
- Put the summary first everywhere.
- Drop the folder when it equals the name, or when grouped by project (the heading is the folder).
- Keep the branch: it tells the three `redcap-deploy-gcp` sessions apart.
