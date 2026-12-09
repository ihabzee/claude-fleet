# Cards: who a turn is from, and notices aren't the person (2026-12-08)

Summary in [DECISIONS.md](../DECISIONS.md) "Card origins". Code: `plugins/fleet/hooks/register.ts` (turn.start,
prompt.submit, session.state, turn.complete), `card.ts` (`isNoticePrompt`, `stripEnvelope`, `applyFallback`). Both were
found while building the filter ([filter.md](filter.md)).

## A peer's turn, per turn

**Bug.** `register.ts` kept one session-wide flag, set at every `prompt.submit`: "this turn is a peer's". A message
queued into a running turn raises its `prompt.submit` **before** that turn's `turn.complete` (seen in the rig with a
probe: queued message B's submit, then turn A's complete). So:
- a peer's message arriving during the person's own turn made that turn end as a peer's: in an interactive window,
  "finished, needs you" and a banner for a turn the person watched;
- the person typing during a peer's turn made that turn end as the person's: no "finished" for the peer's work.

**Fix.** `turn.start` carries the turn's id and the text it starts with; whether that text is a peer's envelope is
kept per turn id, and `turn.complete` and `session.state` read the one for their turn. A prompt delivered into a
running turn (it has a `turnId`) no longer changes it. For a turn whose start the module didn't see (a reload
mid-turn), the last prompt that starts a turn of its own decides, as before. The brain's own `turn.start` work
(thread.ts tagging) now goes through the same hook, as the validator allows one unmatched hook per event.

A turn the person started stays the person's even when a peer's message is delivered into it: in a window, they
watched it.

## A background task's notice

**Bug.** A background task's completion reaches the session as a prompt starting `<task-notification>`. The card's
fallback (no self-report yet) took it as the person's request: test-ask2's card read `Title <task-notification>
plan-progress: its…` in the focus view. The same prompt also cleared a question the session was waiting on the person
for, as if the person had answered.

**Fix.** `isNoticePrompt`: such a prompt never names the session (title, topic) and, like a peer's message, doesn't
answer the session's question. `stripEnvelope` drops closed `<task-notification>` blocks anywhere, and an unclosed one
only when it is the whole prompt, so the person's own text that mentions the tag stays whole.

## Verified

- Unit (`register.test.ts`, `card.test.ts`), in the order the rig showed:
  - the person's turn with a peer's message queued into it ends clear, no banner; the peer's own turn then ends
    "finished" with one;
  - a peer's turn with the person typing over it ends "finished";
  - a notice leaves an untitled card untitled and a waiting question waiting; the person's prompt answers it;
  - `stripEnvelope` and `isNoticePrompt`, including the person quoting the tag.
  - All four fail on main's code and pass with the fix.
- Real session (interactive `test-card-repro` on this code, after `/reload-plugins`): the person's turn left the card
  clear; a peer's message as its own turn ended "finished".
