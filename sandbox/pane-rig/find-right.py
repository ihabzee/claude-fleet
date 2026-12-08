"""Pane rig: where text first shows in the focus view's right column (past `min_col`), as "<row> <col>", 1-based.
   python3 find-right.py "<text>" [min_col]"""
import subprocess
import sys

text = sys.argv[1]
min_col = int(sys.argv[2]) if len(sys.argv) > 2 else 100
out = subprocess.run(['tmux', '-L', 'panerig', 'capture-pane', '-p', '-t', 'rig'], capture_output=True, text=True).stdout
for n, line in enumerate(out.split('\n'), 1):
    j = line.find(text, min_col)
    if j >= 0:
        print(n, j + 1)
        break
