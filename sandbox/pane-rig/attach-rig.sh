#!/bin/sh
# Pane rig, attached: the person's setup. The rig brain runs as a BACKGROUND session (claude --bg) and is viewed with
# `claude attach` in a private tmux server (tmux -L attachrig). Same fake fleet, shim and policy as rig.sh.
# See docs/TESTING.md "Pane rig".
#   attach-rig.sh start                      # starts the background rig brain (one short Haiku turn) and attaches
#   attach-rig.sh shot <cols> <rows> <name> [title]
#   attach-rig.sh keys <tmux keys…> | find <text> | click <col> <row>
#   attach-rig.sh stop                       # detaches, then claude stop + rm of the rig brain (by its recorded id)
# PLUGIN=<a plugins/fleet folder> runs another copy (e.g. ~/claude-fleet/plugins/fleet, for before shots).
RIG="$(cd "$(dirname "$0")" && pwd)"
PLUGIN="${PLUGIN:-$(cd "$RIG/../../plugins/fleet" && pwd)}"
T="tmux -L attachrig"
CLEAN="env -u CLAUDECODE -u CLAUDE_PID -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_CHILD_SESSION -u CLAUDE_CODE_MESSAGING_SOCKET \
  -u CLAUDE_CODE_MESSAGING_TOKEN -u CLAUDE_CODE_ENTRYPOINT -u CLAUDE_CODE_SESSION_ATTENDED -u CLAUDE_CODE_CHILD_NOTES_DIR \
  -u CLAUDE_CODE_SESSION_KIND -u CLAUDE_JOB_DIR"
case "$1" in
  start)
    mkdir -p "$RIG/out"
    out=$(cd "$RIG/brain" && $CLEAN PATH="$RIG/bin:$PATH" "$HOME/.local/bin/claude" --bg -n test-pane-rig-bg --model haiku \
      --plugin-dir "$PLUGIN" --settings '{"enabledPlugins":{"fleet@claude-fleet":false},"tui":"fullscreen"}' \
      "Reply with the single word ready." < /dev/null 2>&1)
    id=$(printf '%s' "$out" | sed -n 's/.*backgrounded[^0-9a-f]*\([0-9a-f]\{8\}\).*/\1/p' | head -1)
    [ -n "$id" ] || { echo "did not start: $out" >&2; exit 1; }
    echo "$id" > "$RIG/out/attach-rig-id"
    sleep 8
    $CLEAN $T new-session -d -s rig -x 200 -y 60 -c "$RIG/brain" "$HOME/.local/bin/claude attach $id"
    echo "attached test-pane-rig-bg ($id)"
    ;;
  shot)
    $T resize-window -t rig -x "$2" -y "$3"
    sleep 7
    $T capture-pane -e -p -t rig > "$RIG/out/$4.ansi"
    node "$RIG/shot.mjs" "$RIG/out/$4.ansi" "$RIG/out/$4.png" "${5:-$4}"
    ;;
  keys) shift; $T send-keys -t rig "$@" ;;
  find)
    $T capture-pane -p -t rig | python3 -c '
import sys
s = sys.argv[1]
for n, line in enumerate(sys.stdin, 1):
    i = line.find("│")
    j = line.find(s, i) if i >= 0 else -1
    if j >= 0:
        print(n, j + 1)
        break' "$2"
    ;;
  click)
    $T send-keys -t rig -l "$(printf '\033[<0;%d;%dM' "$2" "$3")"
    $T send-keys -t rig -l "$(printf '\033[<0;%d;%dm' "$2" "$3")"
    sleep 1.5
    ;;
  stop)
    $T kill-server 2>/dev/null
    id=$(cat "$RIG/out/attach-rig-id" 2>/dev/null)
    # Only the id this script started, and only while it still carries the rig's name.
    if [ -n "$id" ] && "$HOME/.local/bin/claude" agents --json --all < /dev/null \
        | jq -e --arg id "$id" 'any(.[]; .id == $id and .name == "test-pane-rig-bg")' > /dev/null; then
      "$HOME/.local/bin/claude" stop "$id" < /dev/null; "$HOME/.local/bin/claude" rm "$id" < /dev/null
    fi
    rm -f "$RIG/out/attach-rig-id"
    ;;
esac
