// What must never reach a card, digest or notification (SPEC §6.3): secrets, plus PHI-shaped values.
// Pure: no engine calls. Requester names ("Kim"), REDCap PIDs ("PID 279") and tickets ("REDCAP-1234") are fine.
import { findSecrets } from './secrets'

type Rule = { kind: string; pattern: RegExp; accept?: (match: string) => boolean }

// Epoch seconds (10 digits from 1…) are times, not identifiers.
const isEpochSeconds = (digits: string): boolean => /^1\d{9}$/.test(digits)

const PHI_RULES: readonly Rule[] = [
  { kind: 'ssn', pattern: /\b\d{3}-\d{2}-\d{4}\b/g },
  { kind: 'email', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'phone', pattern: /(?:\+1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g },
  { kind: 'dob', pattern: /\b(?:DOB|D\.O\.B\.?|date of birth|birth ?date|born on)\b/gi },
  { kind: 'mrn', pattern: /\b(?:MRN|medical record(?: number)?)\b/gi },
  // A bare run of 7 to 10 digits reads as a record id, MRN or phone number. Longer runs (epoch ms, ids) pass.
  { kind: 'long-number', pattern: /(?<![\d.:-])\d{7,10}(?![\d.:-])/g, accept: d => !isEpochSeconds(d) },
]

/** The kinds of sensitive value found in `text`, each once, in a fixed order. Empty when clean. */
export function findSensitive(text: string): string[] {
  const kinds = new Set<string>(findSecrets(text).map(f => f.kind))
  for (const rule of PHI_RULES) {
    for (const m of text.matchAll(rule.pattern)) {
      if (rule.accept === undefined || rule.accept(m[0])) kinds.add(rule.kind)
    }
  }
  return [...kinds]
}

export const HIDDEN = '(hidden: may hold PHI or a secret)'

/** `text` when clean, else the neutral placeholder: the text itself never passes. */
export const safeOrHidden = (text: string): string => (findSensitive(text).length === 0 ? text : HIDDEN)
