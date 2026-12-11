import type { EngineInterface } from 'claude-code'
import { GLOSSARY_FILE, KNOWLEDGE_DIR, projectRoot } from './root'
import { TABLES_DIR } from './tables'
import { DECISIONS, DIRECTION, SESSIONS_DIR, VISION, appendDecisions, formatDecision, memorySummary, parseDecisions } from './knowledge/memory'
import type { Decision } from './knowledge/memory'
import { GRAPH_FILE, findNodes, formatSubgraph, loadGraph, neighbours, refreshGraph, saveGraph, shortestPath } from './knowledge/graph'
import type { Graph } from './knowledge/graph'
import { filesFromFeed, formatReceipt, formatSession, retainSessions } from './knowledge/retro'
import type { Retro } from './knowledge/retro'
import { SPECS, SPECS_DIR } from './knowledge/memory'
import { addSpec, formatChecklist, formatSpecs, parseSpecs, removeSpec, slug } from './knowledge/specs'
import { formatDeclined, formatHot, hotFiles, ownedFiles, parseDeclined, validateAgent } from './knowledge/agents'
import { factsFor, matchRepo } from './knowledge/te-facts'

/**
 * Knowledge store in .claude/helm/knowledge/: index.md (committed area notes), vision.md, direction.md, decisions.md,
 * sessions/ (committed); graph.json lives in .claude/helm/graph.json (derived, git-ignored). Area notes and decided-in edges are overlaid on the graph at load.
 * The injected section is capped at 2048 bytes. Glossary stays in .claude/helm/GLOSSARY.md. No server, no embeddings.
 * Index line: `- <topic>: <path>[, <path>]{0,2} — <note>`.
 */

export type Entry = { topic: string; paths: string[]; note: string }
export type KnowStats = { entries: number; bytes: number; coverage: number; stale: number; tables?: number; last?: { op: 'read' | 'write'; at: number } }

export const KNOW_READ = ['status', 'stale', 'graph', 'path', 'find', 'why', 'refs', 'specs', 'agents'] as const
export const KNOW_WRITE = ['add', 'remove', 'vision', 'term', 'retro', 'approve', 'spec', 'unspec', 'agent', 'agent-decline'] as const
const LAST_KEY = 'knowledge.last'
const PENDING_KEY = 'knowledge.retroPending'
const SESSION_KEY = 'knowledge.sessionId'
const RAN_KEY = 'knowledge.retroRan'

export { KNOWLEDGE_DIR }
export const KNOWLEDGE_ID = 'helm:knowledge'
const INDEX = `${KNOWLEDGE_DIR}/index.md`
const AGENTS_DIR = '.claude/agents'
const AGENT_DECLINED = `${KNOWLEDGE_DIR}/agents-declined.md`
const MAX_PATHS = 3
const MAX_NOTE = 80
const EXCLUDED = new Set(['docs', 'test', 'tests', 'fixtures', 'bench'])

const bytesOf = (s: string) => new TextEncoder().encode(s).length
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const clamp = (x: Entry): Entry => ({
  topic: oneLine(x.topic.replace(/:/g, ' -')),
  paths: x.paths.map(p => oneLine(p)).filter(p => p && !p.includes(',')).slice(0, MAX_PATHS),
  note: oneLine(x.note).slice(0, MAX_NOTE),
})

/** Parse index.md; lines that do not match the format are skipped, never thrown on. */
function parseLine(line: string): Entry | undefined {
  const m = /^- (.+?): (.+?)(?: — (.*))?$/.exec(line.trim())
  if (!m) return undefined
  const paths = m[2]!.split(',').map(p => p.trim()).filter(Boolean)
  if (!m[1]!.trim() || !paths.length) return undefined
  return clamp({ topic: m[1]!, paths, note: m[3] ?? '' })
}

export function parseIndex(md: string): Entry[] {
  return String(md ?? '').split('\n').map(parseLine).filter((x): x is Entry => !!x)
}

const formatEntry = (x: Entry) => `- ${x.topic}: ${x.paths.join(', ')}${x.note ? ` — ${x.note}` : ''}`

export function formatIndex(e: Entry[]): string {
  return e.map(formatEntry).join('\n') + (e.length ? '\n' : '')
}

const sameTopic = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Add, or replace in place when the topic matches case-insensitively. Paths clamp to 3, the note to 80. */
export function upsert(e: Entry[], x: Entry): Entry[] {
  const n = clamp(x)
  if (!n.topic || !n.paths.length) return e
  const i = e.findIndex(y => sameTopic(y.topic, n.topic))
  return i < 0 ? [...e, n] : e.map((y, j) => (j === i ? n : y))
}

export const removeEntry = (e: Entry[], topic: string): Entry[] => e.filter(y => !sameTopic(y.topic, oneLine(topic)))

/** Entries with at least one path that no longer exists. */
export const stale = (e: Entry[], exists: (p: string) => boolean): Entry[] => e.filter(x => x.paths.some(p => !exists(p)))

const topDirs = (tracked: string[]): string[] => {
  const ps = tracked.map(t => t.trim().replace(/^\.\//, '')).filter(Boolean)
  // any '/' means file output (bare names are top-level files); otherwise every entry is a dir name
  const files = ps.some(p => p.includes('/'))
  const d = new Set<string>()
  for (const p of ps) {
    if (files && !p.includes('/')) continue
    const top = p.split('/')[0]!
    if (top && !top.startsWith('.') && !EXCLUDED.has(top)) d.add(top)
  }
  return [...d]
}

/** Integer % of tracked top-level source dirs that have an entry path inside. 0 when there are none. */
export function coverage(e: Entry[], tracked: string[]): number {
  const dirs = topDirs(tracked)
  if (!dirs.length) return 0
  const paths = e.flatMap(x => x.paths.map(p => p.replace(/^\.\//, '')))
  const hit = dirs.filter(d => paths.some(p => p === d || p.startsWith(`${d}/`))).length
  return Math.floor((hit / dirs.length) * 100)
}


// ---- engine glue ----

async function cwd($: EngineInterface): Promise<string> {
  return projectRoot($)
}
const MISSING = /ENOENT|not found|no such file/i
/** Read a file; undefined when missing, throws on any other error so callers never write from an empty fallback. */
function readStrict($: EngineInterface, p: string): Promise<string | undefined> {
  return Promise.resolve($.fs.read(p)).then(String, (e: unknown) => {
    const m = e instanceof Error ? `${e.message} ${(e as { code?: string }).code ?? ''}` : String(e)
    if (MISSING.test(m)) return undefined
    throw new Error(`cannot read ${p}: ${m.trim()}`)
  })
}
/** Read a file; undefined when missing or unreadable. For read-only paths. */
function readFile($: EngineInterface, p: string): Promise<string | undefined> {
  return readStrict($, p).catch(() => undefined)
}
async function getKey($: EngineInterface, k: string): Promise<unknown> {
  try { return await $.store.get(k) } catch { return undefined }
}
async function setKey($: EngineInterface, k: string, v: unknown): Promise<void> {
  try { await $.store.set(k, v) } catch { /* no store */ }
}

/** Which of these paths exist: readable as a file, or listable as a directory. */
async function existing($: EngineInterface, root: string, paths: string[]): Promise<Set<string>> {
  const ok = new Set<string>()
  await Promise.all([...new Set(paths)].map(async p => {
    const full = `${root}/${p.replace(/\/+$/, '')}`
    if (await Promise.resolve($.fs.read(full)).then(() => true, () => false)) return ok.add(p)
    if (await Promise.resolve($.fs.list(full)).then(() => true, () => false)) ok.add(p)
  }))
  return ok
}

async function trackedFiles($: EngineInterface, root: string, given?: unknown): Promise<string[]> {
  if (Array.isArray(given)) return given.map(String)
  const r = await $.process.run(['git', 'ls-files'], { cwd: root, timeoutMs: 5000 } as never).catch(() => undefined)
  return String((r as { stdout?: string } | undefined)?.stdout ?? '').split('\n').filter(Boolean)
}

async function listNames($: EngineInterface, dir: string): Promise<string[]> {
  try {
    const l = (await Promise.resolve($.fs.list(dir))) as unknown[]
    return (Array.isArray(l) ? l : []).map(e => (typeof e === 'string' ? e : (e as { name?: unknown } | null)?.name))
      .filter((n): n is string => typeof n === 'string').map(n => n.replace(/\/+$/, ''))
  } catch { return [] }
}

/** TokenEconomizer facts for the hot files; empty on any failure. */
async function teFacts($: EngineInterface, root: string, files: string[]): Promise<Map<string, string[]>> {
  try {
    const out = async (c: string[]) => String((await $.process.run(c, { timeoutMs: 3000 }))?.stdout ?? '').trim()
    const home = await out(['printenv', 'HOME'])
    if (!home) return new Map()
    const dir = `${home}/.tokeneconomizer/repos`
    if (!(await Promise.resolve($.fs.list(dir)).then(() => true, () => false))) return new Map()
    const remote = await out(['git', '-C', root, 'remote', 'get-url', 'origin'])
    if (!remote) return new Map()
    let keys = await listNames($, dir)
    if (!keys.length) keys = (await out(['ls', '-1', dir])).split('\n').map(k => k.trim()).filter(Boolean)
    const jsons = await Promise.all(keys.map(async k => (await readFile($, `${dir}/${k}/repo.json`)) ?? ''))
    const i = matchRepo(remote, jsons)
    if (i < 0) return new Map()
    return factsFor((await readFile($, `${dir}/${keys[i]}/claude/injection.json`)) ?? '', files)
  } catch { return new Map() }
}

/** Delete a file with the engine's fs.remove; false when it has none or it fails. */
async function removeFile($: EngineInterface, p: string): Promise<boolean> {
  try {
    await ($.fs as unknown as { remove(p: string): unknown }).remove(p)
    return true
  } catch { return false }
}

const emptyGraph = (): Graph => ({ version: 1, nodes: {}, edges: [], builtAt: 0 })
const noted = (g: Graph) => Object.values(g.nodes).filter(n => n.kind !== 'symbol' && n.note && !n.id.startsWith('session:'))
const cleanPath = (p: string) => p.trim().replace(/^\.\//, '').replace(/\/+$/, '')

function setNote(g: Graph, path: string, note: string): void {
  const p = cleanPath(path)
  const n = (g.nodes[p] ??= { id: p, kind: 'folder', path: p })
  n.note = note
}

/** Overlay area notes (index.md) and session nodes plus decided-in edges (decisions.md) onto g, in place. */
function overlay(g: Graph, indexMd: string, decisionsMd: string): Graph {
  for (const x of parseIndex(indexMd)) for (const p of x.paths) setNote(g, p, oneLine(`${x.topic}${x.note ? `: ${x.note}` : ''}`).slice(0, 100))
  for (const d of parseDecisions(decisionsMd)) {
    const sid = `session:${d.session}`
    g.nodes[sid] ??= { id: sid, kind: 'file', path: SESSIONS_DIR, name: d.session }
    for (const f of d.files.map(cleanPath).filter(Boolean)) {
      g.nodes[f] ??= { id: f, kind: 'file', path: f }
      if (!g.edges.some(e => e.kind === 'decided-in' && e.from === f && e.to === sid)) g.edges.push({ from: f, to: sid, kind: 'decided-in', tag: 'declared' })
    }
  }
  return g
}

/** index.md, falling back to a leftover index.md.migrated from an older version. */
async function readIndex($: EngineInterface, root: string): Promise<string | undefined> {
  return (await readFile($, `${root}/${INDEX}`)) ?? (await readFile($, `${root}/${INDEX}.migrated`))
}

/** Put a leftover index.md.migrated back as index.md when index.md is gone. */
async function restoreIndex($: EngineInterface, root: string): Promise<void> {
  try {
    if ((await readStrict($, `${root}/${INDEX}`)) !== undefined) return
    const old = await readStrict($, `${root}/${INDEX}.migrated`)
    if (old === undefined) return
    await $.fs.write(`${root}/${INDEX}`, old)
    await removeFile($, `${root}/${INDEX}.migrated`)
  } catch { /* keep going */ }
}

// graph writes go through one promise chain
let chain: Promise<unknown> = Promise.resolve()
function locked<T>(f: () => Promise<T>): Promise<T> {
  const r = chain.then(f, f)
  chain = r.then(() => undefined, () => undefined)
  return r
}

/** Latest saved graph with notes and decisions overlaid; a fresh empty graph when none is saved. Used under the lock. */
async function freshGraph($: EngineInterface, root: string): Promise<Graph> {
  const [g, idx, dec] = await Promise.all([loadGraph($), readIndex($, root), readFile($, `${root}/${DECISIONS}`)])
  return overlay(g ?? emptyGraph(), idx ?? '', dec ?? '')
}

let cache: { key: string; g: Graph | undefined } | undefined
/** The overlaid graph for read paths: parsed only when graph.json (builtAt and length), index.md or decisions.md changed. Never writes. */
async function cachedGraph($: EngineInterface, root: string): Promise<Graph | undefined> {
  const [raw, idx, dec] = await Promise.all([readFile($, `${root}/${GRAPH_FILE}`), readIndex($, root), readFile($, `${root}/${DECISIONS}`)])
  const key = [root, raw?.length ?? -1, /"builtAt":(\d+)/.exec(raw?.slice(-80) ?? '')?.[1] ?? '', idx ?? '', dec ?? ''].join('\0')
  if (cache?.key === key) return cache.g
  const base = raw ? await loadGraph($) : undefined
  const g = base || parseIndex(idx ?? '').length || parseDecisions(dec ?? '').length ? overlay(base ?? emptyGraph(), idx ?? '', dec ?? '') : undefined
  cache = { key, g }
  return g
}

/** Refresh graph.json and carry notes, session nodes and decided-in edges across the rebuild; never throws. */
export async function refreshKnowledgeGraph($: EngineInterface, full = false): Promise<Graph | undefined> {
  try {
    const g = await refreshGraph($, full, { write: false })
    if (!g) return g
    const root = await cwd($)
    return await locked(async () => {
      await restoreIndex($, root)
      const latest = await freshGraph($, root)
      for (const n of Object.values(latest.nodes)) {
        if (n.id.startsWith('session:')) g.nodes[n.id] = n
        else if (n.note && n.kind !== 'symbol' && g.nodes[n.id] && !g.nodes[n.id]!.note) g.nodes[n.id]!.note = n.note
      }
      for (const e of latest.edges) if (e.kind === 'decided-in' && g.nodes[e.from] && g.nodes[e.to] && !g.edges.some(x => x.kind === e.kind && x.from === e.from && x.to === e.to)) g.edges.push(e)
      await saveGraph($, g)
      return g
    })
  } catch { return undefined }
}

async function sessionId($: EngineInterface): Promise<string> {
  const s = await getKey($, SESSION_KEY)
  if (typeof s === 'string' && s) return s
  const id = `s${Date.now().toString(36)}`
  await setKey($, SESSION_KEY, id)
  return id
}

/** Session start: a fresh session id. The pending-retro mark from the last session end stays until a retro runs. */
export async function knowledgeSessionStart($: EngineInterface): Promise<void> {
  await restoreIndex($, await cwd($))
  await setKey($, SESSION_KEY, `s${Date.now().toString(36)}`)
}

/** Session end: mark a retro pending when none ran this session. */
export async function knowledgeSessionEnd($: EngineInterface): Promise<void> {
  const id = await sessionId($)
  if ((await getKey($, RAN_KEY)) !== id) await setKey($, PENDING_KEY, id)
}

const CAPTURE = 'Capture: add (topic, paths, note) for a new area; term for a defined term; approve {vision} for a stated goal; retro at wrap-up. Say one line: noted: X.'

type Last = NonNullable<KnowStats['last']>
async function readLast($: EngineInterface): Promise<Last | undefined> {
  try {
    const v = (await $.store.get(LAST_KEY)) as Partial<Last> | undefined
    return v && (v.op === 'read' || v.op === 'write') && typeof v.at === 'number' ? { op: v.op, at: v.at } : undefined
  } catch { return undefined }
}
async function writeLast($: EngineInterface, op: Last['op']): Promise<void> {
  try { await $.store.set(LAST_KEY, { op, at: Date.now() }) } catch { /* no store */ }
}
function ago(at: number): string {
  const sec = Math.max(0, Math.round((Date.now() - at) / 1000))
  return sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.floor(sec / 60)}m ago` : sec < 86400 ? `${Math.floor(sec / 3600)}h ago` : `${Math.floor(sec / 86400)}d ago`
}

/** The section: vision, direction, last 5 decisions, top-level areas (≤ 2048 bytes), a capture line, and a pending-retro line when set. */
export async function knowledgeSection($: EngineInterface): Promise<string> {
  const root = await cwd($)
  const g = await cachedGraph($, root)
  const [vision, direction, decisions] = await Promise.all([VISION, DIRECTION, DECISIONS].map(f => readFile($, `${root}/${f}`)))
  const top = Object.values(g?.nodes ?? {}).filter(n => n.kind === 'folder' && !n.id.includes('/'))
  const areas = [...top.filter(n => n.note), ...top.filter(n => !n.note)].slice(0, 12).map(n => (n.note ? `${n.id} — ${oneLine(n.note).slice(0, 60)}` : n.id))
  const pending = await getKey($, PENDING_KEY)
  const extra = [CAPTURE, ...(typeof pending === 'string' && pending ? [`Retro pending for session ${pending}: run /helm:retro.`] : [])]
  const v = (vision ?? '').split('\n').map(l => l.trim().replace(/^- /, '')).filter(Boolean).join('; ')
  const budget = 2048 - bytesOf(extra.join('\n')) - 1
  return [memorySummary({ vision: v, direction: oneLine(direction ?? ''), decisions, areas }, budget), ...extra].join('\n')
}

async function countTables($: EngineInterface, root: string): Promise<number> {
  try {
    const l = (await Promise.resolve($.fs.list(`${root}/${TABLES_DIR}`))) as unknown[]
    return (Array.isArray(l) ? l : []).map(e => (typeof e === 'string' ? e : (e as { name?: unknown } | null)?.name))
      .filter((n): n is string => typeof n === 'string' && /\.csv$/i.test(n) && !n.startsWith('.')).length
  } catch { return 0 }
}

export async function knowledgeStats($: EngineInterface, given?: string[]): Promise<KnowStats | undefined> {
  const root = await cwd($)
  const g = await cachedGraph($, root)
  if (!g && (await readIndex($, root)) === undefined && (await readFile($, `${root}/${VISION}`)) === undefined) return undefined
  const ns = g ? noted(g) : []
  const e: Entry[] = ns.map(n => ({ topic: n.id, paths: [n.id], note: n.note ?? '' }))
  const ok = await existing($, root, e.map(x => x.paths[0]!))
  return {
    entries: e.length,
    bytes: bytesOf(ns.map(n => n.note).join('\n')),
    coverage: coverage(e, await trackedFiles($, root, given)),
    stale: stale(e, p => ok.has(p)).length,
    tables: await countTables($, root),
    last: await readLast($),
  }
}

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',').map(x => x.trim()) : []
const asText = (v: unknown) => (typeof v === 'string' ? oneLine(v) : '')
const dash = (s: string) => oneLine(s).replace(/ — /g, ' - ')
const strs = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map(x => dash(String(x))).filter(Boolean)
const cap = (s: string, n = 3000) => (s.length > n ? `${s.slice(0, n)}\n…` : s)

async function writeVision($: EngineInterface, root: string, text: string): Promise<string> {
  if (!text) return 'Need text.'
  const cur = (await readStrict($, `${root}/${VISION}`)) ?? ''
  const key = (l: string) => l.trim().replace(/^- /, '').trim().toLowerCase()
  if (cur.split('\n').some(l => key(l) === text.toLowerCase())) return `noted: ${text}`
  await $.fs.write(`${root}/${VISION}`, `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}- ${text}\n`)
  return `noted: ${text}`
}

async function writeTerm($: EngineInterface, root: string, term: string, def: string): Promise<string> {
  if (!term || !def) return 'Need a term and a definition.'
  const cur = (await readStrict($, `${root}/${GLOSSARY_FILE}`)) ?? `# ${root.split('/').filter(Boolean).pop() ?? 'Glossary'}\n\n## Language\n`
  const head = `**${term}**:`.toLowerCase()
  const lines = cur.replace(/\n+$/, '').split('\n')
  const at = lines.findIndex(l => l.toLowerCase().startsWith(head))
  if (at >= 0) {
    let end = at + 1
    while (end < lines.length && lines[end]!.trim() !== '') end++
    const keep = lines.slice(at + 1, end).filter(l => l.startsWith('_Avoid_:'))
    lines.splice(at, end - at, `**${term}**:`, def, ...keep)
  } else {
    let h = lines.findIndex(l => l.trim() === '## Language')
    if (h < 0) { lines.push('', '## Language'); h = lines.length - 1 }
    let end = h + 1
    while (end < lines.length && !lines[end]!.startsWith('## ')) end++
    while (end > h + 1 && lines[end - 1]!.trim() === '') end--
    const after = end < lines.length
    lines.splice(end, 0, '', `**${term}**:`, def, ...(after && lines[end]!.trim() !== '' ? [''] : []))
  }
  await $.fs.write(`${root}/${GLOSSARY_FILE}`, lines.join('\n') + '\n')
  return `noted: ${term}`
}

/** Decisions in an old session file's "## Decisions" list. */
function sessionDecisions(md: string, name: string, fallback: string): Decision[] {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(name)?.[0] ?? fallback
  const session = name.replace(/\.md$/, '').slice(11) || name
  const out: Decision[] = []
  let on = false
  for (const l of md.split('\n')) {
    if (l.startsWith('## ')) { on = l.trim() === '## Decisions'; continue }
    const m = on ? /^- (.+?) — why: (.*?)(?: — files: (.*))?$/.exec(l.trim()) : null
    if (m) out.push({ date, text: m[1]!, why: m[2]!, files: (m[3] ?? '').split(',').map(f => f.trim()).filter(Boolean), session })
  }
  return out
}

/** Save the retro: session file, decisions, retention (fold the oldest into decisions.md), then the graph. */
async function writeRetro($: EngineInterface, root: string, args: Record<string, unknown>): Promise<string> {
  const current = await sessionId($)
  const given = asText(args.session)
  const id = given || current
  if (!/^[\w.-]+$/.test(id)) return 'Error: bad session id.'
  const dateArg = asText(args.date)
  if (dateArg && !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) return 'Error: date must be YYYY-MM-DD.'
  const date = dateArg || new Date().toISOString().slice(0, 10)
  const raw = Array.isArray(args.decisions) ? args.decisions : []
  const decisions = raw.map(d => (typeof d === 'string' ? { text: d } : (d ?? {})) as { text?: unknown; why?: unknown; files?: unknown })
    .map(d => ({ text: dash(String(d.text ?? '')), why: dash(String(d.why ?? '')) || '-', files: asList(d.files).map(cleanPath).filter(Boolean) }))
    .filter(d => d.text)
  const deadEnds = strs(args.deadEnds), open = strs(args.open)
  if (!decisions.length && !deadEnds.length && !open.length) return 'Error: retro needs at least one decision, dead end or open question.'
  const pr = (args.proposals ?? {}) as { vision?: unknown; direction?: unknown }
  const retro: Retro = { session: id, date, decisions, deadEnds, open, proposals: { vision: asText(pr.vision) || undefined, direction: asText(pr.direction) || undefined } }
  const dir = `${root}/${SESSIONS_DIR}`
  let dec = (await readStrict($, `${root}/${DECISIONS}`)) ?? ''
  const names = await listNames($, dir)
  const exact = new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.md$`)
  const file = names.find(n => exact.test(n)) ?? `${date}-${id}.md`
  await $.fs.write(`${dir}/${file}`, formatSession(retro, filesFromFeed((Array.isArray(args.feed) ? args.feed : []) as never)))
  dec = appendDecisions(dec, decisions.map(d => ({ date, text: d.text, why: d.why, files: d.files, session: id })))
  let folded = 0
  const { fold } = retainSessions([...new Set([...names, file])].filter(n => /\.md$/.test(n)))
  for (const n of fold) {
    const md = await readStrict($, `${dir}/${n}`)
    if (md === undefined) continue
    const next = appendDecisions(dec, sessionDecisions(md, n, date))
    if (await removeFile($, `${dir}/${n}`)) { dec = next; folded++ }
  }
  if (dec) await $.fs.write(`${root}/${DECISIONS}`, dec)
  await locked(async () => {
    const g = await freshGraph($, root)
    g.nodes[`session:${id}`] = { id: `session:${id}`, kind: 'file', path: `${SESSIONS_DIR}/${file}`, name: id }
    await saveGraph($, g)
  })
  if (!given || given === current) {
    await setKey($, RAN_KEY, current)
    await setKey($, PENDING_KEY, '')
  }
  const t = Array.isArray(args.touched) ? (args.touched as { path?: unknown }[]).map(x => String(x?.path ?? '')).filter(Boolean) : undefined
  const nFiles = new Set(t ?? (() => { const f = filesFromFeed((Array.isArray(args.feed) ? args.feed : []) as never); return [...f.read, ...f.edited].map(x => x[0]) })()).size
  return `${formatReceipt(retro, nFiles)}\nretro saved: ${decisions.length} decisions, session ${id}${folded ? `, folded ${folded} old sessions` : ''}`
}

async function whyNode($: EngineInterface, root: string, node: string): Promise<string> {
  if (!node) return 'Need a node.'
  const g = await loadGraph($)
  const sessions = new Set((g?.edges ?? []).filter(e => e.kind === 'decided-in' && e.from === node).map(e => e.to.replace(/^session:/, '')))
  const ds = parseDecisions((await readFile($, `${root}/${DECISIONS}`)) ?? '')
    .filter(d => sessions.has(d.session) || d.files.some(f => f === node || f.startsWith(`${node}/`)))
  return ds.length ? cap(ds.map(formatDecision).join('\n')) : `No decisions for ${node}.`
}

async function lspRefs($: EngineInterface, root: string, g: Graph, symbol: string): Promise<string> {
  try {
    const n = g.nodes[symbol] ?? Object.values(g.nodes).find(x => x.kind === 'symbol' && x.name === symbol)
    if (!n || n.kind !== 'symbol') return `No symbol "${symbol}".`
    const line = (await readFile($, `${root}/${n.path}`))?.split('\n')[(n.line ?? 1) - 1] ?? ''
    const r = await $.tool.call('LSP', { operation: 'findReferences', filePath: `${root}/${n.path}`, line: n.line ?? 1, character: Math.max(0, line.indexOf(n.name ?? '')) + 1 } as never)
    const text = typeof r === 'string' ? r : JSON.stringify((r as { result?: unknown } | undefined)?.result ?? r)
    return text ? cap(text) : 'LSP unavailable'
  } catch { return 'LSP unavailable' }
}

async function query($: EngineInterface, root: string, action: string, args: Record<string, unknown>): Promise<string> {
  const g = (await cachedGraph($, root)) ?? (await refreshKnowledgeGraph($))
  if (!g) return 'No graph yet.'
  if (action === 'graph') {
    const id = cleanPath(asText(args.node))
    if (!g.nodes[id]) return `No node "${id}". Try find.`
    const r = neighbours(g, id, Math.min(3, Math.max(1, Number(args.depth) || 1)))
    return cap(formatSubgraph(r) || `${id}: no edges`)
  }
  if (action === 'path') {
    const p = shortestPath(g, cleanPath(asText(args.from)), cleanPath(asText(args.to)))
    return p ? p.join(' → ') : 'No path.'
  }
  if (action === 'find') {
    const ns = findNodes(g, asText(args.text))
    return ns.length ? cap(ns.map(n => `${n.id} (${n.kind}${n.note ? `, ${n.note}` : ''})`).join('\n')) : 'No match.'
  }
  return lspRefs($, root, g, asText(args.symbol))
}

/**
 * The tool action. args: action, topic/paths/note (add), topic (remove), term/text (term), text (vision, find),
 * node/depth (graph, why), from/to (path), symbol (refs), decisions/deadEnds/open/proposals/session/date (retro), vision/direction (approve),
 * spec: text, name?, body? / unspec: n | name | text / specs: name?.
 */
export async function knowledgeSet($: EngineInterface, args: Record<string, unknown>): Promise<string> {
  const action = asText(args.action)
  const op: Last['op'] | undefined = (KNOW_READ as readonly string[]).includes(action) ? 'read'
    : (KNOW_WRITE as readonly string[]).includes(action) ? 'write' : undefined
  const root = await cwd($)
  const out = await (async (): Promise<string> => {
    try { return await run() } catch (e) { return `Error: ${e instanceof Error ? e.message : String(e)}` }
    async function run(): Promise<string> {
    switch (action) {
      case 'add': {
        const x = clamp({ topic: asText(args.topic), paths: asList(args.paths), note: asText(args.note) })
        if (!x.topic || !x.paths.length) return 'Need a topic and at least one path.'
        return locked(async () => {
          const idx = (await readStrict($, `${root}/${INDEX}`)) ?? (await readStrict($, `${root}/${INDEX}.migrated`)) ?? ''
          await $.fs.write(`${root}/${INDEX}`, formatIndex(upsert(parseIndex(idx), x)))
          await removeFile($, `${root}/${INDEX}.migrated`)
          const g = await freshGraph($, root)
          await saveGraph($, g)
          return `noted: ${x.topic}`
        })
      }
      case 'remove': {
        const t = asText(args.topic)
        return locked(async () => {
          const idx = (await readStrict($, `${root}/${INDEX}`)) ?? (await readStrict($, `${root}/${INDEX}.migrated`))
          const es = parseIndex(idx ?? '')
          const left = removeEntry(es, t)
          const g = await loadGraph($)
          const hit = g ? noted(g).filter(n => sameTopic(n.note!.split(': ')[0]!, t)) : []
          if (left.length === es.length && !hit.length) return `No entry "${t}".`
          if (left.length !== es.length) {
            await $.fs.write(`${root}/${INDEX}`, formatIndex(left))
            await removeFile($, `${root}/${INDEX}.migrated`)
          }
          const fresh = await freshGraph($, root)
          for (const n of noted(fresh).filter(n => sameTopic(n.note!.split(': ')[0]!, t))) delete n.note
          await saveGraph($, fresh)
          return `removed: ${t}`
        })
      }
      case 'stale': {
        const g = await cachedGraph($, root)
        const ns = g ? noted(g) : []
        const ok = await existing($, root, ns.map(n => n.id))
        const st = ns.filter(n => !ok.has(n.id)).map(n => n.note!.split(': ')[0]!)
        return st.length ? `Stale: ${st.join(', ')}` : 'No stale entries.'
      }
      case 'status': {
        const st = await knowledgeStats($, Array.isArray(args.tracked) ? args.tracked.map(String) : undefined)
        if (!st) return 'no knowledge yet'
        const last = st.last ? `, last ${st.last.op} ${ago(st.last.at)}` : ''
        return `${st.entries} entries, ${st.bytes} bytes, ${st.coverage}% coverage, ${st.stale} stale${last}`
      }
      case 'vision': return writeVision($, root, asText(args.text))
      case 'term': return writeTerm($, root, asText(args.term), asText(args.text))
      case 'graph': case 'path': case 'find': case 'refs': return query($, root, action, args)
      case 'why': return whyNode($, root, cleanPath(asText(args.node)))
      case 'retro': return writeRetro($, root, args)
      case 'approve': {
        const v = asText(args.vision), d = asText(args.direction)
        if (!v && !d) return 'Need vision or direction.'
        if (v) await writeVision($, root, v)
        if (d) await $.fs.write(`${root}/${DIRECTION}`, `${d}\n`)
        return `noted: ${v || d}`
      }
      case 'spec': {
        const text = asText(args.text), name = asText(args.name), body = typeof args.body === 'string' ? args.body.trim() : ''
        if (!text) return 'Need text.'
        if (name && !slug(name)) return 'Bad name.'
        if (name && !body) return 'Need body for a doc.'
        return locked(async () => {
          const cur = parseSpecs((await readStrict($, `${root}/${SPECS}`)) ?? '')
          await $.fs.write(`${root}/${SPECS}`, formatSpecs(addSpec(cur, name ? { text, name } : { text })))
          if (name) await $.fs.write(`${root}/${SPECS_DIR}/${slug(name)}.md`, `# ${name}\n\n${body}\n`)
          return `noted: ${text}`
        })
      }
      case 'unspec': {
        const ref = args.n !== undefined && args.n !== '' ? String(args.n) : asText(args.name) || asText(args.text)
        return locked(async () => {
          const cur = parseSpecs((await readStrict($, `${root}/${SPECS}`)) ?? '')
          const r = removeSpec(cur, ref)
          if (!r.removed) return `No spec matches: ${ref}`
          await $.fs.write(`${root}/${SPECS}`, formatSpecs(r.specs))
          if (r.removed.name) await removeFile($, `${root}/${SPECS_DIR}/${slug(r.removed.name)}.md`)
          return `removed: ${r.removed.text}`
        })
      }
      case 'agents': {
        const ds = parseDecisions((await readFile($, `${root}/${DECISIONS}`)) ?? '')
        const files = (await listNames($, `${root}/${AGENTS_DIR}`)).filter(n => /\.md$/.test(n))
        const mds = await Promise.all(files.map(n => readFile($, `${root}/${AGENTS_DIR}/${n}`)))
        const ok = await existing($, root, [...new Set(ds.flatMap(d => d.files))])
        const declined = parseDeclined((await readFile($, `${root}/${AGENT_DECLINED}`)) ?? '')
        const hot = hotFiles(ds, { exists: f => ok.has(f), owned: ownedFiles(mds.map(m => m ?? '')), declined })
        return formatHot(hot, files.map(n => n.slice(0, -3)), await teFacts($, root, hot.map(h => h.file)))
      }
      case 'agent': {
        const name = asText(args.name), body = typeof args.body === 'string' ? args.body : ''
        const names = (await listNames($, `${root}/${AGENTS_DIR}`)).filter(n => /\.md$/.test(n)).map(n => n.slice(0, -3))
        const why = validateAgent(name, body, names)
        if (why) return `Error: ${why}`
        const file = `${AGENTS_DIR}/${name}.md`
        if ((await readFile($, `${root}/${file}`)) !== undefined) return 'Error: name exists'
        await $.fs.write(`${root}/${file}`, body)
        return `Saved ${file}`
      }
      case 'agent-decline': {
        const paths = asList(args.paths).map(cleanPath).filter(Boolean)
        if (!paths.length) return 'Need paths.'
        const ds = parseDecisions((await readFile($, `${root}/${DECISIONS}`)) ?? '')
        const pairs = paths.map(p => [p, ds.filter(d => d.files.includes(p)).length] as [string, number])
        const prev = (await readStrict($, `${root}/${AGENT_DECLINED}`)) ?? ''
        await $.fs.write(`${root}/${AGENT_DECLINED}`, formatDeclined(prev, pairs, new Date().toISOString().slice(0, 10)))
        return `Declined ${pairs.length} file(s).`
      }
      case 'specs': {
        const name = asText(args.name)
        if (name && !slug(name)) return 'Bad name.'
        if (name) return (await readStrict($, `${root}/${SPECS_DIR}/${slug(name)}.md`)) ?? `No doc named ${name}.`
        const cur = parseSpecs((await readStrict($, `${root}/${SPECS}`)) ?? '')
        return formatChecklist(cur)
      }
      default:
        return 'Use add, remove, stale, status, vision, term, graph, path, find, why, refs, retro, approve, spec, unspec, specs, agents, agent or agent-decline.'
    }
    }
  })()
  if (op) await writeLast($, op)
  return out
}
