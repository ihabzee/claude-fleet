#!/usr/bin/env bash
# claude-fleet installer (SPEC §7, M6). Asks before every step; --dry-run only prints the plan.
# Steps: marketplace + plugin (user-wide), ~/claude-brain from brain-template, trust, the brain session,
# the `brain` alias, the CLAUDE.md carve-out, the MODS.md pointer.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRAIN="${FLEET_BRAIN_HOME:-$HOME/claude-brain}"
ZSHRC="$HOME/.zshrc"
GLOBAL_MD="$HOME/.claude/CLAUDE.md"
MODS_MD="$HOME/.claude/mods/MODS.md"
DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

CARVE_OUT_MARK='<!-- claude-fleet carve-out -->'
CARVE_OUT="$CARVE_OUT_MARK
* The fleet brain session (\`~/claude-brain\`) may start, message, hand off to and stop peer Claude sessions within
  \`~/claude-brain/policy.json\`; each action needs my confirmation unless that policy says otherwise. This is not
  subagent use. Peer sessions still follow the no-subagent rule."
# The launcher opens the brain in a window of its own, where a click opens a session on the left (scripts/brain).
ALIAS_LINE="brain() { \"$REPO/scripts/brain\" \"\$@\"; }  # claude-fleet"
MODS_LINE="- claude-fleet (fleet mod + brain) lives in its own repo: $REPO (see its README)."

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# ask "question" → 0 on yes. In a dry run, prints the step and answers no.
ask() {
  if [[ $DRY_RUN -eq 1 ]]; then
    printf '  [dry run] would ask: %s\n' "$1"
    return 1
  fi
  local reply
  read -r -p "  $1 [y/N] " reply
  [[ "$reply" =~ ^[Yy]$ ]]
}

command -v claude >/dev/null || { echo "claude is not on PATH; install Claude Code first." >&2; exit 1; }
command -v jq >/dev/null || { echo "jq is needed (brew install jq)." >&2; exit 1; }

say "1. Plugin: add $REPO as the 'claude-fleet' marketplace and install fleet for every session"
if claude plugin list 2>/dev/null | grep -q 'fleet@claude-fleet'; then
  echo "  already installed"
elif ask "Install fleet@claude-fleet user-wide? (Every session then keeps a card; nothing leaves this machine.)"; then
  claude plugin marketplace add "$REPO" </dev/null
  claude plugin install fleet@claude-fleet </dev/null
  echo "  installed. Running sessions pick it up after /reload-plugins or a restart."
fi

say "2. Brain folder: $BRAIN"
if [[ -e "$BRAIN/.fleet-brain" ]]; then
  echo "  exists; policy.json, log/ and handoffs/ are left as they are"
elif ask "Create $BRAIN from brain-template (CLAUDE.md is a link to the repo copy)?"; then
  mkdir -p "$BRAIN/log" "$BRAIN/handoffs"
  cp "$REPO/brain-template/.fleet-brain" "$BRAIN/.fleet-brain"
  [[ -e "$BRAIN/policy.json" ]] || cp "$REPO/brain-template/policy.json" "$BRAIN/policy.json"
  ln -sfn "$REPO/brain-template/CLAUDE.md" "$BRAIN/CLAUDE.md"
  echo "  created"
fi

say "3. Trust: background sessions refuse an untrusted folder (DECISIONS S11)"
if jq -e --arg p "$BRAIN" '.projects[$p].hasTrustDialogAccepted == true' "$HOME/.claude.json" >/dev/null 2>&1; then
  echo "  $BRAIN is trusted"
else
  echo "  Open it once and accept the trust prompt, then /exit:"
  echo "    cd $BRAIN && claude"
  [[ $DRY_RUN -eq 1 ]] || read -r -p "  Press Enter when done (or Ctrl+C to stop here). " _
fi

say "4. The brain: a long-lived background session named 'brain'"
if claude agents --json --all 2>/dev/null | jq -e '.[] | select(.name == "brain" and .kind == "background")' >/dev/null; then
  echo "  already exists (it may be stopped when idle; attaching resumes it)"
elif ask "Start the brain now (claude --bg --name brain in $BRAIN)?"; then
  (cd "$BRAIN" && claude --bg --name brain "You are the fleet brain. Call fleet_list and show me the digest." </dev/null)  # no stdin: claude --bg takes piped stdin as a prompt
fi

say "5. Shell command: brain → the brain's window ($REPO/scripts/brain)"
if grep -qxF "$ALIAS_LINE" "$ZSHRC" 2>/dev/null; then
  echo "  already in $ZSHRC"
elif grep -q '^brain() { .*# claude-fleet$' "$ZSHRC" 2>/dev/null; then # an older line of this installer
  if ask "Replace the older brain function in $ZSHRC (a copy of the file is kept beside it)?"; then
    backup="$ZSHRC.before-fleet-$(date +%Y%m%d%H%M%S)"
    cp -p "$ZSHRC" "$backup"
    # Written into the file that is there: a link stays a link, and its mode stays.
    LINE="$ALIAS_LINE" awk '/^brain\(\) \{ .*# claude-fleet$/ { if (!done) print ENVIRON["LINE"]; done = 1; next } { print }' "$backup" >"$ZSHRC"
    echo "  replaced (before: $backup); open a new shell or: source $ZSHRC"
  fi
elif ask "Append the brain function to $ZSHRC?"; then
  printf '\n%s\n' "$ALIAS_LINE" >>"$ZSHRC"
  echo "  added; open a new shell or: source $ZSHRC"
fi
case "$(tmux -V 2>/dev/null)" in # as scripts/brain asks
  "" | "tmux "[012].* | "tmux 3."[012] | "tmux 3."[012][a-z]*)
    echo "  Without tmux 3.3 or later brain still opens, but no session can open on its left: brew install tmux" ;;
esac

say "6. Global CLAUDE.md carve-out (SPEC §6.4): the brain's peer sessions are not subagents"
printf '%s\n' "$CARVE_OUT" | sed 's/^/    /'
if grep -qF "$CARVE_OUT_MARK" "$GLOBAL_MD" 2>/dev/null; then
  echo "  already in $GLOBAL_MD"
elif ask "Append this to $GLOBAL_MD?"; then
  printf '\n%s\n' "$CARVE_OUT" >>"$GLOBAL_MD"
  echo "  added"
fi

say "7. Pointer in $MODS_MD"
if grep -qF 'claude-fleet' "$MODS_MD" 2>/dev/null; then
  echo "  already there"
elif [[ -e "$MODS_MD" ]] && ask "Add one line pointing to this repo?"; then
  printf '\n%s\n' "$MODS_LINE" >>"$MODS_MD"
  echo "  added"
fi

say "Done. Open the brain with: brain   (in a new shell)"
echo "Then /fleet for the pane, or ask: what needs me?"
