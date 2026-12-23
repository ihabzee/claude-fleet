#!/bin/sh
# Pane rig: ends the throwaway sessions the rig started: those whose short ids are in the file, and any with that name in
# the rig's own folder, so one whose start was cut short (Ctrl+C before its id was written) doesn't stay behind.
#   end.sh <ids file> <folder> <name prefix>
CLAUDE="$HOME/.local/bin/claude"
"$CLAUDE" agents --json --all < /dev/null |
  jq -r --arg ids "$(cat "$1" 2> /dev/null)" --arg cwd "$(cd "$2" && pwd -P)" --arg name "$3" '
    .[] | select(.kind == "background")
    | select((.id | IN($ids | split("\n")[])) or (.cwd == $cwd and ((.name // "") | startswith($name)))) | .id' |
  while read -r id; do
    "$CLAUDE" stop "$id" < /dev/null
    "$CLAUDE" rm "$id" < /dev/null
  done
rm -f "$1"
