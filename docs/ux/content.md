# Content: what rows, the bar, the digest and the focus view say

Part of the [round 2 UX review](README.md).

## 1. Say what each question asks (P1, needs your decision)

**Seen.**
- **The card keeps only that it asked.** A reply that ends in a question marks the session `question`, but
  `endsWithQuestion` keeps only the yes/no: "Only the yes/no leaves here" (`card.ts:186-209`).
- **The row shows something else.** It shows the card's state: the reply's first prose line or the session's last
  report (`card.ts:178-182`). That can be stale, or say nothing about the question.
- **The digest says nothing either.** For permission and question lines it adds no text (`fleet.ts:186` adds the
  state only for finished and error). See `• Jen request (question, 43m) · redcap` in
  [r2-inline-80-after-fleet](../pane/r2-inline-80-after-fleet.png).
- **Dialog questions already work.** They get `Asks: …` (decisions/question-text.md).

**Proposal.** When `endsWithQuestion` is true, the session stores its last question sentence as `needsMe.ask`, with
the safeguards dialog questions have:
- clipped to 120 characters;
- `findSensitive` over the whole sentence, and `(hidden: looks sensitive)` when it hits;
- cleared on the next prompt.

Rows, the bar (`Asks:`), the digest and the preview then treat both kinds of question alike.

**Decision D3.** The "Needs you" decision says only the yes/no is new on the card. The checks find formats (SSN,
email, phone, the words MRN and DOB, runs of 7–10 digits, tokens) but not names (`privacy.ts:10-17`), and SPEC §6.3
forbids participant names on cards. Reply prose is freer text than a dialog's question. The options:
1. **As proposed.** The same risk you accepted for dialog questions.
2. **Safer.** The session reports its question through the card tool, where its model is told no PHI and the text is
   then checked (`parseSelfReport`). This costs a tool call on each asking reply.
3. **Keep the yes/no only.**

I recommend 2. Your sessions handle REDCap data, the checks can't see names, and a reply's prose is where a record
value would land. With 2, the session's own model writes the question for the card knowing it must hold no PHI, and
the checks still run. If it proves unreliable, 1 is the fallback, with a decision record.

## 2. Ages for Working and Idle (P2)

**Seen.** Working and Idle rows show `working` or `idle` with no time (`fleet.ts:277-283`;
[r2-dock-140](../pane/r2-dock-140.png)). A session stuck for 3 h on a hung command looks like a healthy one.

**Why not "time since the card changed".** `updatedAt` moves on every prompt, state change and self-report, so it
would call a healthy 40-minute tool call quiet.

**Proposal.**
- Show the time in the current activity, `working · 12m`, from a `since` stamped when the activity changes.
- Add the running tool's name, `working · Bash · 40m`. SPEC §4.2 allows tool names.
- Past a threshold, colour the age where it stands and count `1 quiet` in the header.
- Don't re-sort ([layout §3](layout.md#3-keep-the-buttons-still-p1)).

## 3. `/fleet` and the digest (P2)

**Seen.**
- **The digest repeats the pane.** `/fleet` prints the whole digest (21 lines at 80 columns) above a pane that shows
  the same ([r2-inline-80-after-fleet](../pane/r2-inline-80-after-fleet.png); `brain-hooks.tsx:506-527`). But below 110
  columns the pane shows 1 of 15 sessions, so there the digest is the only whole view.
- **Needs-you lines don't say why** for permission and question.
- **The words differ from the pane.** The digest says `finished` and `Review (done)` where the pane says `done`, and
  `Fleet · 15 sessions` where the pane says `Fleet · 15`.
- **The template's example is out of date.** The brain template tells the model to "answer with it first", and its
  example (`brain-template/CLAUDE.md:46-58`) still lists a finished session under Needs you.
- **The lull digest repeats everything.** After a 10-minute lull the next prompt carries the whole digest as context
  again (`brain-hooks.tsx:487-492`).

**Host** (probed, [host facts Q6](host-facts.md#q6-does-fleet-know-the-pane-is-showing)). `$.ui.panes()` says whether
the pane is shown. A command can return `{ text, context, isTextDisplayOnly }`: one line for you, and the full digest
for the model.

**Proposal.**
- **One line when the pane shows everything.** When the pane is shown and its last draw held every session, `/fleet`
  answers `Fleet · 15 sessions · 3 need you · 1 to review` and puts the digest in `context`. Otherwise it prints the
  full digest as today. `/fleet digest` stays.
- **Every needs-you line ends with why**, as the rows do.
- **Use `done` everywhere**, and fix the template example by adding its Review section.
- **The lull digest lists only what changed** since the last one.

```
Fleet · 15 sessions · 3 need you · 1 to review

Needs you:
  • OOM restarts on som-prod (permission: Bash, 15m) · redcap-deploy-gcp
    — Raising the memory limit on the web pods; needs kubectl
  • Jen request (question, 43m) · redcap
    — Asks: Keep survey queue setting A or B for invites?

Review:
  • SSO renewal (done, 2h) · redcapcloud
    — New SAML cert installed and tested on staging
```

(The `Asks:` line assumes §1.)

## 4. One word per concept; hints that fit the seat (P2)

**Same thing, different words** (full inventory in the accessibility reviewer's notes):
- **For a finished session:** finished, done, Review, to review, Result, seen.
- **For getting to a session:** Open, Read, attach, switches, opens it here, resumes, answers it here, copies.
- **For a session in its own window:** window, Terminal window, interactive.
- **Jargon:** card, Fix-ledger, new elsewhere, `⎇`, Focus (which clashes with keyboard focus), `Group: status`.

**Proposal.**
- Call the state `done` everywhere: `Result:` labels the text, `done` names the state.
- Write `Fleet · 15 sessions` in the pane and the digest.
- Write `Group by: status`.
- Write `Terminal window` in full.
- Map raw CLI states to the pane's words (§7).
- Optionally rename Focus to Preview: the view's heading already says "Previewing".

**Hints that assume the dock.** The render event carries `placement` (dock, inline or full) and
`viewport.isFullscreen` ([host facts Q7](host-facts.md#q7-pane-height)), and fleet reads neither:

| Where | Hint today | Problem | Proposal |
| --- | --- | --- | --- |
| Pane below the conversation | `Click a session to show only its messages on the left` | The conversation is above | `…its messages above` |
| Classic renderer | `Click a session…` | That renderer reports no clicks ("Pane rows") | `Keys: ctrl+x tab, then Tab to a session and Enter` |
| Focus view, nothing picked | `Click one above, or Tab to it and press Enter` | The list is on the right | `Pick a session on the right` |
| Open, interactive brain | `← then Esc comes back here` | ← opens the agent view first; TESTING.md says press only Esc | Check, then say what really returns |

## 5. The focus view as a triage sheet (P2)

**Seen.**
- **200×60** ([r2-focus-200](../pane/r2-focus-200.png)): the preview and bar end at row 16 of 60, and the rest of the
  120-column left side is empty.
- **80×40, stacked** ([r2-focus-80](../pane/r2-focus-80.png)): the preview takes rows 4–18 and leaves the list 5 of 15
  sessions, and the selected session shows twice.

**Limits.**
- The brain never reads transcripts, so the view shows card data only (Focus decision).
- A session's own mod could record more ([host facts Q9](host-facts.md#q9-more-on-the-card)), but the privacy checks
  can't see names.
- Structured facts are safe: turn duration, tools used by name, open fix-ledger items, the last update.

**Proposal.**
- **The left side becomes a triage sheet.** List every Needs you and Review item with its whole Latest, Asks or
  Result, its wait time, and its folder and branch. The selected item has its bar and `[ Next ]`.
- **Add the structured facts** each session records about itself.
- **Stacked** (under 95 columns): put the list first and pin the bar at the bottom, as docked. Don't expand the pick
  in place, which would move the rows under it.
- **Title.** Show it only for a self-reported card, labelled `Reported as`. `pane.ts:309` already hides it when it
  equals the name. The fallback title is a cut of the latest prompt, not the first.
- **Id and Kind** go in a dim footer, with `claude attach <id>` on its own line.
- **D7.** Should the view show the brain's own turns about the selected session? They are tagged in `thread.ts`, but
  reading their text is new, so decide it explicitly.

## 6. Empty and calm states (P3)

**Seen** (code, not shot on main).
- Needs you already disappears when empty (`fleet.ts:249`).
- With 0 sessions, the pane says `No other live sessions.` with no bar and no next step (`brain-hooks.tsx:861`), and
  the header reads `Fleet · 0 · 0 need you`.
- With nothing waiting, the header still says `0 need you`.

**Proposal.**
- Header: `Fleet · 15 sessions · nothing needs you`, in a calm colour.
- With no sessions: `No other sessions yet. [ New ] or say "start a session in …"`.
- Rig-shoot three states: 0 sessions, only stopped ones, and cards not written yet.

## 7. Rows without a card (P3)

**Seen.**
- **Raw states.** A session without the fleet mod shows the raw `claude agents` state as its status: `done`,
  `blocked` or `unknown` (`fleet.ts:281-282`). So `done` means both "to review" and "idle, no card".
- **An invented wait.** A live cardless `blocked` becomes a permission whose wait starts at the session's start
  (`fleet.ts:100`). Its wait is then the session's age, and it sorts first. This is rare.

**Proposal.**
- Map the raw states: busy → working, done or idle → idle, blocked → `waiting? · no card`.
- Give a cardless block no wait, or the time since the brain first saw it, and sort it after carded needs.

## 8. The filtered view (P3)

**Seen.**
- **Notices stay.** The `∷` notices stay in a filtered conversation. They are transcript system rows with no render
  site, so no plugin can hide them ([host facts Q5](host-facts.md#q5-hiding-host-notices-in-the-filtered-view)).
  `filter.md` is right about that.
- **The wording reads as broken.** `Filtered: OOM restarts on som-prod · nothing from it yet` sits beside a screen
  full of notices.

**Proposal.**
- Word it for what's on screen: `nothing from it yet; the lines left are host notices`.
- Make `N new elsewhere` a button that shows everything.
- Ask upstream for a render site, or a per-view filter, for system notice rows (`name: 'informational'`, `door:
  'notice'`).

## 9. Banners (P3)

**Seen.** No banner can carry an action or a deep link ([host facts Q8](host-facts.md#q8-banners)):
- `osascript display notification` takes no action.
- `$.ui.notify` has no channel in Terminal.app.
- No notifier tool is installed.

**Proposal.** Once `n` exists, the banner says what to do: `needs permission (Bash) · in the brain: n`. Never add the
ask's text, because banners carry names, reasons and tool names only (`card.ts:357`).
