# Remove on click: the pane's Remove buttons act, through the policy's dialog (2026-12-14)

Summary in [DECISIONS.md](../DECISIONS.md) "Remove on click". Follows [remove.md](remove.md). Code: `brain-hooks.tsx`
(`paneAct`, the two presses, `actionView`), `brain.ts` (`Act.alwaysAsk`, `stop(…, { alwaysAsk })`), `pane.ts`
(`actionNote`, `ACTION_PENDING`).

## Asked for

The person, through the brain, after PR #15 went live: a click on `[ Remove ]` only wrote the request into the brain's
prompt, and they had to press Return. They want the click to run the removal at once, and the same for "Remove stopped
(N)". The safety stays: it goes through `policy.decide`, and with `stop` in `alwaysConfirm` the click opens the policy's
own confirmation (names, ids, what's skipped) and removes only on yes. A click never removes without that dialog and
never just fills the prompt. The audit log is as before. Check which other bar buttons should keep filling the prompt.

## Reproduced

An **attached background brain** (`claude --bg` viewed with `claude attach`, the person's setup) on main, in the pane
rig (`sandbox/pane-rig/attach-rig.sh`, new): a real click on `[ Stop & remove ]` put `Stop and remove "OOM restarts on
som-prod"` in the prompt, and no dialog opened ([shot](../pane/click-before.png)). The prompt was cleared without
sending.

## Decision

- **Remove and Remove stopped act on the click.** The press calls `fleet_stop`'s code (`stop`, by session id) or
  `removeStopped` directly. Both go through `decide` and the confirmation exactly as the tools do, and both write the
  audit log (`act` / `removeStopped`). The model isn't involved, so a click costs no tokens.
- **A click always asks** (`alwaysAsk`). Where a policy would let a stop run by itself (`stop: auto` without
  `alwaysConfirm`), the click still opens the dialog, logged with verdict `confirm`. The tool path keeps the policy's
  verdict. A click has no prompt for the person to read first, so the dialog is the one look they get. Remove stopped
  always asked already.
- **Not awaited by the press.** The dialog waits on the person, and a press has 10 s (as Open and Read do). **One dialog
  at a time:** a second click while one is open does nothing.
- **What happened is said twice, briefly:**
  - Under the pane's header, for 3 minutes. While the dialog is open: `Confirm in the dialog below the conversation.`
    (yellow). Then the outcome in the pane's voice (`actionNote`): `Removed "…" (id).` in green; `Cancelled: nothing
    removed.`, `Refused by policy: …` or a worktree refusal's first line in yellow. At most 3 lines.
  - In the transcript, as a `fleet:` notice (`$.ui.log`, not sent to the model). The brain's conversation stays out of it.
- **The other buttons still fill the prompt**, because each needs words from the person:
  - Message needs the text.
  - Hand off needs where to and a brief to review.
  - Rename needs the new name.
  - New needs a folder and a first prompt.

  Open, Read, Seen, Dismiss, Focus and Group already act on the click; none of them changes a session.
- `fleet_remove_stopped` stays for when the person asks in words. The tool descriptions, `brain-template/CLAUDE.md` and
  the README no longer say the pane fills a prompt.

## Found on the way

| Finding | Consequence |
| --- | --- |
| `$.ui.ask` from a press works in an attached background brain: the AskUserQuestion dialog opens under the conversation, and the brain's own card shows it waiting on a question | The pane says where to answer it |
| A click on Remove in the **focus view**: the host put the docked layout back and the dialog showed under the conversation, not behind the full-window pane (unlike the toast in decisions/filter.md) | Nothing to do; checked in the rig |
| The host starts a `$.ui.log` line with the plugin's name: `fleet: fleet: Removed …` | The line is logged without its own prefix |

## Verified

- **Unit:** `actionNote`: a removal unchanged; a decline as `Cancelled: nothing removed.` (single and bulk, the skips
  kept); a worktree refusal's first line, ending in a full stop; a policy refusal.
- **Mounted (brain.test.tsx):**
  - A click on `Stop & remove` (dismissed) asks the exact PROD question, Cancel first, fills nothing, runs no stop or
    rm, logs `declined`, shows `Cancelled: nothing removed.` and logs it to the transcript. Message still fills the
    prompt.
  - A click on a stopped session's `Remove` (yes) asks `Remove … (already stopped)?`, runs `claude rm`, logs
    `approved`, and shows the removal in green.
  - A click on Remove stopped opens its one question, fills nothing, and (dismissed) writes three `declined` lines
    and the cancel line.
  - With `stop: auto` and no `alwaysConfirm`, a click still asks (verdict `confirm`), while the brain's own fleet_stop
    runs without asking. A second click while the dialog is open makes no second dialog and no second removal.
- **E2E, an attached background brain on this branch** (`attach-rig.sh`, Haiku, fullscreen, real clicks). One real
  throwaway session `test-rc1` (stopped) was the only id in `out/remove-ok`. The rig policy was `stop: confirm`,
  `targetPattern: ^test-rc`, for the run only. The rig's CLAUDE.md wasn't touched: no model turn is needed.
  - A click on test-rc1's `[ Remove ]` opened the dialog at once, with nothing in the prompt, and the pane said
    `Confirm in the dialog below the conversation.` ([shot](../pane/click-remove-ask.png)). On Do it, `claude agents
    --all` no longer listed test-rc1, there was one `approved` line, and the pane said `Removed "test-rc1" (496656dc).`
    in green, as did the transcript ([shot](../pane/click-remove-done.png)).
  - A click on `Remove stopped (4)` opened its one dialog: two fake `test-rc-*` sessions, and the two others skipped by
    policy ([shot](../pane/click-remove-stopped-ask.png)). Cancel wrote `declined` per session and two `denied`.
  - In the focus view, the dialog showed and could be answered ([shot](../pane/click-focus-ask.png)). Cancel wrote
    `declined`.
  - Afterwards: the rig brain was stopped and removed by its recorded id, the policy put back, the card store restored,
    and no `test-*` session left.
