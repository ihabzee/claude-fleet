# claude-fleet — Testing

## Unit and integration tests

```
claude plugin validate plugins/fleet      # manifest, hooks, engine refusals, type warnings
claude plugin test plugins/fleet          # hooks/*.test.ts against the engine's test kit
```

- `hooks/card.test.ts` covers the pure modules: privacy patterns (and what must pass: names, PIDs, tickets, epoch
  times), self-report parsing, the fallback, needs-me transitions, banner rules and digest order.
- `hooks/register.test.ts` runs the hooks module with every engine call stubbed: the card written at start, a
  permission wait (one banner, tool name only), finished/error banners by kind, subagent turns ignored, PHI refused
  without being stored, the prompt reminder, `session.end` and `/clear`.

Type check: `npx -p typescript@5.6.3 tsc -p <tsconfig>`, with the tsconfig from the header of the engine's
`claude-code.d.ts`, kept outside the mod folder. Its `include` names that file plus `plugins/fleet/hooks` and `types`.
Imports between the mod's own files are extensionless (`'./card'`), because `claude plugin validate` type-checks
without `allowImportingTsExtensions`.

## E2E in the sandbox (throwaway sessions only)

Rules: sessions are named `test-*` and run in `sandbox/plain` (trusted through `~/claude-fleet`) or `sandbox/repo`
(its own git root: trust it once by hand). Stop and remove only ids you started, checking the name matches `test-*`.
Haiku keeps the cost low.

```
cd sandbox/plain
claude --bg -n test-e1 --model haiku --permission-mode default --plugin-dir ~/claude-fleet/plugins/fleet "<task>"
jq . ~/.claude/plugins/store/fleet_inline-*.json          # the cards (a --plugin-dir store; see DECISIONS S1)
claude agents --json | jq '.[] | select(.name|test("^test-"))'
claude stop <id>; claude rm <id>
```

### M1 run, 2026-12-07 (Haiku, 4 sessions)

| Session | Scenario | Card result |
| --- | --- | --- |
| test-e1 | Read-only `ls` (auto-allowed), then a peer message asking for `touch` | Self-reported title. After the message: `needsMe: permission (Bash)`, `agents --json` `blocked` |
| test-e2 | Auto mode, short writing task | Self-reported without being told (the reminder works), then `finished` |
| test-e3 | Prompt with "MRN 12345678" | Title and topic `(hidden: may hold PHI or a secret)`; the value is not in the store |
| test-e4 | Reply that is only a code block | Fallback state empty, not a code fence (fixed after test-e3 showed "```text") |
| all | `claude stop` + `claude rm` | Cards kept, `activity: ended`, `endedAt` set |

After the run, three rules changed under unit tests only: `finished` is set only for delegated work, `/clear` resets the
card even when the id stays the same, and `session.end` is written behind queued changes.

Not yet covered end to end: fleet in an **interactive** session, banner display (needs your eyes, DECISIONS S4),
`/clear` in a real session (does the id change?), a worktree session (S8).
