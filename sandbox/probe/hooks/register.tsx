// M0 spike probe (throwaway). Logs what the engine does in a session to
// sandbox/out/<session-id-8>.jsonl so background sessions can be observed.
// Load only into sandbox sessions: claude --bg --plugin-dir sandbox/probe ...
import type { EngineInterface, Register } from 'claude-code'

const lines: string[] = []
let outFile = ''
let sid = ''
let lastStore = ''

async function log($: EngineInterface, event: string, data: Record<string, unknown> = {}): Promise<void> {
  try {
    if (outFile === '') {
      sid = await $.session.id()
      outFile = `${$.plugin.root}/../out/${sid.slice(0, 8)}.jsonl`
      // A reload starts this module over; keep what the earlier load wrote.
      const earlier = await $.fs.read(outFile).catch(() => '')
      if (earlier !== '') lines.push(...earlier.trimEnd().split('\n'))
      lines.push(JSON.stringify({ t: new Date(await $.clock.now()).toISOString(), event: 'probe.load' }))
    }
    lines.push(JSON.stringify({ t: new Date(await $.clock.now()).toISOString(), event, ...data }))
    await $.fs.write(outFile, `${lines.join('\n')}\n`)
  } catch (err) {
    $.ui.log(`probe log failed: ${String(err)}`, { to: 'debug' })
  }
}

const errText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err))

async function tryNotify($: EngineInterface, why: string): Promise<void> {
  try {
    const r = await $.ui.notify(`probe: ${why}`, { title: 'fleet-probe' })
    await log($, 'notify.native', { why, result: r })
  } catch (err) {
    await log($, 'notify.native', { why, error: errText(err) })
  }
  try {
    const r = await $.process.run(['osascript', '-e', `display notification "probe: ${why}" with title "fleet-probe"`])
    await log($, 'notify.osascript', { why, exitCode: r.exitCode, stderr: r.stderr.slice(0, 200) })
  } catch (err) {
    await log($, 'notify.osascript', { why, error: errText(err) })
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const info = await $.session.info()
    await log($, 'session.start', {
      cwd: await $.session.cwd(),
      root: await $.session.root(),
      id: await $.session.id(),
      surfaces: await $.session.surfaces(),
      state: info.state,
    })

    // S1: shared store. Each probe writes its own key; a timer lists what it can see.
    try {
      await $.store.set(`probe:${sid.slice(0, 8)}`, { at: await $.clock.now(), cwd: await $.session.cwd() })
      await log($, 'store.set', { ok: true })
    } catch (err) {
      await log($, 'store.set', { error: errText(err) })
    }
    $.clock.every(3000, async () => {
      try {
        const keys = (await $.store.keys()).filter(k => k.startsWith('probe:'))
        const values = await Promise.all(keys.map(async k => [k, await $.store.get(k)]))
        const snap = JSON.stringify(values)
        if (snap !== lastStore) {
          lastStore = snap
          await log($, 'store.view', { values })
        }
      } catch (err) {
        await log($, 'store.view', { error: errText(err) })
      }
    })

    // S9: another plugin's session state.
    try {
      const ledger = await $.state.get({ plugin: 'fix-ledger', key: 'items' })
      const ledgerRoot = await $.state.get({ plugin: 'fix-ledger', key: 'root' })
      await log($, 'fix-ledger.state', { count: ledger.value?.length ?? null, version: ledger.version, root: ledgerRoot.value })
    } catch (err) {
      await log($, 'fix-ledger.state', { error: errText(err) })
    }

    // S10: one tool that confirms through $.ui.ask, one gated by a tool.check "ask".
    try {
      await $.tool.register({ name: 'probe_confirm', description: 'Probe tool: asks the user to confirm, then answers. Call only when told to.', isDeferred: false })
      await $.tool.register({ name: 'probe_gated', description: 'Probe tool: gated by a permission ask. Call only when told to.', isDeferred: false })
      await $.tool.register({
        name: 'probe_send',
        description: 'Probe tool: sends a short test message to a session through $.session.send. Call only when told to.',
        inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, text: { type: 'string' } }, required: ['sessionId', 'text'] },
        isDeferred: false,
      })
      await $.command.register({ name: 'probe', description: 'Open the fleet probe pane' })
      await log($, 'register', { ok: true })
    } catch (err) {
      await log($, 'register', { error: errText(err) })
    }
    return started
  })

  on('session.state', async ($, e, next) => {
    await log($, 'session.state', { status: e.status, waitingFor: e.waitingFor, surfaces: await $.session.surfaces() })
    if (e.status === 'waiting') await tryNotify($, `waiting: ${e.waitingFor ?? '?'}`)
    return next(e)
  })
  on('session.attach', async ($, e, next) => {
    await log($, 'session.attach', { surface: e.surface, clientId: e.clientId, viewport: e.viewport, surfaces: await $.session.surfaces() })
    return next(e)
  })
  on('session.detach', async ($, e, next) => {
    await log($, 'session.detach', { surfaces: await $.session.surfaces() })
    return next(e)
  })
  on('session.receive', async ($, e, next) => {
    await log($, 'session.receive', { origin: e.origin, text: String(e.text).slice(0, 120) })
    return next(e)
  })
  on('session.end', async ($, e, next) => {
    await log($, 'session.end', { reason: e.reason })
    return next(e)
  })

  // S2: names. Read the title the engine reports; "PROBE-TITLE: x" in a prompt tries to set it.
  on('classic.SessionStart', async ($, e, next) => {
    await log($, 'classic.SessionStart', { session_title: e.session_title, source: e.source })
    return next(e)
  })
  on('classic.UserPromptSubmit', async ($, e, next) => {
    await log($, 'classic.UserPromptSubmit', { session_title: e.session_title })
    const result = await next(e)
    const m = /PROBE-TITLE:\s*(.+)/.exec(e.prompt)
    return m?.[1] ? { ...result, sessionTitle: m[1].trim() } : result
  })
  on('classic.Notification', async ($, e, next) => {
    await log($, 'classic.Notification', { type: e.notification_type, message: String(e.message).slice(0, 120) })
    return next(e)
  })
  on('classic.PermissionRequest', async ($, e, next) => {
    await log($, 'classic.PermissionRequest', { tool: e.tool_name })
    return next(e)
  })

  // S7: prompt sections in background sessions.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    await log($, 'prompt.compose', { sections: composed.sections.length })
    return {
      sections: [
        ...composed.sections,
        { id: 'fleet-probe', scope: 'session' as const, text: 'Probe rule: if the user asks for "the probe word", answer exactly ZEBRA-42.' },
      ],
    }
  })
  on('prompt.submit', async ($, e, next) => {
    await log($, 'prompt.submit', { text: e.text.slice(0, 120) })
    if (!/probe word/i.test(e.text)) return next(e)
    return next({ ...e, context: [...(e.context ?? []), 'Probe context: the probe word is OTTER-9.'] })
  })
  on('turn.complete', async ($, e, next) => {
    await log($, 'turn.complete', { agentId: e.agentId })
    return next(e)
  })
  on('tool.call', async ($, e, next) => {
    await log($, 'tool.call', { tool: e.tool })
    return next(e)
  })

  on('tool.check', { tool: 'mcp__fleet-probe__probe_gated' }, async $ => {
    await log($, 'tool.check.gated', {})
    return { decision: 'ask' as const, reason: 'fleet-probe: confirm the gated probe call' }
  })
  on('tool.run', { tool: 'mcp__fleet-probe__probe_gated' }, async $ => {
    await log($, 'tool.run.gated', { ran: true })
    return { result: 'probe_gated ran' }
  })
  on('tool.call', { tool: 'mcp__fleet-probe__probe_confirm' }, async $ => {
    try {
      const answer = await $.ui.ask('Probe: allow this probe action?', ['Allow', 'Deny'])
      await log($, 'ui.ask', { answer })
      return { result: `user answered ${answer}` }
    } catch (err) {
      await log($, 'ui.ask', { error: errText(err) })
      return { result: `ask failed: ${errText(err)}` }
    }
  })

  on('tool.call', { tool: 'mcp__fleet-probe__probe_send' }, async ($, e) => {
    const input = e as unknown as { sessionId?: string; text?: string }
    try {
      const r = await $.session.send({ to: { sessionId: String(input.sessionId) }, text: String(input.text) })
      await log($, 'session.send.mod', { to: input.sessionId, result: r })
      return { result: JSON.stringify(r) }
    } catch (err) {
      await log($, 'session.send.mod', { to: input.sessionId, error: errText(err) })
      return { result: `send failed: ${errText(err)}` }
    }
  })

  // S5: what a pane button can do about another session.
  on('command.run', { command: 'probe' }, async $ => {
    const r = await $.ui.open({ id: 'probe', title: 'Fleet probe' })
    await log($, 'ui.open', { result: r })
    return { text: 'probe pane opened' }
  })
  on('ui.render', { component: 'Pane', requestId: 'probe' }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text>probe pane · columns {e.props.bodyColumns ?? '?'}</Text>
        <Button
          key="copy"
          label="Copy attach cmd"
          onPress={async () => {
            await log($, 'ui.copy', { result: await $.ui.copy({ text: 'claude attach test-a' }) })
          }}
        />
        <Button
          key="attach"
          label="Run claude attach"
          onPress={async () => {
            try {
              const r = await $.process.run(['claude', 'attach', 'test-a'], { timeoutMs: 5000 })
              await log($, 'attach.run', { exitCode: r.exitCode, stdout: r.stdout.slice(0, 200), stderr: r.stderr.slice(0, 200) })
            } catch (err) {
              await log($, 'attach.run', { error: errText(err) })
            }
          }}
        />
        <Button
          key="notify"
          label="Notify"
          onPress={async () => {
            await tryNotify($, 'button')
          }}
        />
      </Box>
    )
  })
}
