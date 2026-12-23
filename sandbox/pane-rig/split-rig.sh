#!/bin/sh
# Pane rig, split: the brain as `brain` opens it (docs/decisions/session-on-the-left.md), with a made-up fleet and two
# real throwaway sessions, so a click on their rows opens them on the left for real. An outer tmux (-L attachrig) plays
# the person's terminal window; the split in it is scripts/brain's own, on the rig brain's socket (never the person's).
#   split-rig.sh start [cols rows]    # two short Haiku sessions, the rig brain, and the split around it
#   split-rig.sh open [cols rows]     # opens the running rig brain again (as a closed and reopened window)
#   split-rig.sh click <text> [n]     # a real mouse click on the nth line that holds <text> (default 1), on the right
#   split-rig.sh double <text> [n]    # two of them, 150 ms apart, where the first one was
#   split-rig.sh keys <tmux keys…>    # keys typed at the window, to whichever side has the keyboard
#   split-rig.sh panes | screen | shot <name> [title] | size <cols> <rows>
#   split-rig.sh stop                 # ends all of it: the sessions by their recorded ids, the card store put back
RIG="$(cd "$(dirname "$0")" && pwd)"
CLAUDE="$HOME/.local/bin/claude"
STORE="$HOME/.claude/plugins/store/fleet_inline-cf835e0ef44b.json" # every --plugin-dir fleet shares this one
outer() { tmux -L attachrig "$@"; }
split() { tmux -L "fleet-$(cat "$RIG/out/attach-rig-id" 2>/dev/null)" "$@"; }
# A test session with this branch's fleet, so its card is live in the rig's store and never in the person's.
session() {
  (cd "$RIG/../plain" && env -u CLAUDECODE "$CLAUDE" --bg -n "$1" --model haiku --plugin-dir "$RIG/../../plugins/fleet" \
    --settings "$("$RIG/settings.sh" clip)" "$2" < /dev/null 2>&1) |
    sed -n 's/.*backgrounded[^0-9a-f]*\([0-9a-f]\{8\}\).*/\1/p' | head -1
}
open_split() {
  id=$(cat "$RIG/out/attach-rig-id" 2>/dev/null)
  [ -n "$id" ] || { echo "no rig brain: run start" >&2; exit 1; }
  split kill-server 2>/dev/null
  outer kill-server 2>/dev/null
  env -u TMUX -u CLAUDECODE tmux -L attachrig new-session -d -s rig -x "${1:-186}" -y "${2:-46}" -c "$HOME" \
    "env -u TMUX FLEET_BRAIN_HOME='$RIG/brain' FLEET_BRAIN_ID=$id '$RIG/../../scripts/brain'"
  sleep 3
}
# Where the nth line that holds the text has it, as `column row` from 1: the last one on the line, so the right side's.
find_text() {
  outer capture-pane -p -t rig | python3 -c '
import sys
want, nth, seen = sys.argv[1], int(sys.argv[2]), 0
for n, line in enumerate(sys.stdin, 1):
    i = line.rfind(want)
    if i >= 0:
        seen += 1
        if seen == nth:
            print(i + 2, n)
            break' "$1" "${2:-1}"
}
click_at() {
  outer send-keys -t rig -l "$(printf '\033[<0;%d;%dM' "$1" "$2")"
  sleep 0.05
  outer send-keys -t rig -l "$(printf '\033[<0;%d;%dm' "$1" "$2")"
}
case "$1" in
  start)
    shift
    mkdir -p "$RIG/out"
    [ -f "$RIG/out/store.bak" ] || cp "$STORE" "$RIG/out/store.bak" 2>/dev/null || echo '{}' > "$RIG/out/store.bak"
    node "$RIG/make-fleet.mjs" "$STORE" > /dev/null
    {
      session test-left-report "This is a UI test with made-up data. Do not use any tools. Pretend you just fixed a bug in a made-up project called acme-billing: the CSV export drops the last row. Reply with a realistic markdown report of about 120 words: one bold summary line, then Cause, Fix with a 3-line code block, Tests as a 3-item list, and finish with the question: Shall I open the PR?"
      session test-left-question "This is a UI test with made-up data. First write two short sentences saying the new invoice layout for the made-up project acme-billing is ready behind a flag. Then call the AskUserQuestion tool once, with one question: Which customers should get the new invoice layout first? and the options Internal only, Pilot group (12 customers), Everyone. Do nothing else."
    } > "$RIG/out/split-ids"
    [ "$(grep -c . "$RIG/out/split-ids")" = 2 ] || { echo "a test session did not start" >&2; exit 1; }
    "$RIG/attach-rig.sh" start && open_split "$@"
    ;;
  open) shift; open_split "$@" ;;
  click | double)
    pos=$(find_text "$2" "${3:-1}")
    [ -n "$pos" ] || { echo "not on the screen: $2" >&2; exit 1; }
    click_at "${pos% *}" "${pos#* }"
    if [ "$1" = double ]; then
      sleep 0.1
      click_at "${pos% *}" "${pos#* }"
    fi
    ;;
  keys) shift; outer send-keys -t rig "$@" ;;
  size) outer resize-window -t rig -x "$2" -y "$3" ;;
  panes) split list-panes -F '#{pane_id} #{pane_width} columns #{?#{==:#{@fleet},left},left,brain}#{?pane_active, (keyboard),}' ;;
  screen) outer capture-pane -p -t rig ;;
  shot)
    outer capture-pane -e -p -t rig > "$RIG/out/$2.ansi"
    node "$RIG/shot.mjs" "$RIG/out/$2.ansi" "$RIG/out/$2.png" "${3:-$2}"
    ;;
  stop)
    split kill-server 2>/dev/null
    "$RIG/attach-rig.sh" stop
    while read -r id; do
      # Only an id this script started, and only while it still carries a test- name.
      if "$CLAUDE" agents --json --all < /dev/null | jq -e --arg id "$id" 'any(.[]; .id == $id and (.name | startswith("test-left-")))' > /dev/null; then
        "$CLAUDE" stop "$id" < /dev/null; "$CLAUDE" rm "$id" < /dev/null
      fi
    done < "$RIG/out/split-ids" 2>/dev/null
    rm -f "$RIG/out/split-ids"
    if [ -f "$RIG/out/store.bak" ]; then mv "$RIG/out/store.bak" "$STORE"; fi
    ;;
  *) sed -n '2,12p' "$0" ;;
esac
