// Secret detection ported verbatim from the secret-guard mod (~/.claude/mods/secret-guard/hooks/detect.ts),
// tested there against 393 real prompts. Pure: no engine calls.

export type Finding = { kind: string; start: number; end: number }

type Rule = { kind: string; pattern: RegExp; group?: number; accept?: (match: string) => boolean }

const hasLetterAndDigit = (s: string): boolean => /[A-Za-z]/.test(s) && /[0-9]/.test(s)

// Shell variables, masks, regex fragments and paths (`$VAR`, `***`, `.*/`, `PWD=/Users/...`) are not values.
const isPlaceholder = (s: string): boolean =>
  /^(\.|\/|~|<|x{4,}|your|changeme|example|redacted)/i.test(s) || /[*$]/.test(s)

// Ordered: specific vendor formats first, generic heuristics last.
const RULES: readonly Rule[] = [
  { kind: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g },
  { kind: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{60,255}\b/g },
  { kind: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { kind: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'slack-token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'slack-webhook', pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g },
  { kind: 'twilio-api-key', pattern: /\bSK[0-9a-f]{32}\b/g },
  // REDCap API tokens are 32 uppercase hex characters; super tokens are 64.
  { kind: 'redcap-api-token', pattern: /\b[0-9A-F]{64}\b|\b[0-9A-F]{32}\b/g, accept: hasLetterAndDigit },
  {
    kind: 'password-assignment',
    pattern: /\b(?:password|passwd|pwd|secret|api[_-]?key|auth[_-]?token|access[_-]?token)\b["']?\s*[=:]\s*["']?([^\s"',;]{8,})/gi,
    group: 1,
    accept: match => !isPlaceholder(match),
  },
]

const entropy = (s: string): number => {
  const counts = new Map<string, number>()
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) {
    const p = n / s.length
    bits -= p * Math.log2(p)
  }
  return bits
}

// A standalone random-looking string: mixed case plus digits, high entropy, not a path, URL, email or hex hash.
const looksRandom = (token: string): boolean =>
  /^[A-Za-z0-9_\-+=]{32,100}$/.test(token) &&
  /[a-z]/.test(token) &&
  /[A-Z]/.test(token) &&
  /[0-9]/.test(token) &&
  !/^[0-9a-fA-F_-]+$/.test(token) &&
  entropy(token) >= 4.2

const overlaps = (found: readonly Finding[], start: number, end: number): boolean =>
  found.some(f => start < f.end && end > f.start)

export function findSecrets(text: string): Finding[] {
  const found: Finding[] = []

  for (const rule of RULES) {
    for (const m of text.matchAll(rule.pattern)) {
      const value = rule.group === undefined ? m[0] : m[rule.group]
      if (value === undefined || m.index === undefined) continue
      if (rule.accept !== undefined && !rule.accept(value)) continue
      const start = m.index + m[0].lastIndexOf(value)
      const end = start + value.length
      if (!overlaps(found, start, end)) found.push({ kind: rule.kind, start, end })
    }
  }

  for (const m of text.matchAll(/[^\s"'`,;()[\]{}<>|]+/g)) {
    if (m.index === undefined) continue
    const token = m[0]
    // Paths, URLs, emails and CLI flags (`--target=...`) are not secrets on their own.
    if (/[/.:@]/.test(token) || token.startsWith('-')) continue
    if (!looksRandom(token)) continue
    const end = m.index + token.length
    if (!overlaps(found, m.index, end)) found.push({ kind: 'high-entropy-string', start: m.index, end })
  }

  return found.sort((a, b) => a.start - b.start)
}

export function redact(text: string, found: readonly Finding[]): string {
  let out = ''
  let at = 0
  for (const f of found) {
    out += text.slice(at, f.start) + `[REDACTED:${f.kind}]`
    at = f.end
  }
  return out + text.slice(at)
}

export const ALLOW_MARKER = '[allow-secret]'
