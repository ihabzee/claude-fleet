#!/bin/sh
# Pane rig: the settings of a session the rig starts, as JSON. Its folders named here (bin, clip) come first on that
# session's PATH. In the settings, not in the environment `claude --bg` gets: a session that is stopped and resumed keeps
# its settings only, and then the rig brain would list the person's real fleet, and a copy would reach their clipboard.
#   settings.sh <folder…>     # TUI=default: the layout without the full screen; THEME=light; empty: the person's own
RIG="$(cd "$(dirname "$0")" && pwd)"
path=$PATH
for dir in clip bin; do case " $* " in *" $dir "*) path="$RIG/$dir:$path" ;; esac; done
jq -cn --arg path "$path" --arg tui "${TUI-fullscreen}" --arg theme "${THEME-dark}" \
  '{ enabledPlugins: { "fleet@claude-fleet": false }, tui: $tui, theme: $theme, env: { PATH: $path } } | with_entries(select(.value != ""))'
