# Filter: a turn's tool rows hide with it; the filter is never on unseen (2026-12-10)

Follows [filter.md](filter.md). Code: `brain-hooks.tsx` (`threadRow`, the ToolResult and ToolGroup hooks, `ui.close`,
`brainPromptSubmit`), `thread.ts` (`isGroupShown`).

## The report

The person, in their brain: the left side showed only tool rows (`⏺ fleet - fleet_send (MCP)(…)`, `Queued for…`,
`Stopped and removed…`) and none of the brain's text replies to those turns. "Looks like the response is buried
somewhere above it."

## What it was

**Reproduced** in the person's setup: an attached background brain on main (8fc0217), with the person's own plugins
on. In the rig folder `sandbox/pane-rig/brain-tools`, the brain may call fleet tools: the fleet is fake and the policy
refuses everything. I filtered to one session, ran turns that called `fleet_send`, `fleet_stop` and `fleet_list`, then
filtered to another session. The prompts, the tool calls and the text replies hid, but **every tool result stayed on
screen** (before screenshot: `sandbox/pane-rig/out/bug-before-tool-results.png`, kept out of the repo).

- **Cause.** The host draws a tool's result as its own component, **`ToolResult`**, and a folded run of calls as
  **`ToolGroup`**. The filter hooked neither, so their rows passed through under any filter.
- **Not the tagging.** The person's real brain showed this: its saved tags (ids only) next to its conversation's row
  ids, read without any text, give every turn's prompt, tool calls, results and replies the same sessions.
- **Not tested before.** #8's E2E hid only text-only turns, so the leak never showed there.

Checked and not the cause here:
- The filter after `/exit` and a re-attach: the host brings the pane back, and its line says `Filtered: … · [ Show
  all ]`.
- After `/reload-plugins`: the filter resets.

## Fix

- **A turn's rows together.** `ToolResult` (its id is the call's `tool_use_id`, tagged with the turn) and `ToolGroup`
  (by its calls' ids, `isGroupShown`) now go through the same filter as the turn's prompt, calls and reply.
- **The row reads the filter first.** It reads the filter before anything else can return, since reading it is what
  draws the row again when the filter changes. Before, a row drawn while brain mode wasn't set up yet returned early,
  so it could not follow a later filter (found reading the code; not seen in the rig).
- **Never on unseen.** Closing the pane (its ✕, a plugin, an unload: `ui.close`) clears the filter, since the pane's
  line was its only sign. A client whose surface raises `session.attach` starts unfiltered too. A terminal
  `claude attach` doesn't raise it (seen in the rig), but there the host brings the pane back with its `Filtered:` line.
- **The person's words stay.** A prompt the person typed is known by its origin (`composer`, or the bridge from a
  phone) as well as by its text. While a filter is on, the turn it starts joins the filtered session, and so does a
  running turn it lands in. A prompt another plugin rewrote to start with a tag no longer drops out.

## Verified

- Mounted tests, each failing on main and passing with the fix:
  - a hidden turn's `ToolUse`, `ToolResult`, `ToolGroup` and reply hide together, and a shown turn's show (a group
    with a call from each shows);
  - a client attaching clears the filter;
  - the person's tag-led prompt, and one landing in a peer's running turn, stay on screen with the reply, while a
    peer's message landing in a turn doesn't.
- Unit: `isGroupShown`.
- E2E in the attached background brain with the person's plugins on and real clicks (screenshots in
  `sandbox/pane-rig/out/`):
  - filtered to another session, the tool turns hide whole, results too (`bug-after-hidden-turns.png`);
  - filtered to their session, the prompt, calls, results and reply show together (`bug-after-shown-turn.png`);
  - while filtered, a new prompt that ran `fleet_list` stayed on screen with its result and reply;
  - the pane's ✕ while filtered drew the conversation whole, and `/fleet` reopened unfiltered;
  - `/exit` and a re-attach: the pane came back showing the filter.
- Still not hidden, as before (host rows): slash-command echoes, `∷` notices, the newest turn's duration line.
