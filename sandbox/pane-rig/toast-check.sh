#!/bin/sh
# Pane rig: press Read on the selected (fake, attach-refused) Review item and capture the "can't open" toast.
#   toast-check.sh <name>      # writes out/<name>.ansi and prints the toast box's lines
RIG="$(cd "$(dirname "$0")" && pwd)"
set -- "$1" $("$RIG/rig.sh" find "[ Read ]")
"$RIG/rig.sh" click $(($3 + 3)) "$2"
sleep 0.8
tmux -L panerig capture-pane -e -p -t rig > "$RIG/out/$1.ansi"
sed 's/\x1b\[[0-9;]*m//g' "$RIG/out/$1.ansi" | grep -B1 -A4 "Couldn't open" | grep -o '[╭│╰][^│╮╯]*[│╮╯]' | head -6
