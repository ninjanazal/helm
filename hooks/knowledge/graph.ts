import type { EngineInterface } from 'claude-code'
import { extract, family } from './extract'
import { LOCAL_DIR, projectRoot } from '../root'

export type Node = { id: string; kind: 'file' | 'folder' | 'symbol'; path: string; name?: string; line?: number; note?: string; hash?: string; imports?: string[] }
export type Edge = { from: string; to: string; kind: 'imports' | 'defines' | 'references' | 'cochange' | 'decided-in'; tag: 'declared' | 'inferred'; weight?: number }
export type Graph = { version: 1; nodes: Record<string, Node>; edges: Edge[]; builtAt: number }
type In = { path: string; hash: string; text: string }

export const GRAPH_FILE = `${LOCAL_DIR}/graph.json`
const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', '.git', 'target'])
const MAX_FILE = 512 * 1024
const MAX_GRAPH = 2 * 1024 * 1024
const EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'cs', 'c', 'h', 'cpp', 'hpp', 'swift', 'scala', 'dart', 'php', 'clj', 'el', 'lisp', 'scm', 'sh', 'bash', 'zsh', 'fish', 'md', 'mdx', 'rst']

const skipped = (path: string, text: string) => path.split('/').some(s => SKIP.has(s)) || text.length > MAX_FILE || text.includes('\0')
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/** Resolve a relative import spec to a known path; bare specs give undefined. */
export function resolveImport(from: string, spec: string, paths: Set<string>): string | undefined {
  if (!spec.startsWith('.')) return undefined
  const parts = [...dirOf(from).split('/').filter(Boolean)]
  for (const s of spec.split('/')) {
    if (s === '..') parts.pop()
    else if (s && s !== '.') parts.push(s)
  }
  const base = parts.join('/')
  const own = from.split('.').pop() ?? ''
  const exts = [own, ...EXTS]
  const cands = [base, ...exts.map(e => `${base}.${e}`), ...exts.map(e => `${base}/index.${e}`)]
  return cands.find(c => paths.has(c))
}

/** Co-change pairs from `git log --name-only --format=%x00` output: last 300 commits, commits over 20 files skipped. */
export function cochangePairs(log: string, minCount = 3): [string, string, number][] {
  const counts = new Map<string, number>()
  for (const c of String(log ?? '').split('\0').slice(0, 300)) {
    const files = [...new Set(c.split('\n').map(l => l.trim()).filter(Boolean))].sort()
    if (files.length < 2 || files.length > 20) continue
    for (let i = 0; i < files.length; i++) for (let j = i + 1; j < files.length; j++) {
      const k = `${files[i]}\0${files[j]}`
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  }
  return [...counts].filter(([, n]) => n >= minCount).map(([k, n]) => { const [a, b] = k.split('\0'); return [a!, b!, n] as [string, string, number] })
}

/** Build or incrementally update the graph; only files whose hash differs from prev are re-extracted. */
export function buildGraph(files: In[], prev?: Graph, cochange?: [string, string, number][]): Graph {
  const live = files.filter(f => !skipped(f.path, f.text))
  const paths = new Set(live.map(f => f.path))
  const nodes: Record<string, Node> = {}
  const edges: Edge[] = []
  const changed = new Set<string>()

  for (const f of live) {
    const old = prev?.nodes[f.path]
    if (old && old.kind === 'file' && old.hash === f.hash) {
      nodes[f.path] = old
      continue
    }
    changed.add(f.path)
    const ex = family(f.path) ? extract(f.path, f.text) : { symbols: [], imports: [] }
    nodes[f.path] = { id: f.path, kind: 'file', path: f.path, hash: f.hash, imports: ex.imports }
    for (const s of ex.symbols) {
      const id = `${f.path}#${s.name}`
      nodes[id] = { id, kind: 'symbol', path: f.path, name: s.name, line: s.line, note: s.kind }
    }
  }
  if (prev) for (const n of Object.values(prev.nodes)) {
    if (n.kind === 'symbol' && paths.has(n.path) && !changed.has(n.path)) nodes[n.id] = n
  }
  for (const f of live) for (let d = dirOf(f.path); d; d = dirOf(d)) nodes[d] ??= { id: d, kind: 'folder', path: d }

  // Derived edges for every file: defines and imports come from node data, so new targets resolve.
  for (const n of Object.values(nodes)) {
    if (n.kind === 'symbol') edges.push({ from: n.path, to: n.id, kind: 'defines', tag: 'declared' })
    if (n.kind === 'file') for (const spec of n.imports ?? []) {
      const to = resolveImport(n.path, spec, paths)
      if (to && to !== n.path) edges.push({ from: n.path, to, kind: 'imports', tag: 'declared' })
    }
  }
  // References: changed files scan fresh text; unchanged files keep their old edges.
  const byName = new Map<string, string[]>()
  for (const n of Object.values(nodes)) {
    if (n.kind !== 'symbol' || (n.name?.length ?? 0) < 4) continue
    const l = byName.get(n.name!)
    if (l) l.push(n.id)
    else byName.set(n.name!, [n.id])
  }
  for (const f of live) {
    if (!changed.has(f.path)) continue
    for (const tok of new Set(f.text.match(/[A-Za-z_$][\w$]*/g) ?? [])) {
      for (const id of byName.get(tok) ?? []) {
        if (nodes[id]!.path !== f.path) edges.push({ from: f.path, to: id, kind: 'references', tag: 'inferred' })
      }
    }
  }
  if (prev) for (const e of prev.edges) {
    if (e.kind === 'references' && nodes[e.from] && !changed.has(e.from) && nodes[e.to]) edges.push(e)
  }
  for (const [a, b, w] of cochange ?? []) {
    if (nodes[a]?.kind === 'file' && nodes[b]?.kind === 'file') edges.push({ from: a, to: b, kind: 'cochange', tag: 'inferred', weight: w })
  }
  return { version: 1, nodes, edges, builtAt: Date.now() }
}

/** Shrink a graph under maxBytes: drop symbols (and their edges), then reference edges, cochange edges, file imports. */
export function capGraph(g: Graph, maxBytes = MAX_GRAPH): Graph {
  const big = (x: Graph) => JSON.stringify(x).length > maxBytes
  if (!big(g)) return g
  const nodes = Object.fromEntries(Object.entries(g.nodes).filter(([, n]) => n.kind !== 'symbol'))
  let cur: Graph = { ...g, nodes, edges: g.edges.filter(e => nodes[e.from] && nodes[e.to]) }
  for (const kind of ['references', 'cochange'] as const) {
    if (!big(cur)) return cur
    cur = { ...cur, edges: cur.edges.filter(e => e.kind !== kind) }
  }
  if (!big(cur)) return cur
  return { ...cur, nodes: Object.fromEntries(Object.entries(cur.nodes).map(([k, n]) => [k, n.imports ? { ...n, imports: [] } : n])) }
}

// ---- engine glue: every call is guarded and falls back ----

async function root($: EngineInterface): Promise<string> {
  return projectRoot($)
}
function readText($: EngineInterface, p: string): Promise<string | undefined> {
  return Promise.resolve($.fs.read(p)).then(String).catch(() => undefined)
}

async function git($: EngineInterface, cwd: string, args: string[]): Promise<string | undefined> {
  try {
    const r = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 15000 })
    return r.exitCode === 0 ? String(r.stdout) : undefined
  } catch { return undefined }
}

function hashText(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return `w:${h.toString(16)}`
}

async function walk($: EngineInterface, cwd: string, rel = '', depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > 12 || out.length > 20000) return out
  let l: unknown
  try { l = await Promise.resolve($.fs.list(rel ? `${cwd}/${rel}` : cwd)) } catch { return out }
  for (const e of Array.isArray(l) ? l : []) {
    const name = typeof e === 'string' ? e : (e as { name?: unknown } | null)?.name
    if (typeof name !== 'string' || SKIP.has(name) || name.startsWith('.')) continue
    const isDir = name.endsWith('/') || (typeof e === 'object' && e !== null && ((e as { isDirectory?: unknown }).isDirectory === true || (e as { type?: unknown }).type === 'directory'))
    const clean = name.replace(/\/+$/, '')
    const p = rel ? `${rel}/${clean}` : clean
    if (isDir) await walk($, cwd, p, depth + 1, out)
    else out.push(p)
  }
  return out
}

/** Load the saved graph, or undefined when missing or unreadable. */
export async function loadGraph($: EngineInterface): Promise<Graph | undefined> {
  try {
    const t = await readText($, `${await root($)}/${GRAPH_FILE}`)
    const g = t ? (JSON.parse(t) as Graph) : undefined
    return g && g.version === 1 && g.nodes && Array.isArray(g.edges) ? g : undefined
  } catch { return undefined }
}

/** Write graph.json; never throws. */
export async function saveGraph($: EngineInterface, g: Graph): Promise<void> {
  try { await $.fs.write(`${await root($)}/${GRAPH_FILE}`, JSON.stringify(g)) } catch {}
}

/** Rebuild the graph (changed files only unless full), write graph.json unless opts.write is false, and return it; never throws. */
export async function refreshGraph($: EngineInterface, full = false, opts: { write?: boolean } = {}): Promise<Graph | undefined> {
  try {
    const cwd = await root($)
    const prev = full ? undefined : await loadGraph($)
    const ls = await git($, cwd, ['ls-files', '-s'])
    let listed: { path: string; hash?: string }[]
    if (ls !== undefined) {
      const tracked = new Map<string, string>()
      for (const l of ls.split('\n')) {
        const m = /^\d+ (\w+) \d\t(.+)$/.exec(l)
        if (m) tracked.set(m[2]!, m[1]!)
      }
      // Modified and untracked files: the index hash is stale or missing, so hash the working text.
      const dirty = await git($, cwd, ['ls-files', '-m', '-o', '--exclude-standard'])
      for (const p of (dirty ?? '').split('\n').filter(Boolean)) tracked.delete(p)
      listed = [...tracked].map(([path, hash]) => ({ path, hash }))
      for (const p of new Set((dirty ?? '').split('\n').filter(Boolean))) listed.push({ path: p })
    } else listed = (await walk($, cwd)).map(path => ({ path }))
    const files: In[] = []
    for (const f of listed) {
      if (f.path.split('/').some(s => SKIP.has(s))) continue
      if (f.hash && prev?.nodes[f.path]?.hash === f.hash) { files.push({ path: f.path, hash: f.hash, text: '' }); continue }
      const text = await readText($, `${cwd}/${f.path}`)
      if (text === undefined) continue
      const hash = f.hash ?? hashText(text)
      if (!f.hash && prev?.nodes[f.path]?.hash === hash) { files.push({ path: f.path, hash, text: '' }); continue }
      files.push({ path: f.path, hash, text })
    }
    const log = ls !== undefined ? await git($, cwd, ['log', '-300', '--name-only', '--format=%x00']) : undefined
    const g = capGraph(buildGraph(files, prev, log !== undefined ? cochangePairs(log) : undefined))
    if (opts.write !== false) await saveGraph($, g)
    return g
  } catch { return undefined }
}

// ---- queries ----

const NEIGH_CAP = 60

/** Nodes within `depth` hops of id (undirected, optional edge kinds), capped at 60, with the edges between them. */
export function neighbours(g: Graph, id: string, depth = 1, kinds?: Edge['kind'][]): { nodes: Node[]; edges: Edge[] } {
  if (!g.nodes[id]) return { nodes: [], edges: [] }
  const es = kinds ? g.edges.filter(e => kinds.includes(e.kind)) : g.edges
  const seen = new Set([id])
  let front = [id]
  for (let d = 0; d < depth && seen.size < NEIGH_CAP; d++) {
    const next: string[] = []
    for (const e of es) for (const [a, b] of [[e.from, e.to], [e.to, e.from]] as const) {
      if (front.includes(a) && !seen.has(b) && g.nodes[b] && seen.size < NEIGH_CAP) { seen.add(b); next.push(b) }
    }
    front = next
  }
  return { nodes: [...seen].map(i => g.nodes[i]!), edges: es.filter(e => seen.has(e.from) && seen.has(e.to)) }
}

/** Shortest undirected path of node ids (BFS, max depth 8), or undefined. */
export function shortestPath(g: Graph, from: string, to: string): string[] | undefined {
  if (!g.nodes[from] || !g.nodes[to]) return undefined
  const adj = new Map<string, string[]>()
  for (const e of g.edges) {
    const push = (k: string, v: string) => { const l = adj.get(k); if (l) l.push(v); else adj.set(k, [v]) }
    push(e.from, e.to)
    push(e.to, e.from)
  }
  const prev = new Map<string, string>([[from, from]])
  let front = [from]
  for (let d = 0; d < 8 && front.length; d++) {
    const next: string[] = []
    for (const a of front) for (const b of adj.get(a) ?? []) {
      if (prev.has(b)) continue
      prev.set(b, a)
      if (b === to) {
        const out = [b]
        while (out[0] !== from) out.unshift(prev.get(out[0]!)!)
        return out
      }
      next.push(b)
    }
    front = next
  }
  return from === to ? [from] : undefined
}

/** Nodes matching any whitespace-separated token of text in id, name or note, best match first, case-insensitive. */
export function findNodes(g: Graph, text: string, limit = 20): Node[] {
  const tokens = [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))]
  if (!tokens.length) return []
  return Object.values(g.nodes)
    .map(n => {
      const hay = [n.id, n.name, n.note].map(s => s?.toLowerCase() ?? '')
      return { n, score: tokens.filter(t => hay.some(h => h.includes(t))).length }
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || +(a.n.kind === 'symbol') - +(b.n.kind === 'symbol') || a.n.id.length - b.n.id.length || (a.n.id < b.n.id ? -1 : 1))
    .slice(0, limit)
    .map(x => x.n)
}

/** One line per edge: `a —kind→ b [tag]`. */
export function formatSubgraph(r: { edges: Edge[] }): string {
  return r.edges.map(e => `${e.from} —${e.kind}→ ${e.to} [${e.tag}]`).join('\n')
}
