#!/bin/sh
# Pane rig: a throwaway brain (named test-pane-rig) in a private tmux server, showing the fake fleet that
# make-fleet.mjs writes. See docs/TESTING.md "Pane rig".
#   rig.sh start [light] [fullscreen]           # starts the rig brain (fleet loaded from this checkout)
#   rig.sh shot <cols> <rows> <name> [title]    # resizes, waits a refresh, writes out/<name>.ansi and .png
#   rig.sh keys <tmux keys…>                    # e.g. rig.sh keys "/fleet" Enter
#   rig.sh stop
# The PNG needs PLAYWRIGHT=<path to a playwright package>; LIGHT=1 for a light-theme shot.
RIG="$(cd "$(dirname "$0")" && pwd)"
# PLUGIN=<a plugins/fleet folder> runs another copy (e.g. main, for before shots).
PLUGIN="${PLUGIN:-$(cd "$RIG/../../plugins/fleet" && pwd)}"
T="tmux -L panerig"
case "$1" in
  start)
    # Options, any order: light (theme), fullscreen (the renderer with the dock and mouse clicks). Passed with
    # --settings for this session only: `/tui fullscreen` inside it would write the user's settings.json.
    THEME=""
    for opt in "$2" "$3"; do
      [ "$opt" = "light" ] && THEME="$THEME,\"theme\":\"light\""
      [ "$opt" = "fullscreen" ] && THEME="$THEME,\"tui\":\"fullscreen\""
    done
    # Started from inside a Claude session, the server would hand the rig that session's id, name and messaging
    # socket (CLAUDE_CODE_*): the rig then shows up under the caller's name. Start it clean.
    env -u CLAUDECODE -u CLAUDE_PID -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_CHILD_SESSION \
      -u CLAUDE_CODE_MESSAGING_SOCKET -u CLAUDE_CODE_MESSAGING_TOKEN -u CLAUDE_CODE_ENTRYPOINT \
      -u CLAUDE_CODE_SESSION_ATTENDED -u CLAUDE_CODE_CHILD_NOTES_DIR -u CLAUDE_JOB_DIR \
      $T new-session -d -s rig -x 200 -y 60 -c "$RIG/brain"
    $T send-keys -t rig "PATH=$RIG/bin:\$PATH $HOME/.local/bin/claude -n test-pane-rig --model haiku --plugin-dir $PLUGIN --settings '{\"enabledPlugins\":{\"fleet@claude-fleet\":false}$THEME}'" Enter
    ;;
  shot)
    $T resize-window -t rig -x "$2" -y "$3"
    sleep 7
    # -N keeps blank cells painted with a background colour (without it the row bands look ragged: docs/ux).
    $T capture-pane -e -p -N -t rig > "$RIG/out/$4.ansi"
    node "$RIG/shot.mjs" "$RIG/out/$4.ansi" "$RIG/out/$4.png" "${5:-$4}"
    ;;
  keys) shift; $T send-keys -t rig "$@" ;;
  # Where text first shows in the pane (the dock or inline frame: after a │), as "<row> <col>", 1-based cells.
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
  # A left click at <col> <row> (fullscreen only: the classic renderer turns no mouse reporting on).
  click)
    $T send-keys -t rig -l "$(printf '\033[<0;%d;%dM' "$2" "$3")"
    $T send-keys -t rig -l "$(printf '\033[<0;%d;%dm' "$2" "$3")"
    sleep 1.5
    ;;
  stop) $T send-keys -t rig C-c; sleep 1; $T send-keys -t rig C-c; sleep 2; $T kill-server ;;
esac
