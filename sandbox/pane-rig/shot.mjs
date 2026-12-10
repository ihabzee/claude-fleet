// Pane rig: turns a `tmux capture-pane -e -p` dump (ANSI) into a PNG through Playwright's Chromium.
// The line height is the font's own (normal), so background runs on adjacent lines touch, as in a terminal.
//   PLAYWRIGHT=<path to a playwright package> node shot.mjs <capture.ansi> <out.png> [title]
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const [, , input, output, title = ''] = process.argv
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')

// LIGHT=1: a light terminal (white page, dark default text), for light-theme shots.
const [PAGE, INK] = process.env.LIGHT ? ['#ffffff', '#1f1f1f'] : ['#1e1e1e', '#d4d4d4']
const BASE = ['#1e1e1e', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff']
const cube = n => {
  if (n < 16) return BASE[n]
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})` }
  const i = n - 16, s = [0, 95, 135, 175, 215, 255]
  return `rgb(${s[Math.floor(i / 36)]},${s[Math.floor(i / 6) % 6]},${s[i % 6]})`
}
// Glyphs a terminal draws in one cell that a browser font may draw wider (⎇, ▶): pinned to one cell, so the frame
// lines up as in the terminal.
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[^\x00-\x7f─-╿·…]/gu, c => `<i class="c">${c}</i>`)

function toHtml(ansi) {
  let st = {}, out = ''
  const open = () => {
    let fg = st.fg ?? INK, bg = st.bg
    if (st.inverse) [fg, bg] = [bg ?? PAGE, fg]
    const css = [`color:${fg}`, bg ? `background:${bg}` : '', st.bold ? 'font-weight:700' : '', st.dim ? 'opacity:.6' : '',
      st.italic ? 'font-style:italic' : '', st.underline ? 'text-decoration:underline' : ''].filter(Boolean).join(';')
    return `<span style="${css}">`
  }
  // OSC sequences (hyperlinks: ESC ] 8 ; … ST) carry no text: drop them whole, ended by BEL or by ESC \.
  ansi = ansi.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  for (const part of ansi.split(/(\x1b\[[0-9;:]*m)/)) {
    const m = /^\x1b\[([0-9;:]*)m$/.exec(part)
    if (!m) { out += open() + esc(part.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '')) + '</span>'; continue }
    const c = (m[1] || '0').split(/[;:]/).map(Number)
    for (let i = 0; i < c.length; i++) {
      const n = c[i]
      if (n === 0) st = {}
      else if (n === 1) st.bold = true
      else if (n === 2) st.dim = true
      else if (n === 3) st.italic = true
      else if (n === 4) st.underline = true
      else if (n === 7) st.inverse = true
      else if (n === 22) { st.bold = false; st.dim = false }
      else if (n === 23) st.italic = false
      else if (n === 24) st.underline = false
      else if (n === 27) st.inverse = false
      else if (n >= 30 && n <= 37) st.fg = BASE[n - 30]
      else if (n >= 90 && n <= 97) st.fg = BASE[n - 82]
      else if (n >= 40 && n <= 47) st.bg = BASE[n - 40]
      else if (n >= 100 && n <= 107) st.bg = BASE[n - 92]
      else if (n === 39) delete st.fg
      else if (n === 49) delete st.bg
      else if ((n === 38 || n === 48) && c[i + 1] === 5) { st[n === 38 ? 'fg' : 'bg'] = cube(c[i + 2]); i += 2 }
      else if ((n === 38 || n === 48) && c[i + 1] === 2) { st[n === 38 ? 'fg' : 'bg'] = `rgb(${c[i + 2]},${c[i + 3]},${c[i + 4]})`; i += 4 }
    }
  }
  return out
}

const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:${PAGE};font:14px/normal Menlo,"SF Mono",monospace}
.cap{color:#999;font:12px -apple-system,sans-serif;padding:6px 10px;border-bottom:1px solid #333}
pre{margin:0;padding:8px 10px;white-space:pre;font:inherit}
.c{display:inline-block;width:1ch;overflow:visible;font-style:normal;text-align:center}</style>
${title ? `<div class="cap">${esc(title)}</div>` : ''}<pre>${toHtml(readFileSync(input, 'utf8'))}</pre>`
writeFileSync(output.replace(/\.png$/, '.html'), html)

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 400, height: 200 }, deviceScaleFactor: 2 })
await page.setContent(html)
const box = await page.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }))
await page.setViewportSize({ width: Math.ceil(box.w), height: Math.ceil(box.h) })
await page.screenshot({ path: output, fullPage: true })
await browser.close()
console.log(`wrote ${output}`)
