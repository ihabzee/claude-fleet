# Question text: what a waiting dialog asks (2026-12-08)

Summary in [DECISIONS.md](../DECISIONS.md) "Question text". Code: `card.ts` `askSummary` (and `applyState`'s `ask`),
`register.ts` (`asksInFlight`), `fleet.ts` (`needsLine`, `paneRows`), `pane.ts` (`barText`, `openHint`, `barHeight`).

## Why

The person's case: `redcap-deploy-gcp-78` sat 11+ minutes on a question dialog, probably a prod-apply confirmation,
and the card, the digest and the pane said only `question: AskUserQuestion, 11m`. Nobody could tell what it asked
without attaching, and a message to it waits until the dialog is answered.

**Reproduced** (main 2ca141a, rig, two real sessions waiting on an AskUserQuestion dialog): both rows and digest lines
read `question: AskUserQuestion` ([before](../pane/ask-before.png)).

## Decision

- **Captured from the session's own hook**, the `tool.call` for `AskUserQuestion` (its input), never from a
  transcript. The wait that dialog opens (`session.state` waiting) carries it onto `needsMe.ask`.
- **What is kept** (`askSummary`): the first question, clipped to 120 characters; its option labels as
  `[A / B / C]` when they fit in 60 characters (each label at most 24); `(+N more)` for further questions in the same
  dialog. Never option descriptions, never answers.
- **Privacy**: the card's own check (`findSensitive`, the one `safeOrHidden` uses) runs over every question and label
  whole, before any clip, so a value can't slip through a cut. When it finds anything, only `(hidden: looks
  sensitive)` reaches the card: the status still says `question`, the text says it's hidden.
- **Cleared on answer or dismissal**: the dialog's tool call returning drops it, and the session going busy (answered)
  or idle (dismissed) clears the wait, `ask` with it.
- **Where it shows**: the "Needs you" row's detail line, the digest line (`— Apply rule 1500 …?`, cut at 120), the
  bar's text line (`Asks: …`, in place of `Latest:`), and so the focus preview's bar. The tool name
  (`AskUserQuestion`) is dropped wherever the question text stands in for it. The preview's fields don't repeat it.
- **The bar's hint** keeps "Open answers it here" where this terminal can switch; in a background brain (#8) it says
  `Open: copies claude attach <id> to answer it in a new terminal tab`.

Rebased onto #8 and #9: #8's docked list window and copy-mode hints stay; the bar's height counts the `Asks:` lines
(`barText`); the per-turn peer flag (#9) and the dialog's `ask` both go to `applyState`.

## Verified

- Unit (`card.test.ts`, `pane.test.ts`, `brain-logic.test.ts`, `register.test.ts`): the summary (clip, options that fit
  or don't, `(+N more)`, PHI in a question or a label hidden), the wait carrying it and the answer clearing it, the PHI
  value never stored, rows, digest, bar text and hints (switch and copy), the bar's height.
- E2E (attached background brain on this branch, rig fleet plus three real background sessions, each on a real
  AskUserQuestion dialog):
  - cards: `Apply rule 1500 to prod (preview) and dev? [Apply both / Cancel]`; a made-up `MRN 12345678` question:
    `(hidden: looks sensitive)`, and the value nowhere in the store (its fallback title hidden too); a three-question
    dialog: `Rotate the SSO cert on staging now? [Now / Later] (+2 more)`;
  - [docked, 200](../pane/ask-dock-wide.png) (rows, the digest on the left, the bar's `Asks:`), and
    [110](../pane/ask-dock-narrow.png); [focus preview, 200](../pane/ask-focus-wide.png) and
    [110](../pane/ask-focus-narrow.png);
  - answered for real (attached to it, picked Cancel): the card's question cleared (`finished`, no `ask`), and the
    row moved to Review with "You chose Cancel…".
