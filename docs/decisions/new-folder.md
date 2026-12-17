# New: the folder as an @ mention, from a set default (2026-12-17)

Summary in [DECISIONS.md](../DECISIONS.md) "New". Code: `brain.ts` (`parseMarker`, `Brain.newFolder`,
`resolveFolder`, `newSessionPrompt`, `start`, `handoffDeliver`), `brain-hooks.tsx` (the header's `[ New ]`, the
`fleet_start` folder description).

## Asked for

When the person opens a new session from the pane, the folder should come with an `@` in front, so Claude Code's own
`@` typeahead helps them find it. The default folder should be `@/Users/ihabz/php`.

## Reproduced

Pane rig on main (fullscreen, a real click on `[ New ]`): the prompt read `Start a session in ~/ about ` and no
typeahead opened. To get to a project the person had to type its whole path by hand ([shot](../pane/new-before.png)).
Typed by hand, `Start a session in @/Users/ihabz/php/` opened the typeahead with the folders under `php`.

## Decision

- **New fills `Start a session in @<folder>/`, with the caret at the end.** The host opens its `@` typeahead on the fill
  itself, listing that folder's subfolders: ↓ and Tab pick one and go into it, and typing narrows the list. The person
  then types ` about …` after the folder. The old text had `about` after the path. It's left out now, because the caret
  has to sit right after the `@` path for the typeahead to open.
- **The default folder is set in the brain's marker**, `.fleet-brain`: `"newFolder": "/Users/ihabz/php"` (`~/…` works
  too). Without it, New uses the home folder. The path isn't hard-coded in the mod, because the repo installs for
  anyone. `~/claude-brain/.fleet-brain` is a copy, not a link, so a reinstall leaves the setting alone.
  `brain-template` stays generic.
- **`fleet_start` and a hand-off into a new session take an `@` folder.** `resolveFolder` drops a leading `@`, expands
  `~` and trims trailing slashes before the folder is checked, compared with live sessions' folders, asked about and
  launched. The tool's folder description says an `@` mention is fine. A model may pass the `@` through or drop it,
  and both work. "No folder at …" names the resolved path, not the `@` text.
- A submitted `@<folder>` makes Claude Code list that directory into the brain's turn ("Listed directory"). That's one
  `ls` worth of tokens, and it's what the person asked for.

## Verified

- **Unit** (`brain.test.tsx`): New fills `@<home>/` with no `newFolder`, `@<home>/php/` for `~/php`, `@/srv/code/`
  for a trailing slash, and the home folder for an old plain-text marker. `fleet_start` resolves `@/…/`, `@~/…`, `~/…`
  and plain paths to the same folder, in its question and its launch. A missing `@` folder is named resolved. A
  hand-off takes `@~/…/`. `parseMarker` reads `newFolder` and ignores an empty or non-string one.
- **E2E, pane rig** (fullscreen, rig marker `"newFolder": "~/php"`, real clicks):
  - 200×60: a click on New, with the prompt empty, filled `Start a session in @/Users/ihabz/php/` and the typeahead
    opened at once ([shot](../pane/new-after.png)). Typing `redc` narrowed the list, and ↓↓↓ Tab picked
    `redcap-deploy-gcp/`. Submitting `… about checking the pod memory limits` made the brain (Haiku) call
    `fleet_start` with `/Users/ihabz/php/redcap-deploy-gcp`. The tool then asked "share the folder or a new
    worktree?", because the fake fleet has sessions there. That dialog was cancelled, and nothing started.
  - **Attached background brain** (`attach-rig.sh`, the person's setup: `claude --bg` viewed with `claude attach`):
    the same click filled `Start a session in @/Users/ihabz/php/` and the typeahead opened in the attached client
    ([shot](../pane/new-attached.png)). The rig brain was then stopped and removed by its recorded id.
  - 90 columns (the pane inline above the prompt): New fills the same text, but the host draws no typeahead there,
    and it doesn't when the same text is typed by hand either ([shot](../pane/new-after-90.png)). Tab still completes
    `redcap-deploy-g` to `redcap-deploy-gcp/`. This is the host's layout, not fleet. Docked (wide) it shows.
