export type Decision = { date: string; text: string; why: string; files: string[]; session: string }
import { KNOWLEDGE_DIR } from '../root'

const K = KNOWLEDGE_DIR
export const VISION = `${K}/vision.md`
export const DIRECTION = `${K}/direction.md`
export const DECISIONS = `${K}/decisions.md`
export const SPECS = `${K}/specs.md`
export const SPECS_DIR = `${K}/specs`
export const SESSIONS_DIR = `${K}/sessions`

const QUERY = 'Before you grep, glob or read to find code or a reason, ask the graph first: mcp__helm__knowledge find <term>, why <file or area>, or graph <area>; search files only for what it did not answer.'
const enc = new TextEncoder()
const bytes = (s: string) => enc.encode(s).length

/** One decision as a markdown line. */
export function formatDecision(d: Decision): string {
  return `- ${d.date} ${d.text} — why: ${d.why} — files: ${d.files.join(', ')} — session: ${d.session}`
}

/** Parse decision lines; anything else is skipped. */
export function parseDecisions(md: string): Decision[] {
  const out: Decision[] = []
  for (const l of String(md ?? '').split('\n')) {
    const m = /^- (\d{4}-\d{2}-\d{2}) (.+?) — why: (.*?) — files: (.*?) — session: (.+)$/.exec(l.trim())
    if (m) out.push({ date: m[1]!, text: m[2]!, why: m[3]!, files: m[4]!.split(',').map(f => f.trim()).filter(Boolean), session: m[5]!.trim() })
  }
  return out
}

/** Append decisions to md, skipping any whose session and text already exist; other lines are kept. */
export function appendDecisions(md: string, ds: Decision[]): string {
  const seen = new Set(parseDecisions(md).map(d => `${d.session}\0${d.text}`))
  const add: string[] = []
  for (const d of ds) {
    const k = `${d.session}\0${d.text}`
    if (seen.has(k)) continue
    seen.add(k)
    add.push(formatDecision(d))
  }
  if (!add.length) return md
  return (md && !md.endsWith('\n') ? md + '\n' : md) + add.join('\n') + '\n'
}

/** Vision, direction, last 5 decisions and areas, trimmed from the bottom to fit the byte budget; always ends with the query line. */
export function memorySummary(f: { vision?: string; direction?: string; decisions?: string; areas: string[] }, budget = 2048): string {
  const lines: string[] = []
  if (f.vision?.trim()) lines.push(`Vision: ${f.vision.trim()}`)
  if (f.direction?.trim()) lines.push(`Direction: ${f.direction.trim()}`)
  const ds = parseDecisions(f.decisions ?? '').slice(-5)
  if (ds.length) lines.push('Decisions:', ...ds.map(d => `- ${d.date} ${d.text} (${d.why})`))
  if (f.areas.length) lines.push(`Areas: ${f.areas.join(', ')}`)
  const out = () => [...lines.map(l => clip(l)), QUERY].join('\n')
  const fit = () => bytes(out()) <= budget
  while (lines.length && !fit()) lines.pop()
  if (!lines.length && !fit()) return QUERY
  return out()
}

/** Cut a line to at most max bytes (ellipsis included) on a code point boundary. */
function clip(line: string, max = 400): string {
  if (bytes(line) <= max) return line
  let out = ''
  for (const ch of line) {
    if (bytes(out + ch) + bytes('…') > max) break
    out += ch
  }
  return out + '…'
}

