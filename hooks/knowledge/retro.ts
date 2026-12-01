import type { DeckData } from 'claude-code'

export type Retro = { session: string; date: string; decisions: { text: string; why: string; files?: string[] }[]; deadEnds: string[]; open: string[]; proposals: { vision?: string; direction?: string } }
type Feed = DeckData['feed']

const enc = new TextEncoder()
const bytes = (s: string) => enc.encode(s).length

/** Count read and edit feed items by path. */
export function filesFromFeed(feed: Feed): { read: [string, number][]; edited: [string, number][] } {
  const read = new Map<string, number>()
  const edited = new Map<string, number>()
  for (const f of feed ?? []) {
    const m = f.kind === 'read' ? read : f.kind === 'edit' ? edited : null
    if (m && f.text) m.set(f.text, (m.get(f.text) ?? 0) + 1)
  }
  return { read: [...read], edited: [...edited] }
}

/** The session file markdown; same input gives same output, so a repeat retro overwrites. */
export function formatSession(r: Retro, files: { read: [string, number][]; edited: [string, number][] }): string {
  const list = (xs: string[]) => (xs.length ? xs.map(x => `- ${x}`) : ['- none'])
  const fl = (xs: [string, number][]) => xs.map(([p, n]) => `${p} (${n})`).join(', ') || 'none'
  const prop = [r.proposals?.vision ? `- vision: ${r.proposals.vision}` : '', r.proposals?.direction ? `- direction: ${r.proposals.direction}` : ''].filter(Boolean)
  return [
    `# Session ${r.session} — ${r.date}`, '',
    '## Decisions', ...(r.decisions.length ? r.decisions.map(d => `- ${d.text} — why: ${d.why}${d.files?.length ? ` — files: ${d.files.join(', ')}` : ''}`) : ['- none']), '',
    '## Files', `- read: ${fl(files.read)}`, `- edited: ${fl(files.edited)}`, '',
    '## Dead ends', ...list(r.deadEnds), '',
    '## Open questions', ...list(r.open), '',
    '## Proposals (awaiting approval)', ...(prop.length ? prop : ['- none']), '',
  ].join('\n')
}

/** Split session file names into keep (newest `keep`) and fold (older), oldest first. */
export function retainSessions(names: string[], keep = 30): { keep: string[]; fold: string[] } {
  const s = [...names].sort()
  const n = Math.max(0, s.length - keep)
  return { fold: s.slice(0, n), keep: s.slice(n) }
}

/** Digest a transcript: user prompts, tool file paths, last assistant text; bad lines skipped; within maxBytes. */
export function transcriptDigest(jsonl: string, maxBytes = 6000): string {
  const out: string[] = []
  let last = ''
  const text = (c: unknown): string =>
    typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).filter(Boolean).join(' ') : ''
  for (const line of String(jsonl ?? '').split('\n')) {
    let o: any
    try { o = JSON.parse(line) } catch { continue }
    const c = o?.message?.content
    if (o?.type === 'user') {
      const t = text(c).trim()
      if (t) out.push(`user: ${t.replace(/\s+/g, ' ').slice(0, 300)}`)
    } else if (o?.type === 'assistant') {
      if (Array.isArray(c)) for (const b of c) {
        const p = b?.type === 'tool_use' ? b.input?.file_path ?? b.input?.path : undefined
        if (typeof p === 'string') out.push(`file: ${p}`)
      }
      const t = text(c).trim()
      if (t) last = t.replace(/\s+/g, ' ').slice(0, 500)
    }
  }
  if (last) out.push(`last: ${last}`)
  while (out.length && bytes(out.join('\n')) > maxBytes) out.splice(out.length > 1 && out[out.length - 1]!.startsWith('last: ') ? out.length - 2 : out.length - 1, 1)
  return out.join('\n')
}

/** Transcript ids lacking a session file, first `limit`. */
export function sessionsWithoutRetro(transcriptIds: string[], sessionFiles: string[], limit = 3): string[] {
  const have = new Set(sessionFiles.map(f => f.replace(/\.md$/, '')))
  return transcriptIds.filter(i => !have.has(i)).slice(0, limit)
}

/** Graphic receipt for a saved retro: counts with 6-cell bars. */
export function formatReceipt(r: Retro, files: number): string {
  const row = (icon: string, label: string, n: number) => `${icon} ${label.padEnd(11)}${String(n).padStart(2)} ${'▰'.repeat(Math.min(6, n))}${'▱'.repeat(6 - Math.min(6, n))}`
  return [`── session ${r.date} ──`, row('◆', 'decisions', r.decisions.length), row('✕', 'dead ends', r.deadEnds.length), row('?', 'open', r.open.length), row('✎', 'files', files)].join('\n')
}
