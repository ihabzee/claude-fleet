#!/bin/sh
# Pane rig, split: PROTOTYPE of "a click shows the session itself on the left" (docs/decisions/session-on-the-left.md).
# An outer tmux (-L attachrig) plays the person's terminal window. In it runs the fleet split (-L fleet-left, session
# "fleet"), which starts as the attached rig brain alone; a click on a session makes fleet open it on the left.
# Set the made-up fleet up first, as for attach-rig.sh (docs/TESTING.md "Pane rig").
#   split-rig.sh start [cols rows]        # starts the rig brain (attach-rig.sh start) and opens it in the split
#   split-rig.sh open [cols rows]         # opens the running rig brain again, no restart
#   split-rig.sh click <text>             # a real mouse click on the first line that holds <text>
#   split-rig.sh panes | shot <name> [title] | stop
RIG="$(cd "$(dirname "$0")" && pwd)"
CLAUDE="$HOME/.local/bin/claude"
outer() { tmux -L attachrig "$@"; }
split() { tmux -L fleet-left "$@"; }
open_split() {
  id=$(cat "$RIG/out/attach-rig-id" 2>/dev/null)
  [ -n "$id" ] || { echo "no rig brain: run start" >&2; exit 1; }
  split kill-server 2>/dev/null
  outer kill-server 2>/dev/null
  # Opened from the brain's folder: from an untrusted one, the ← list asks "Trust this folder?" first.
  env -u TMUX -u CLAUDECODE tmux -L attachrig new-session -d -s rig -x "${1:-186}" -y "${2:-46}" -c "$RIG/brain" \
    "env -u TMUX tmux -L fleet-left -f '$RIG/fleet-left.conf' new-session -s fleet '$CLAUDE attach $id'"
  sleep 3
}
case "$1" in
  start) shift; "$RIG/attach-rig.sh" start && open_split "$@" ;;
  open) shift; open_split "$@" ;;
  click)
    pos=$(outer capture-pane -p -t rig | python3 -c '
import sys
for n, line in enumerate(sys.stdin, 1):
    i = line.rfind(sys.argv[1])
    if i >= 0:
        print(i + 2, n)
        break' "$2")
    [ -n "$pos" ] || { echo "not on the screen: $2" >&2; exit 1; }
    "$RIG/attach-rig.sh" click "${pos% *}" "${pos#* }"
    ;;
  panes) split list-panes -t fleet -F '#{pane_id} #{pane_width} columns #{?#{==:#{@fleet},left},left,brain}' ;;
  shot)
    outer capture-pane -e -p -t rig > "$RIG/out/$2.ansi"
    node "$RIG/shot.mjs" "$RIG/out/$2.ansi" "$RIG/out/$2.png" "${3:-$2}"
    ;;
  stop) split kill-server 2>/dev/null; "$RIG/attach-rig.sh" stop ;;
  *) sed -n '2,10p' "$0" ;;
esac
