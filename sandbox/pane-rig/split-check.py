#!/usr/bin/env python3
"""Pane rig, split: the main presses in the running rig (`split-rig.sh start 186 46`), with real mouse clicks. Each is
checked against what tmux says is on the left, not against what the pane says. About 25 s, and no model call."""
import os
import re
import subprocess
import sys
import time

RIG = os.path.dirname(os.path.abspath(__file__))
try:
    BRAIN = open(f'{RIG}/out/attach-rig-id').read().strip()
except FileNotFoundError:
    sys.exit('no rig is running: ./split-rig.sh start 186 46')
OUTER = ['tmux', '-L', 'attachrig']
SPLIT = ['tmux', '-L', f'fleet-{BRAIN}']
failed = 0


def run(*argv):
    return subprocess.run(argv, capture_output=True, text=True).stdout


def screen():
    return run(*OUTER, 'capture-pane', '-p', '-t', 'rig').split('\n')


def shows(text):
    return any(text in line for line in screen())


def offer():
    """The line under the docked list's header, once it is on the screen."""
    line = re.search(r'Click a session to open it on the left|Sessions open here when[^│]*', '\n'.join(screen()))
    return line and line.group().strip()


def left():
    """The session on the left, and whether it has the keyboard; None without one."""
    for line in run(*SPLIT, 'list-panes', '-F', '#{@fleet}|#{@title}|#{pane_active}').split('\n'):
        mark, title, active = (line.split('|') + ['', ''])[:3]
        if mark == 'left':
            return title, active == '1'
    return None


def click(text, right=True):
    """Clicks the first line that holds the text; `right`: only past the border, where the list is."""
    lines = screen()
    edge = next((line.find('│') for line in lines if '│' in line), 0) if right else 0
    for row, line in enumerate(lines, 1):
        col = line.rfind(text)
        if col >= max(0, edge):
            for end in 'Mm':
                run(*OUTER, 'send-keys', '-t', 'rig', '-l', f'\033[<0;{col + 2};{row}{end}')
                time.sleep(0.04)
            return
    sys.exit(f'not on the screen: {text}\n' + '\n'.join(lines))


def until(look, wanted, seconds=4):
    """What `look` answers once that is wanted (a value, or a test of it), or its last answer after the wait."""
    end = time.time() + seconds
    while True:
        got = look()
        if (wanted(got) if callable(wanted) else got == wanted) or time.time() > end:
            return got
        time.sleep(0.05)


def check(what, look, wanted=True):
    global failed
    got = until(look, wanted)
    ok = wanted(got) if callable(wanted) else got == wanted
    failed += not ok
    print(f'ok   {what}' if ok else f'FAIL {what}\n       got {got!r}', flush=True)


def settle():
    time.sleep(0.75)  # a press that moves the layout makes the next 600 ms deaf (a double click)


REPORT, QUESTION = ('test-left-report', True), ('test-left-question', True)
OFFER = 'Click a session to open it on the left'

click(REPORT[0])
check('a click opens it on the left, with the keyboard', left, REPORT)
check('the whole list takes the right side', lambda: shows('[ Back to the brain ]') and shows('Ask the brain'))
settle()
click('[ Next question')
check('Next question opens another one', left, lambda now: now is not None and now[0] != REPORT[0] and now[1])
settle()
click(QUESTION[0])
check('another row takes the same side', left, QUESTION)
settle()
click('Kim request')
check('a session with a window of its own only gets selected', lambda: shows('It runs in') or shows('a window of its own'))
check('and the left side stays', lambda: left()[0], QUESTION[0])
click('Ask the brain')
check('Ask the brain: its chat, with a strip under it', lambda: shows('[ Fleet list ]') and shows('[ Close left side ]'))
settle()
click('[ Fleet list ]')
check('Fleet list: the list again', lambda: shows('[ Back to the brain ]'))
settle()
click('✕')
check('✕ closes the left side', left, None)
check('and the list docks beside the chat', lambda: shows(OFFER))
settle()
click('[ Next question')
check('Next question from the docked list', left, lambda now: now is not None and now[1])
settle()
click('[ Back to the brain ]')
check('Back to the brain closes the left side', left, None)
settle()
click(REPORT[0])
until(left, REPORT)
settle()
run(*OUTER, 'send-keys', '-t', 'rig', 'C-z')
check('Ctrl+Z on the left closes that side only', lambda: (left(), shows(OFFER)), (None, True))
settle()

run(*OUTER, 'resize-window', '-t', 'rig', '-x', '78', '-y', '46')
until(lambda: shows('↓'), True)
settle()
click(REPORT[0], right=False)
check('78 columns: a click says to widen the window', lambda: shows('Too narrow to open it here'))
check('and opens nothing', left, None)
run(*OUTER, 'resize-window', '-t', 'rig', '-x', '186', '-y', '46')
check('wide again: a click is offered', lambda: shows(OFFER))

# Closed for longer than the pane takes to look again, then opened: what it offers must be right in the first picture.
for server in (SPLIT, OUTER):
    run(*server, 'kill-server')
time.sleep(6)
subprocess.Popen([f'{RIG}/split-rig.sh', 'open', '186', '46'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
first = until(offer, lambda line: line is not None, 8)
check('opened again: the first picture offers the left side', lambda: first, OFFER)

print('all good' if failed == 0 else f'{failed} failed')
sys.exit(failed > 0)
