import type { Decision } from './memory'

export const HOT_MIN = 2
export const HOT_MAX = 8
export type Hot = { file: string; n: number; decisions: Decision[] }

const MAX_BYTES = 4000
const MAX_WHY = 200
const MODELS = ['haiku', 'sonnet', 'opus']
export const ICONS: readonly string[] = ['▸', '✦', '⌁', '◆', '●', '■', '▲', '★', '◉', '✎', '⌘', '◈']
export const DEFAULT_ICON = '◇'
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** Files that recur across decisions, minus missing, owned and already-declined ones. */
export function hotFiles(ds: Decision[], o: { exists: (f: string) => boolean; owned: Set<string>; declined: Map<string, number> }): Hot[] {
  const m = new Map<string, Hot>()
  for (const d of ds) {
    for (const f of new Set(d.files)) {
      let h = m.get(f)
      if (!h) m.set(f, h = { file: f, n: 0, decisions: [] })
      h.n++
      h.decisions.push(d)
    }
  }
  return [...m.values()]
    .filter(h => h.n >= HOT_MIN && o.exists(h.file) && !o.owned.has(h.file))
    .filter(h => !(o.declined.has(h.file) && h.n <= (o.declined.get(h.file) as number)))
    .sort((a, b) => b.n - a.n || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
    .slice(0, HOT_MAX)
}

/** Files named by `Owns:` lines in agent markdown. */
export function ownedFiles(agentMds: string[]): Set<string> {
  const out = new Set<string>()
  for (const md of agentMds) {
    for (const line of md.split('\n')) {
      const m = /^Owns: (.+)$/.exec(line.replace(/\r$/, ''))
      if (m) for (const f of m[1]!.split(',').map(s => s.trim()).filter(Boolean)) out.add(f)
    }
  }
  return out
}

/** Frontmatter keys (last value wins) and body of an agent file, or undefined when it has none. */
function frontmatter(md: string): { keys: Record<string, string>; body: string } | undefined {
  const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(md)
  if (!fm) return undefined
  const keys: Record<string, string> = {}
  for (const l of fm[1]!.split('\n')) {
    const m = /^([a-z]+):\s*(.*)$/.exec(l.trim())
    if (m) keys[m[1]!] = m[2]!.trim()
  }
  return { keys, body: fm[2]! }
}

/** '' when the agent file is valid, else a short reason. */
export function validateAgent(name: string, md: string, existing: string[]): string {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return 'bad name'
  if (existing.includes(name)) return 'name exists'
  const fm = frontmatter(md)
  if (!fm) return 'missing frontmatter'
  const { keys } = fm
  if (keys.name !== name) return 'frontmatter name mismatch'
  if (!keys.description) return 'missing description'
  if (!MODELS.includes(keys.model ?? '')) return 'bad model'
  if (!EFFORTS.includes(keys.effort ?? '')) return 'bad effort'
  if (keys.icon !== undefined && keys.icon !== '' && !ICONS.includes(keys.icon.trim())) return 'bad icon'
  if (!/^Owns: .+/m.test(fm.body)) return 'missing Owns line'
  return ''
}

export type AgentCard = { name: string; model?: string; effort?: string; icon?: string; owns: string[] }

/** Name, model, effort and ordered unique Owns paths of an agent file. Never throws. */
export function agentCard(name: string, md: string): AgentCard {
  const card: AgentCard = { name, owns: [...ownedFiles([md])] }
  const fm = frontmatter(md)
  if (fm) {
    const { model, effort, icon } = fm.keys
    if (model) card.model = model
    if (effort) card.effort = effort
    if (icon && ICONS.includes(icon.trim())) card.icon = icon.trim()
  }
  return card
}

const DECLINED = /^- (.+?) — declined (\d{4}-\d{2}-\d{2}) — decisions (\d+)$/

/** Parse declined lines into file -> recorded decision count. */
export function parseDeclined(md: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of md.split('\n')) {
    const m = DECLINED.exec(l.trim())
    if (m) out.set(m[1]!, Number(m[3]))
  }
  return out
}

/** Merge new declines into prev: a re-declined file's line is replaced, others kept. */
export function formatDeclined(prev: string, files: [string, number][], date: string): string {
  const line = (f: string, n: number) => `- ${f} — declined ${date} — decisions ${n}`
  const add = new Map(files)
  const seen = new Set<string>()
  const lines: string[] = []
  for (const l of prev.split('\n')) {
    if (!l.trim()) continue
    const m = DECLINED.exec(l.trim())
    if (m && add.has(m[1]!)) {
      lines.push(line(m[1]!, add.get(m[1]!)!))
      seen.add(m[1]!)
    } else lines.push(l)
  }
  for (const [f, n] of files) {
    if (seen.has(f)) continue
    lines.push(line(f, n))
    seen.add(f)
  }
  return lines.length ? lines.join('\n') + '\n' : ''
}

const enc = new TextEncoder()

/** Hot files with their decisions and existing agents, cut to 4000 bytes on a character boundary. */
export function formatHot(h: Hot[], existing: string[], facts?: Map<string, string[]>): string {
  const lines: string[] = []
  for (const x of h) {
    lines.push(`${x.file} — ${x.n} decisions`)
    for (const d of x.decisions) lines.push(`  - ${d.date} ${d.text} — why: ${Array.from(d.why).slice(0, MAX_WHY).join('')}`)
    for (const f of facts?.get(x.file) ?? []) lines.push(`  · fact: ${f}`)
  }
  lines.push(`existing agents: ${existing.length ? existing.join(', ') : 'none'}`)
  let bytes = 0
  let out = ''
  for (const ch of lines.join('\n')) {
    const b = enc.encode(ch).length
    if (bytes + b > MAX_BYTES) break
    bytes += b
    out += ch
  }
  return out
}
