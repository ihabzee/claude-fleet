// The probe keeps no state of its own; it only reads fix-ledger's (spike S9).
export type ProbeNothing = never

declare module 'claude-code' {
  interface PluginState {
    'fix-ledger': { items: unknown[]; root: string }
  }
}
