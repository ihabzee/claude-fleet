// The brain's hooks: the fleet_* tools, the guard on direct session control, the pane, /fleet and the refresh timer.
// Each hook does nothing unless this session is the brain (brain.ts `detectBrain`).
import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Card, PaneRow } from '../types'
import { clip } from './card'
import {
  collectGarbage,
  detectBrain,
  digestText,
  fleetRows,
  handoffDeliver,
  handoffRequest,
  list,
  markSeen,
  migrateList,
  migrateRun,
  rename,
  send,
  start,
  stop,
  type Brain,
} from './brain'
import { paneHeader, paneRows, selfLine } from './fleet'
import { BAR_BORDER, BAR_CHROME, BUTTON_GAP, DISMISS, dockHint, FOCUS_GAP, FOCUS_HEADER_BUTTONS, PREVIEW_HEADING, PREVIEW_LABEL, SCROLL_MARKS, ensureVisible, focusLayout, itemHeight, listItems, maxOffset, previewLines, previewRows, scrollStep, windowCount, STOPPED_STYLE, disabledActions, HEADER_BUTTONS, REVIEW_HINT, STOP, STOP_GAP, WINDOW_NOTE, actionsFor, barLayout, barTail, barTitle, contentWidth, nextSelection, openHint, primaryAction, reachToast, resultLabel, rowHead, selectedRow, WANTED_COLUMNS, wantedRows, wrapText } from './pane'

export const PANE = 'fleet'
const rowsRef = { plugin: 'fleet', key: 'rows' } as const
const headerRef = { plugin: 'fleet', key: 'header' } as const
const groupRef = { plugin: 'fleet', key: 'group' } as const
const selectedRef = { plugin: 'fleet', key: 'selected' } as const
const selfRef = { plugin: 'fleet', key: 'self' } as const
const focusOffsetRef = { plugin: 'fleet', key: 'focusOffset' } as const

const DIGEST_AGAIN_MS = 10 * 60 * 1000
const GC_EVERY_MS = 10 * 60 * 1000

type ToolDef = { name: string; description: string; inputSchema: Record<string, unknown> }

const str = (description: string) => ({ type: 'string', description })

export const TOOLS: ToolDef[] = [
  {
    name: 'fleet_list',
    description: 'List every live Claude session with its card: the digest (who needs the person, who works, who idles) and a table of names, ids, kinds and folders. Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'fleet_send',
    description: 'Send a message or task to another session (exact name or id from fleet_list). The person confirms each send.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id'), text: str('The message') }, required: ['target', 'text'] },
  },
  {
    name: 'fleet_start',
    description:
      'Start a background session in a folder with a short title (its name) and a first prompt. If the folder already has a live session and is a git repo, it tells you to ask the person: share the folder, or a new worktree; call again with place. The person confirms.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: str('Absolute path or ~/…'),
        title: str('Session name, max 40 chars'),
        prompt: str('First prompt for the new session'),
        place: { type: 'string', enum: ['share', 'worktree'] },
      },
      required: ['folder', 'title', 'prompt'],
    },
  },
  {
    name: 'fleet_stop',
    description: 'Stop and remove a background session (its conversation stays on disk). Refuses when its worktree has work that would be lost. Always confirmed.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id') }, required: ['target'] },
  },
  {
    name: 'fleet_rename',
    description: 'Change the name the fleet shows for a session (its own name changes only if the person /renames inside it). Confirmed.',
    inputSchema: { type: 'object', properties: { target: str('Exact session name or id'), name: str('New name, max 40 chars') }, required: ['target', 'name'] },
  },
  {
    name: 'fleet_handoff',
    description:
      'Hand work from one session to another. action "request": ask the source session for a brief (it arrives here as a message). Show the brief to the person, let them edit and approve it, then action "deliver" with the brief and either target (a live session) or folder + title (a new one). Confirmed; saved to handoffs/.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['request', 'deliver'] },
        source: str('request: exact session name or id'),
        brief: str('deliver: the approved brief'),
        target: str('deliver: exact name or id of a live session'),
        folder: str('deliver: folder for a new session'),
        title: str('deliver: name for a new session'),
      },
      required: ['action'],
    },
  },
  {
    name: 'fleet_migrate',
    description:
      'Move interactive sessions (Terminal windows) to background sessions, history kept. action "list": each session with a proposed name, plus stale background sessions. Then per session: agree the name, the person closes its window, action "run" with sessionId and name. Confirmed.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['list', 'run'] }, sessionId: str('run: full session id from list'), name: str('run: the agreed name') },
      required: ['action'],
    },
  },
]

const toolName = (name: string): string => `mcp__fleet__${name}`
const TOOL_NAMES = new Set(TOOLS.map(t => toolName(t.name)))

/** Bash lines that would start, stop or remove sessions behind the policy layer's back. */
export const SESSION_CONTROL = /(^|[\s;&|(`$/])claude(?![\w.-])[^\n;&|]*?(\s--bg\b|\s--background\b|\s(stop|rm|respawn|kill)\b)/

let brain: Brain | null = null
/**
 * The focus view's list window as last drawn (item heights, rows it has, the session id of each row item, where it
 * starts), for `ui.scroll` and a row's press to move it; null while the pane is not in the focus view.
 */
let focusWin: { heights: number[]; avail: number; ids: (string | null)[]; offset: number } | null = null
/**
 * Whether the focus view's list window keeps the selected row in view as it draws: from a pick until the person
 * scrolls by hand (so a resize or a re-sort can't leave the selection out of sight, and a scroll isn't undone).
 */
let followSelection = true
let lastDigestAt = 0
let lastGcAt = 0

export const isBrain = (): boolean => brain !== null

async function refresh($: EngineInterface): Promise<void> {
  if (brain === null) return
  const rows = await fleetRows($, brain)
  const group = await read($, groupRef)
  const nowMs = await $.clock.now()
  const drawn = paneRows(rows, group ?? 'status', nowMs)
  await update($, rowsRef, () => drawn)
  await update($, headerRef, () => paneHeader(rows))
  const own = (await $.store.get(`card:${brain.selfId}`).catch(() => undefined)) as Card | undefined
  const self = selfLine(own?.v === 1 ? own : null, nowMs)
  if ((await read($, selfRef)) !== self) await update($, selfRef, () => self)
  const selected = await read($, selectedRef)
  const next = nextSelection(drawn, selected)
  if (next !== undefined && next !== selected) await update($, selectedRef, () => next)
  if (nowMs - lastGcAt > GC_EVERY_MS) {
    lastGcAt = nowMs
    await collectGarbage($).catch(() => 0)
  }
}

async function runTool($: EngineInterface, b: Brain, tool: string, input: Record<string, unknown>): Promise<string> {
  const s = (key: string): string => (typeof input[key] === 'string' ? (input[key] as string) : '')
  switch (tool) {
    case 'fleet_list':
      return list($, b)
    case 'fleet_send':
      return send($, b, s('target'), s('text'))
    case 'fleet_start': {
      const place = s('place')
      return start($, b, {
        folder: s('folder'),
        title: s('title'),
        prompt: s('prompt'),
        ...(place === 'share' || place === 'worktree' ? { place } : {}),
      })
    }
    case 'fleet_stop':
      return stop($, b, s('target'))
    case 'fleet_rename':
      return rename($, b, s('target'), s('name'))
    case 'fleet_handoff':
      if (s('action') === 'request') return handoffRequest($, b, s('source'))
      return handoffDeliver($, b, {
        brief: s('brief'),
        ...(s('target') === '' ? {} : { target: s('target') }),
        ...(s('folder') === '' ? {} : { folder: s('folder') }),
        ...(s('title') === '' ? {} : { title: s('title') }),
      })
    case 'fleet_migrate':
      return s('action') === 'run' ? migrateRun($, b, s('sessionId'), s('name')) : migrateList($, b)
    default:
      return `unknown fleet tool ${tool}`
  }
}

/**
 * Switches this terminal to a session (DECISIONS S5): `claude attach` gets the terminal, and the call returns when the
 * person comes back (← then Esc). `attached` only when that ran and exited 0; otherwise the command is copied and a
 * toast says how to get there, with `note` after it.
 */
async function reachSession($: EngineInterface, row: PaneRow, stays = false): Promise<'attached' | 'window' | 'not-attached'> {
  if (row.kind === 'interactive') {
    $.ui.toast(reachToast({ kind: 'window', shortId: row.shortId, stays }))
    return 'window'
  }
  try {
    const r = await $.process.run(['claude', 'attach', row.shortId], { terminal: true })
    if (r.exitCode === 0) return 'attached'
  } catch {
    // no terminal to hand over (an attached background brain, a remote surface): copy instead
  }
  const copied = await $.ui.copy({ text: `claude attach ${row.shortId}` }).catch(() => ({ isCopied: false }))
  $.ui.toast(reachToast({ kind: copied.isCopied ? 'copied' : 'run', shortId: row.shortId, stays }), { timeoutMs: 10_000 })
  return 'not-attached'
}

async function openSession($: EngineInterface, row: PaneRow): Promise<void> {
  await reachSession($, row)
}

/**
 * Read, on a finished session: open it here so its whole last reply is on screen, and mark it seen once the person is
 * back. Only after a real attach: one that failed leaves it in Review, and says so.
 */
async function readSession($: EngineInterface, row: PaneRow): Promise<void> {
  const reached = await reachSession($, row, true)
  if (reached !== 'attached' || brain === null) return
  await markSeen($, brain, row.sessionId)
  await refresh($)
}

async function dismissSession($: EngineInterface, row: PaneRow): Promise<void> {
  if (brain !== null) await markSeen($, brain, row.sessionId)
  await refresh($)
}

/**
 * A row picked: select it. From the docked pane (`openFocus`), also open the focus view with it in the preview (the
 * person's call, DECISIONS "Focus"): a row's press is a click or Enter on it, never an arrow, so moving through the
 * list with the arrows doesn't jump to the full window. In the focus view a pick only changes the preview.
 */
async function selectRow($: EngineInterface, sessionId: string, openIt = false): Promise<void> {
  await update($, selectedRef, () => sessionId)
  if (openIt) {
    await openFocus($)
    return
  }
  followSelection = true
  const win = focusWin
  if (win === null) return
  const o = ensureVisible(win.heights, win.offset, win.ids.indexOf(sessionId), win.avail)
  if (o !== win.offset) await update($, focusOffsetRef, () => o)
}

async function fill($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

/** Brain mode on or off for this session; in brain mode, its tools, command, pane and refresh timer. */
export async function brainStart($: EngineInterface): Promise<void> {
  brain = await detectBrain($).catch(() => null)
  if (brain === null) return
  for (const t of TOOLS) await $.tool.register({ ...t, isDeferred: false })
  await $.command.register({ name: 'fleet', description: 'The fleet pane (args: focus | digest | gc)', argumentHint: '[focus | digest | gc]' })
  await refresh($).catch(() => undefined)
  // Every 5 s, only while the pane is open: each refresh runs `claude agents --json`.
  $.clock.every(5000, async () => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) await refresh($).catch(() => undefined)
  })
  // Opened unasked only where the window is wide enough; /fleet opens it at any width.
  void openPane($, false)
}

/**
 * The focus view: the pane in the whole window, the selected session's preview on the left (DECISIONS "Focus"). Only
 * from the person's own input (the Focus button, /fleet focus). Esc, or starting to type, returns to the brain.
 */
async function openFocus($: EngineInterface) {
  // The host draws its plugin name before the title ("fleet"), so the title only says which view: "fleet · focus".
  return $.ui.open({ id: PANE, title: '\u00b7 focus', placement: 'full', focus: true })
}

/** Opens the pane as tall as its rows want inline, and wide enough docked for the bar on one line (the surface caps both). */
async function openPane($: EngineInterface, focus: boolean) {
  const rows = (await read($, rowsRef)) ?? []
  return $.ui.open({ id: PANE, title: 'Fleet', rows: wantedRows(rows, 80), columns: WANTED_COLUMNS, ...(focus ? { focus: true as const } : {}) })
}

export type ToolAnswer = { result: string } | { deny: string }

/**
 * In the brain: serves the fleet_* tools, and refuses the model's direct session control (SPEC §6.2): SendMessage
 * and `claude --bg/stop/rm/…` on the shell. fleet's own sends (origin `fleet`) pass. Undefined: not the brain's.
 */
export async function brainToolCall(
  $: EngineInterface,
  e: { tool: string; command?: unknown },
  input: Record<string, unknown>,
  origin: string,
): Promise<ToolAnswer | undefined> {
  if (brain === null) return undefined
  if (TOOL_NAMES.has(e.tool)) {
    const result = await runTool($, brain, e.tool.replace('mcp__fleet__', ''), input)
    void refresh($).catch(() => undefined)
    return { result }
  }
  if (origin !== 'engine') return undefined
  if (e.tool === 'SendMessage') return { deny: 'In the brain, send with fleet_send (it confirms and logs each message).' }
  if (e.tool === 'Bash' && typeof e.command === 'string' && SESSION_CONTROL.test(e.command)) {
    return { deny: 'In the brain, start and stop sessions with fleet_start / fleet_stop (confirmed and logged), not claude on the shell.' }
  }
  return undefined
}

/** In the brain, the digest rides on the first prompt after 10 minutes away. */
export async function brainContext($: EngineInterface): Promise<string | null> {
  const nowMs = await $.clock.now()
  if (brain === null || nowMs - lastDigestAt < DIGEST_AGAIN_MS) return null
  lastDigestAt = nowMs
  return `[fleet] Current fleet digest. Show it to the person first if they just came back:\n${await digestText($, brain)}`
}

/** The brain's hooks on events nothing else in fleet hooks: attach, /fleet, the pane. */
export function registerBrain(on: On): void {
  // The digest (SPEC flow 1): when a client attaches, and with the first prompt after 10 minutes away.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    if (brain !== null) {
      $.ui.log(await digestText($, brain))
      lastDigestAt = await $.clock.now()
    }
    return r
  })

  on('command.run', { command: 'fleet' }, async ($, e) => {
    if (brain === null) return { text: 'fleet: this is not the brain session (no .fleet-brain in this folder).' }
    const arg = e.args.trim()
    if (arg === 'gc') return { text: `Removed ${await collectGarbage($)} stale card(s).` }
    const text = await digestText($, brain)
    lastDigestAt = await $.clock.now()
    if (arg === 'focus') {
      await refresh($).catch(() => undefined)
      await openFocus($)
      // Once, right after the brain started, the pane stayed docked; the host doesn't say which seat it got. Asking
      // again a moment later is harmless (an open pane is retitled in place). Not reproduced since (0 of 6 tries).
      await $.clock.sleep(300)
      await openFocus($)
      // The surface may not seat it full (seen once right after the brain started, with no way to tell): say so.
      return { text: 'Fleet focus view: pick a session on the right to preview it on the left; Esc returns. If the pane stays docked, press [ Focus ] at its top.' }
    }
    if (arg !== 'digest') {
      await refresh($).catch(() => undefined)
      await openPane($, true)
    }
    return { text }
  })

  // The pane (SPEC §4, DECISIONS "pane rows"): a list of sessions that only selects, and one action bar under it
  // for the selected session, bound to its id. A misclick on the list picks a row, never acts.
  // In the focus view the pane keeps its window still (the preview stays) and moves its own list window instead: a
  // wheel tick one item, a page key about a page. Docked, the list's own scrolling Box takes the scroll as before.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const win = focusWin
    if (win === null) return next(e)
    followSelection = false
    const o = Math.min(Math.max(0, win.offset + scrollStep(e.by)), maxOffset(win.heights, win.avail))
    if (o !== win.offset) await update($, focusOffsetRef, () => o)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const rows = (await read($, rowsRef)) ?? []
    const header = (await read($, headerRef)) ?? 'Fleet'
    const group = (await read($, groupRef)) ?? 'status'
    const self = (await read($, selfRef)) ?? ''
    const target = selectedRow(rows, nextSelection(rows, await read($, selectedRef)))
    const width = contentWidth(e.props.bodyColumns ?? 80)
    const isFocus = e.props.placement === 'full'
    const groups = [...new Set(rows.map(r => r.group))]

    // A card Button keeps its left column for the hover/focus bar, so a row has width - 1 to draw in.
    const rowView = (r: PaneRow, width: number) => {
      const isSelected = target?.sessionId === r.sessionId
      const inner = width - 1
      const head = rowHead(r.name, r.status, inner)
      const detail = head.statusBelow ? `${r.status} · ${r.line}` : r.line
      return (
        <Button key={`row-${r.sessionId}`} label={`${r.name}: ${r.status}`} onPress={() => selectRow($, r.sessionId, !isFocus)}>
          <Box flexDirection="column" width={inner}>
            <Box justifyContent="space-between" columnGap={2}>
              <Text bold color={needsColor(r)}>
                {isSelected ? '▶ ' : '  '}
                {head.name}
              </Text>
              {!head.statusBelow &&
                (r.isStopped ? (
                  <Text {...STOPPED_STYLE}>{head.status}</Text>
                ) : (
                  <Text dimColor={!isSelected}>{head.status}</Text>
                ))}
            </Box>
            <Text dimColor={!isSelected}>
              {'    '}
              {clip(detail, inner - 4)}
            </Text>
          </Box>
        </Button>
      )
    }

    // `inPreview`: under the focus view's preview, which already names the session: no title line, Dismiss alone.
    const bar = (r: PaneRow | null, width: number, inPreview = false) => {
      if (r === null) {
        return (
          <Box key="bar" flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
            <Text dimColor>{clip('No session picked. Click one above, or Tab to it and press Enter.', width - 4)}</Text>
          </Box>
        )
      }
      const isWindow = r.kind === 'interactive'
      const actions = actionsFor(r)
      const layout = barLayout(width, barTail(r.kind), actions)
      const press: Record<string, () => Promise<unknown>> = {
        // Not awaited: the attach lasts as long as the person stays there, and the engine gives a press 10 s
        // ("ui.press: fleet did not answer within 10000ms", seen in the rig). The work goes on after the press.
        read: async () => void readSession($, r).catch(() => undefined),
        open: async () => void openSession($, r).catch(() => undefined),
        msg: () => fill($, `Tell "${r.name}": `),
        hand: () => fill($, `Hand off from "${r.name}" to `),
        ren: () => fill($, `Rename "${r.name}" to `),
      }
      const disabled = disabledActions(r)
      const button = (id: string) => {
        const label = actions.find(a => a.id === id)?.label ?? id
        // Same width as the Button it stands for, so the row keeps its layout; nothing to press.
        if (disabled.has(id)) {
          return (
            <Text key={`${id}-${r.sessionId}-off`} dimColor>
              [ {label} ]
            </Text>
          )
        }
        return (
          <Button
            key={`${id}-${r.sessionId}`}
            label={label}
            {...(id === primaryAction(r) ? { variant: 'primary' as const } : {})}
            onPress={press[id] ?? (() => undefined)}
          />
        )
      }
      const tail = isWindow ? (
        <Text key="window-note" dimColor>
          {clip(WINDOW_NOTE, width - BAR_CHROME)}
        </Text>
      ) : (
        <Button key={`${STOP.id}-${r.sessionId}`} label={STOP.label} onPress={() => fill($, `Stop "${r.name}"`)}>
          <Text color="error">{STOP.label}</Text>
        </Button>
      )
      const isReview = r.needsReason === 'finished'
      const title = barTitle(r, isReview ? width - DISMISS.label.length - 2 : width)
      const titleLine = (
        <Text>
          <Text bold color={needsColor(r)}>
            ▶ {title.name}
          </Text>
          {title.suffix !== '' && <Text dimColor> {title.suffix}</Text>}
        </Text>
      )
      return (
        <Box key="bar" flexDirection="column" borderStyle="round" borderColor={BAR_BORDER} paddingX={1}>
          {isReview ? (
            <Box key="bar-title" justifyContent={inPreview ? 'flex-end' : 'space-between'} columnGap={2}>
              {!inPreview && titleLine}
              <Button key={`${DISMISS.id}-${r.sessionId}`} label={DISMISS.label} plain dimColor onPress={() => dismissSession($, r)} />
            </Box>
          ) : (
            !inPreview && titleLine
          )}
          {r.result !== '' && (
            <Box key="result" flexDirection="column">
              {wrapText(`${resultLabel(r)}: ${r.result}`, width - BAR_CHROME).map((line, i) => (
                <Text key={`result-${i}`}>{line}</Text>
              ))}
            </Box>
          )}
          <Text dimColor>{openHint(r, width - BAR_CHROME)}</Text>
          {layout.lines.map((ids, i) => {
            const line = (
              <Box key={`bar-line-${i}`} columnGap={layout.gap}>
                {ids.map(button)}
              </Box>
            )
            if (i < layout.lines.length - 1 || layout.stopOwnLine) return line
            return (
              <Box key={`bar-last-${i}`} justifyContent="space-between" columnGap={STOP_GAP}>
                {line}
                {tail}
              </Box>
            )
          })}
          {layout.stopOwnLine && (
            <Box key="bar-stop" justifyContent="flex-end">
              {tail}
            </Box>
          )}
        </Box>
      )
    }

    const headerView = (width: number) => (
      <Box key="header" flexDirection={header.length + HEADER_BUTTONS <= width ? 'row' : 'column'} justifyContent="space-between" columnGap={2}>
        <Text bold>{clip(header, width)}</Text>
        <Box columnGap={BUTTON_GAP}>
          {!isFocus && <Button key="focus" label="Focus" onPress={() => openFocus($)} />}
          <Button key="new" label="New" onPress={() => fill($, 'Start a session in ~/ about ')} />
          <Button
            key="group"
            label={`Group: ${group}`}
            onPress={async () => {
              await update($, groupRef, g => (g === 'project' ? 'status' : 'project'))
              await refresh($)
            }}
          />
        </Box>
      </Box>
    )
    const selfView = (width: number) =>
      self !== '' && (
        <Box key="self" borderStyle="round" borderColor="warning" paddingX={1}>
          <Text bold color="warning">
            {clip(self, width - 4)}
          </Text>
        </Box>
      )
    // `scroll`: the list is the part that scrolls (header and bar stay); not in the focus view, where the preview
    // sits beside it and a scrolling Box may have nothing beside it, so the whole pane scrolls there.
    const listView = (width: number, scroll: boolean) => (
      <Box key="list" flexDirection="column" {...(scroll ? { overflowY: 'scroll' as const } : {})}>
        {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
        {groups.map(label => {
          const inGroup = rows.filter(r => r.group === label)
          return (
            <Box key={`group-${label}`} flexDirection="column" marginTop={1}>
              <Text bold dimColor>
                {clip(`${label} · ${inGroup.length}${label === 'Review' ? ` · ${REVIEW_HINT}` : ''}`, width)}
              </Text>
              <Box flexDirection="column" rowGap={1}>
                {inGroup.map(r => rowView(r, width))}
              </Box>
            </Box>
          )
        })}
      </Box>
    )
    // The focus view's left side: the selected session from its card, then its bar (result, how to open it, actions).
    const previewView = (width: number) => (
      <Box key="preview" flexDirection="column" width={width}>
        <Text dimColor>{clip(PREVIEW_HEADING, width)}</Text>
        {target === null ? (
          <Box marginTop={1}>{bar(null, width)}</Box>
        ) : (
          <Box flexDirection="column" marginTop={1} rowGap={1}>
            <Text bold color={needsColor(target)}>
              {clip(target.name, width)}
            </Text>
            <Box key="preview-fields" flexDirection="column">
              {previewLines(target).map(f => (
                <Box key={`field-${f.label}`}>
                  <Text dimColor>{f.label.padEnd(PREVIEW_LABEL)}</Text>
                  <Text {...(f.label === 'Status' && target.isStopped ? STOPPED_STYLE : {})}>{clip(f.value, width - PREVIEW_LABEL)}</Text>
                </Box>
              ))}
            </Box>
            {bar(target, width, true)}
          </Box>
        )}
      </Box>
    )

    // The focus view's list: a window of it, moved by ui.scroll and by picking a row, so the preview never moves.
    // The host's own "Esc to go back" is the one hint to leave.
    const focusList = async (width: number, avail: number) => {
      const items = listItems(rows)
      const heights = items.map(itemHeight)
      const fit = Math.max(3, avail - SCROLL_MARKS)
      const stored = Math.min(Math.max(0, (await read($, focusOffsetRef)) ?? 0), maxOffset(heights, fit))
      const selectedIdx = target === null ? -1 : items.findIndex(i => i.kind === 'row' && i.row.sessionId === target.sessionId)
      const offset = followSelection ? ensureVisible(heights, stored, selectedIdx, fit) : stored
      const n = windowCount(heights, offset, fit)
      focusWin = { heights, avail: fit, ids: items.map(i => (i.kind === 'row' ? i.row.sessionId : null)), offset }
      const sessions = (from: number, to: number) => items.slice(from, to).filter(i => i.kind === 'row').length
      const above = sessions(0, offset)
      const below = sessions(offset + n, items.length)
      return (
        <Box key="list" flexDirection="column">
          <Text dimColor>{above > 0 ? `↑ ${above} more` : ' '}</Text>
          {rows.length === 0 && <Text dimColor>No other live sessions.</Text>}
          {items.slice(offset, offset + n).map(item =>
            item.kind === 'group' ? (
              <Box key={`group-${item.label}`} marginTop={1}>
                <Text bold dimColor>
                  {clip(`${item.label} · ${item.count}${item.label === 'Review' ? ` · ${REVIEW_HINT}` : ''}`, width)}
                </Text>
              </Box>
            ) : (
              <Box key={`item-${item.row.sessionId}`} marginTop={item.first ? 0 : 1}>
                {rowView(item.row, width)}
              </Box>
            ),
          )}
          <Text dimColor>{below > 0 ? `↓ ${below} more` : ' '}</Text>
        </Box>
      )
    }

    if (isFocus) {
      const layout = focusLayout(e.props.bodyColumns ?? 80)
      const bodyRows = e.props.scroll?.bodyRows ?? 40
      const chrome = (w: number) => (header.length + FOCUS_HEADER_BUTTONS <= w ? 1 : 2) + (self === '' ? 0 : 3)
      if (!layout.columns) {
        const w = layout.width
        return (
          <Box flexDirection="column" width={w}>
            {headerView(w)}
            {selfView(w)}
            <Box marginTop={1}>{previewView(w)}</Box>
            {await focusList(w, bodyRows - chrome(w) - 1 - previewRows(target, w))}
          </Box>
        )
      }
      return (
        <Box flexDirection="row" columnGap={FOCUS_GAP}>
          {previewView(layout.previewWidth)}
          <Box key="focus-list" flexDirection="column" width={layout.listWidth}>
            {headerView(layout.listWidth)}
            {selfView(layout.listWidth)}
            {await focusList(layout.listWidth, bodyRows - chrome(layout.listWidth))}
          </Box>
        </Box>
      )
    }
    focusWin = null

    return (
      <Box flexDirection="column" width={width}>
        {headerView(width)}
        {rows.length > 0 && <Text dimColor>{dockHint(width)}</Text>}
        {selfView(width)}
        {listView(width, true)}
        {rows.length > 0 && bar(target, width)}
      </Box>
    )
  })
}

/** A name's color: red when it blocks on you (permission, error), yellow for a question, blue for a finish to review. */
function needsColor(r: PaneRow): 'error' | 'warning' | 'suggestion' | undefined {
  if (r.needsReason === 'permission' || r.needsReason === 'error') return 'error'
  if (r.needsReason === 'finished') return 'suggestion' // done, to review: not an alarm
  return r.needsReason === null ? undefined : 'warning'
}
