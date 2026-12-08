// The brain's policy layer (SPEC §6): every fleet action is decided here. Pure: no engine calls.
// Read policy.json at each decision; a missing or invalid policy confirms everything, never runs anything by itself.

export const ACTIONS = ['start', 'send', 'handoff', 'rename', 'stop', 'migrate'] as const
export type Action = (typeof ACTIONS)[number]
export type Verdict = 'confirm' | 'auto' | 'deny'

export type Policy = {
  mode: 'dispatcher' | 'orchestrator'
  actions: Partial<Record<Action, Verdict>>
  /** Action names and the word `prod`: always confirmed, whatever `actions` or `mode` say. */
  alwaysConfirm: string[]
  /** Regular expressions (case-insensitive) that mark a target or payload as production. */
  prodPatterns: string[]
  /** When set, only sessions whose name matches may be acted on (the sandbox brain uses `^test-`). */
  targetPattern?: string
}

export type Decision = { verdict: Verdict; isProd: boolean; reason: string }

const VERDICTS = new Set<string>(['confirm', 'auto', 'deny'])

const compiles = (pattern: string): boolean => {
  try {
    new RegExp(pattern, 'i')
    return true
  } catch {
    return false
  }
}

/** policy.json text → a Policy, or a string saying what is wrong with it. */
export function parsePolicy(text: string): Policy | string {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return 'policy.json is not valid JSON'
  }
  if (typeof raw !== 'object' || raw === null) return 'policy.json must be an object'
  const p = raw as Record<string, unknown>
  if (p['mode'] !== 'dispatcher' && p['mode'] !== 'orchestrator') return 'mode must be dispatcher or orchestrator'
  const actions = p['actions']
  if (typeof actions !== 'object' || actions === null) return 'actions must be an object'
  for (const [name, verdict] of Object.entries(actions)) {
    if (!(ACTIONS as readonly string[]).includes(name)) return `unknown action: ${name}`
    if (typeof verdict !== 'string' || !VERDICTS.has(verdict)) return `action ${name}: verdict must be confirm, auto or deny`
  }
  const strings = (key: string): string[] | null => {
    const v = p[key]
    return Array.isArray(v) && v.every(s => typeof s === 'string') ? (v as string[]) : null
  }
  const alwaysConfirm = strings('alwaysConfirm')
  const prodPatterns = strings('prodPatterns')
  if (alwaysConfirm === null) return 'alwaysConfirm must be a list of strings'
  if (prodPatterns === null) return 'prodPatterns must be a list of strings'
  const bad = prodPatterns.find(s => !compiles(s))
  if (bad !== undefined) return `prodPatterns: not a valid pattern: ${bad}`
  const targetPattern = p['targetPattern']
  if (targetPattern !== undefined && (typeof targetPattern !== 'string' || !compiles(targetPattern))) {
    return 'targetPattern must be a valid pattern'
  }
  return {
    mode: p['mode'] as Policy['mode'],
    actions: actions as Policy['actions'],
    alwaysConfirm,
    prodPatterns,
    ...(typeof targetPattern === 'string' ? { targetPattern } : {}),
  }
}

export const isProd = (policy: Policy, texts: readonly string[]): boolean =>
  policy.prodPatterns.some(pattern => texts.some(t => new RegExp(pattern, 'i').test(t)))

/**
 * Decide one action. `policy` is a parse result: a string (missing or invalid) confirms everything.
 * Order: target outside `targetPattern` → deny; the action's verdict (confirm when unset); `alwaysConfirm`
 * (the action, or `prod` for a production target/payload) turns `auto` into `confirm`, in any mode.
 */
export function decide(
  policy: Policy | string,
  action: Action,
  target: { name: string; payload: string },
): Decision {
  if (typeof policy === 'string') {
    return { verdict: 'confirm', isProd: false, reason: `${policy}: every action is confirmed` }
  }
  if (policy.targetPattern !== undefined && !new RegExp(policy.targetPattern, 'i').test(target.name)) {
    return { verdict: 'deny', isProd: false, reason: `"${target.name}" is outside targetPattern ${policy.targetPattern}` }
  }
  const prod = isProd(policy, [target.name, target.payload])
  const verdict = policy.actions[action] ?? 'confirm'
  if (verdict === 'deny') return { verdict, isProd: prod, reason: `policy denies ${action}` }
  if (policy.alwaysConfirm.includes(action)) return { verdict: 'confirm', isProd: prod, reason: `${action} is always confirmed` }
  if (prod && policy.alwaysConfirm.includes('prod')) return { verdict: 'confirm', isProd: prod, reason: 'production is always confirmed' }
  return { verdict, isProd: prod, reason: verdict === 'auto' ? `policy allows ${action}` : `policy confirms ${action}` }
}

/** FNV-1a, 64 bit over UTF-16 code units, hex: the audit log records this, never the payload text. */
export function payloadHash(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return hash.toString(16).padStart(16, '0')
}

export type Outcome = 'approved' | 'declined' | 'auto' | 'denied' | 'failed'

export type AuditEntry = {
  t: string
  action: Action
  target: string
  payloadHash: string
  verdict: Verdict
  isProd: boolean
  outcome: Outcome
  by: 'user' | 'policy'
  detail?: string
}
