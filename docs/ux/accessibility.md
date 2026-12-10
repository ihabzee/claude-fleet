# Accessibility and rendering

Part of the [round 2 UX review](README.md).

**Method.**
- **Contrast** comes from the colours the host actually drew, read from the rig's `.ansi` captures, as WCAG 2 ratios.
- **Cell widths** were measured in tmux 3.7b.
- **Keystroke counts** are estimates from the code.
- **Not tested:** VoiceOver, a real Terminal.app or iTerm2 window, or a person with a colour-vision deficiency.

## Contrast

Every capture came through tmux at **256 colours**, so theme colours were rounded to the xterm-256 palette. All 9
captured indices match that rounding. The host appears to give Terminal.app 256 colours too: a string in the 2.1.340
binary has `getColorDepth` return 8 for `Apple_Terminal`. That is unverified, so check it in a real window. The
verdict depends on it: in full colour the light question name is 4.06:1, which passes as bold. The dock is filled with 235
(dark) or 255 (light). Light shot: [r2-dock-140-light](../pane/r2-dock-140-light.png); its ragged row bands are a
capture artifact.

| Text | Dark (fill 235) | Light (fill 255) |
| --- | --- | --- |
| Permission and error names, Stop, `▶` on those rows | 211: **6.73** | 131: **3.91** (passes only as bold) |
| Question names, the Copied note, `N new elsewhere`, the brain's wait line | 220: **10.79** | 137: **2.80**, fails even bold |
| Review names, primary `[ Open ]`/`[ Read ]`, bar frame, `Filtered:`, `»` | 153: **10.08** | 105: **2.61**, fails as text and as a frame |
| Default text (header, buttons, bar text) | terminal default: 10.21 with the rig's ink | 14.21 |
| Dim text (hints, unselected detail, headings, Dismiss, disabled buttons) | 246: **4.99** | 241: **5.26** |
| `stopped` (italic) | 147: 7.49 | 129 (inferred, not captured): **4.24**, fails for normal text |

**Why light fails.** The 256-colour rounding costs most of it: in full colour on the same fill, error, warning and
suggestion are 5.75, 4.06 and 3.80. The grey fill costs the rest: on white the same indices give 4.54, 3.25 and 3.03.

**Proposal.**
1. Ask for a transparent background on the docked `ui.open`, so text sits on the terminal's own background. The host
   may refuse: it is a request, not a grant.
2. Draw names in the default text colour (14.2:1). Carry the state in the status word, made bold and not dim on
   needs-you and Review rows, plus an optional badge (decision D5).
3. Mark the primary button with more than colour: bold plus its underlined hotkey letter.
4. Report upstream that the light theme's warning and suggestion colours fail once rounded to 256 colours.

**Theme and profile mismatch** (hypothetical). The dock fill is fixed but the text uses the terminal's default
colour. A dark Claude theme on a black-on-white Terminal profile would give black text on 235, 1.39:1. Point 1 also
fixes this.

## Colour vision

Modelled with Machado 2009 at severity 1 and CIEDE2000; no viewer with a colour-vision deficiency was tested.

| Pair | Normal | Protan | Deutan |
| --- | --- | --- | --- |
| Light: red 131 vs ochre 137 (permission vs question) | 21.4 | 15.3 | **9.5** |
| Dark: red 211 vs default text (a waiting name vs an idle one) | 27.0 | 16.2 | **9.0** |
| Dark: red 211 vs Review blue 153 | 39.4 | 16.4 | 22.8 |
| Dark: stopped 147 vs Review blue 153 | 12.3 | 10.5 | **8.9** |

No state is shown by colour alone: every row prints its status word. But the cue that pops out, a bold coloured
name, fades for red-green deficiency, and the status word is dim and 20–30 cells from the name. Roughly 1 in 12 men
has red-green colour vision deficiency. See proposal 2 under Contrast.

## Glyphs and cell width

| Glyph | Unicode width | Emoji? | tmux 3.7b |
| --- | --- | --- | --- |
| `▶` (selected) | ambiguous | can be (text by default) | 1 |
| `»` (filtered) | neutral | no | 1 |
| `⎇` (branch) | neutral | no; font coverage in Terminal.app not checked | 1 |
| `·` `…` `↑` `↓` `←` `—` `•`, box drawing | ambiguous | no | 1 |
| `✕` (close) | neutral | no | 1 |

- **Safe for a status badge:** `!`, `?` and `✓` (U+2713, not an emoji). `●`, `○`, `■`, `×`, `◆` and `▲` are fine
  at the default narrow ambiguous width.
- **Avoid:** `⚠`, `✔`, `⏸`, `◼` and `▪`, which are emoji-capable and take 2 cells with VS16. Also avoid `⏳`, which
  is always 2.
- **`clip()` slices UTF-16 code units.** `clip('Deploy 🚀 prod', 9)` leaves a lone surrogate, and a 12-character
  CJK name draws 35 cells in a 30-cell row. Clip by grapheme and cell width
  ([layout §4](layout.md#4-clip-by-parts-never-cut-the-wait-p2)).
- **The rig can't show width bugs.** `shot.mjs` pins every non-ASCII glyph to one cell. Check a real Terminal.app
  window once per release. If the "ambiguous characters are wide" option is on, every `·`, `…` and `▶` takes 2
  cells.

## Keyboard cost

Estimated keystrokes from the brain's prompt:

| Task | Today | With hotkeys and Next ([actions §3](actions.md#3-keyboard-triage-hotkeys-and-next-p1)) |
| --- | --- | --- |
| Select the 3rd session and Message it | 28 + text | 9 + text (3rd that needs you) |
| Stop it | 30 | 11 |
| Clear a filter | 3 (ctrl+x, Tab, Esc) | 3 |
| Open the focus view and come back | 5 | 5 |
| Type the request at the prompt instead | 28 | 28 |

- **Tab order.** Tab walks the header, every row and then the bar, in draw order (`brain-hooks.tsx:913-920`). The
  two-column focus view draws the preview's bar first, so its order differs.
- **No hints.** The pane sets no `hotkey`, `autoFocus` or `action`.
- **The ring is hard to see.** The keyboard ring on a row is a thin 1-cell bar in the same blue as the frame, Review
  names and `»`.

## Click targets

At the rig's scale (a cell is 8.36 × 17.5 CSS px):
- **Sizes:** `[ Open ]` is 67 × 17.5, `[ Message ]` 92 × 17.5, `[ Stop ]` 67 × 17.5, and Dismiss 58 × 17.5 with no
  brackets. The host's `✕` is one cell, 8.4 × 17.5. A row is 493 × 35.
- **Gaps:** 8.4 px between buttons at the tight gap and 16.7 at the roomy one. Stop sits 33 px from Rename at 140
  columns.
- **Wrapped bars:** button rows touch at 110 and 44 columns, with centres 17.5 px apart, under WCAG 2.5.8's 24 px
  (applied by analogy). See [actions §8](actions.md#8-disabled-buttons-and-click-spacing-p3).

## Screen readers

A terminal screen reader gets a grid, not widgets:
- **Lines mix.** A docked line mixes the conversation and the pane, for example a `∷ session-status…` notice and
  `▶ OOM restarts on som-prod` on one terminal row.
- **The order is poor.** The pane reads its header, then 15 rows, then the actions, framed by 58-cell `─` lines.
- **The host offers a flag.** It exposes `$.session.info().isScreenReader`, and fleet never reads it.

Proposal: when it is set, open the pane below the conversation or full, never docked. Draw one line per session
(`Needs you: OOM restarts on som-prod, permission, Bash, 12 minutes`), with no frames, words instead of glyphs, and
the selected session's actions first. Redraw ages only on a state change. Point to `/fleet digest`, which is already
linear text.
