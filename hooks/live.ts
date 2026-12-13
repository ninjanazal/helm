import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'
import { inHerdr } from './herdr'
import { engineIo } from './task'
import type { Io } from './task'

/**
 * Coordination between sessions in one repo. Every session keeps an entry in `<git-common-dir>/helm/live.json`:
 * its title, state (working | idle | waiting), the files it touched (with the first time it touched each), the
 * signals it raised and whom it waits for. From those entries helm infers who must wait: the session that touched
 * a file first owns it while it is not idle. The waiting session's Edit/Write is denied until the owner goes idle,
 * raises a signal the waiter names, a cycle is resolved (lowest id goes first), the owner stops refreshing (60 s),
 * or the waiter has been blocked for 3 minutes.
 * The top half is pure (tested over plain data); the bottom half is the engine glue and never throws.
 */

/** An entry is dropped from the file after this long without a write. */
export const LIVE_TTL_MS = 10 * 60 * 1000
/** A session that has not refreshed its entry for this long (it does every 5 s) counts as dead: it blocks nobody. */
export const DEAD_MS = 60 * 1000
/** The longest a session stays blocked before it is let through. */
/** A peer shown in the band must have refreshed this recently. */
const SHOWN_MS = 15 * 1000
export const MAX_WAIT_MS = 3 * 60 * 1000
export const LIVE_FILE = 'helm/live.json'

export type State = 'working' | 'idle' | 'waiting'
export type Touch = { path: string; at: number; edited: boolean }
export type LiveEntry = {
  root: string
  /** Last write (heartbeat); an entry older than DEAD_MS is a dead session. */
  at: number
  title: string
  state: State
  /** When `state` last changed. */
  since: number
  waitingOn: string[]
  /** Paths this session was denied; what a bare `wait` waits for. */
  wants: string[]
  signals: Record<string, number>
  /** peer id -> time this session was cleared to go ahead of that peer (valid while the peer's `since` is not newer). */
  grants: Record<string, number>
  /** Signal names this session waits for; kept while it is idle so a signal can wake it, cleared when its wait goes. */
  awaits: string[]
  /** Herdr pane that hosts this session (HERDR_PANE_ID), to wake it with `herdr agent prompt`. */
  pane?: string
  blockedSince?: number
  touched: Touch[]
}
export type Live = Record<string, LiveEntry>
export type Blocker = { id: string; title: string }

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const stamps = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {}
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, t] of Object.entries(v)) if (typeof t === 'number') out[k] = t
  return out
}

/** One entry from parsed JSON; old entries ({root, paths, at}) read as idle sessions that edited those paths. */
function toEntry(v: unknown): LiveEntry | undefined {
  const e = v as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || typeof e.root !== 'string' || typeof e.at !== 'number') return undefined
  const touched: Touch[] = Array.isArray(e.touched)
    ? e.touched.flatMap((t: unknown) => {
        const x = t as Record<string, unknown>
        return x && typeof x.path === 'string' ? [{ path: x.path, at: num(x.at, e.at as number), edited: x.edited === true }] : []
      })
    : strs(e.paths).map(path => ({ path, at: e.at as number, edited: true }))
  const state: State = e.state === 'working' || e.state === 'waiting' ? e.state : 'idle'
  return {
    root: e.root, at: e.at, title: typeof e.title === 'string' ? e.title : '', state, since: num(e.since, e.at),
    waitingOn: strs(e.waitingOn), awaits: strs(e.awaits), wants: strs(e.wants), signals: stamps(e.signals), grants: stamps(e.grants),
    ...(typeof e.pane === 'string' && e.pane ? { pane: e.pane } : {}),
    ...(typeof e.blockedSince === 'number' ? { blockedSince: e.blockedSince } : {}), touched,
  }
}

/** The registry from its text; anything corrupt reads as empty and bad entries are dropped. */
export function parseLive(text: string | undefined): Live {
  try {
    const raw = JSON.parse(text ?? '')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Live = {}
    for (const [id, v] of Object.entries(raw)) { const e = toEntry(v); if (e) out[id] = e }
    return out
  } catch {
    return {}
  }
}

const fresh = (e: LiveEntry, now: number) => now - e.at <= DEAD_MS
const keep = (e: LiveEntry, now: number) => now - e.at <= LIVE_TTL_MS
const label = (id: string, e: LiveEntry) => e.title || `session ${id}`

export function blank(root: string): LiveEntry {
  return { root, at: 0, title: '', state: 'idle', since: 0, waitingOn: [], awaits: [], wants: [], signals: {}, grants: {}, touched: [] }
}

export function setState(e: LiveEntry, state: State, now: number): LiveEntry {
  return e.state === state ? e : { ...e, state, since: now, ...(state === 'working' || state === 'idle' ? { waitingOn: [] } : {}) }
}

/** Notes a touch; the first time this session touched the path is kept. */
export function touch(e: LiveEntry, path: string, edited: boolean, now: number): LiveEntry {
  const prev = e.touched.find(t => t.path === path)
  const rest = e.touched.filter(t => t.path !== path)
  return { ...e, touched: [...rest, { path, at: prev?.at ?? now, edited: edited || prev?.edited === true }].slice(-80) }
}

/** The registry with this session's entry written (at = now) and every dead entry dropped. */
export function upsert(live: Live, id: string, e: LiveEntry, now: number): Live {
  const out: Live = {}
  for (const [k, v] of Object.entries(live)) if (k !== id && keep(v, now)) out[k] = v
  out[id] = { ...e, at: now }
  return out
}

export const capped = (me: LiveEntry | undefined, now: number) => me?.blockedSince !== undefined && now - me.blockedSince > MAX_WAIT_MS

/** The ids on the wait chain starting at `from` that lead back to `to`, or undefined when the chain does not reach it. */
function chainTo(live: Live, from: string, to: string, now: number, seen = new Set<string>()): string[] | undefined {
  if (from === to) return [from]
  if (seen.has(from)) return undefined
  seen.add(from)
  const p = live[from]
  if (!p || !fresh(p, now)) return undefined
  for (const next of p.waitingOn) {
    const c = chainTo(live, next, to, now, seen)
    if (c) return [from, ...c]
  }
  return undefined
}

/**
 * Who stops `id` from editing `path`. A peer blocks when it is fresh, not idle, edited the path, and touched it
 * before `id` did (ties: lower id first), unless `id` holds a grant from it. When the peer is itself waiting
 * (through others) for `id`, the lowest id in that cycle goes first: `won` lists peers `id` beats that way.
 */
export function scan(live: Live, id: string, path: string, now: number): { blocking: Blocker[]; won: string[] } {
  const me = live[id]
  const mine = me?.touched.find(t => t.path === path && t.edited)
  const blocking: Blocker[] = []
  const won: string[] = []
  for (const [pid, p] of Object.entries(live)) {
    if (pid === id || !fresh(p, now) || p.state === 'idle') continue
    const theirs = p.touched.find(t => t.path === path && t.edited)
    if (!theirs) continue
    if (mine && (mine.at < theirs.at || (mine.at === theirs.at && id < pid))) continue
    if (me && (me.grants[pid] ?? -1) >= p.since) continue
    const cycle = chainTo(live, pid, id, now)
    if (cycle && [...cycle].sort()[0] === id) { won.push(pid); continue }
    blocking.push({ id: pid, title: label(pid, p) })
  }
  return { blocking, won }
}

export type Wait = { go: true; grants: Record<string, number> } | { go: false; on: string[]; text: string }

/** What `wait` answers: go (with the grants it earns), or whom it is still waiting for. */
export function waitCheck(live: Live, id: string, name: string | undefined, now: number): Wait {
  const me = live[id]
  const active = Object.entries(live).filter(([k, p]) => k !== id && fresh(p, now) && p.state !== 'idle')
  if (capped(me, now)) return { go: true, grants: {} }
  if (name) {
    const holders = Object.entries(live).filter(([k, p]) => k !== id && fresh(p, now) && p.signals[name] !== undefined)
    if (holders.length) return { go: true, grants: Object.fromEntries(holders.map(([k]) => [k, now])) }
    if (!active.length) return { go: true, grants: {} }
    return { go: false, on: active.map(([k]) => k), text: `no one raised "${name}" yet; ${active.map(([k, p]) => label(k, p)).join(', ')} still working` }
  }
  const grants: Record<string, number> = {}
  const blockers = new Map<string, string>()
  for (const path of me?.wants ?? []) {
    const s = scan(live, id, path, now)
    for (const k of s.won) grants[k] = now
    for (const b of s.blocking) blockers.set(b.id, `${b.title} on ${path}`)
  }
  if (!blockers.size) return { go: true, grants }
  return { go: false, on: [...blockers.keys()], text: [...blockers.values()].join(', ') }
}

/** The peers the band counts: only those that refreshed within 15 s (they do every 5 s), so the entry a reload or /clear leaves behind does not show as a second session for up to 60 s. */
export const shownPeers = (live: Live, id: string, now: number): [string, LiveEntry][] => others(live, id, now).filter(([, p]) => now - p.at <= SHOWN_MS)

/** Live peers (everyone else) for the deck and the prompt. */
export function others(live: Live, id: string, now: number): [string, LiveEntry][] {
  return Object.entries(live).filter(([k, p]) => k !== id && fresh(p, now))
}

/** The per-turn note for the model: who else is here, and whom it must wait for; '' with no peers. */
export function peersText(live: Live, id: string, now: number): string {
  const peers = others(live, id, now)
  if (!peers.length) return ''
  const me = live[id]
  const rows = peers.map(([k, p]) => {
    const files = p.touched.filter(t => t.edited).map(t => t.path)
    return `- ${label(k, p)} (${p.state})${files.length ? `: ${files.slice(-3).join(', ')}${files.length > 3 ? ` +${files.length - 3}` : ''}` : ''}`
  })
  const mineAndWanted = new Set([...(me?.touched ?? []).map(t => t.path), ...(me?.wants ?? [])])
  const musts: string[] = []
  for (const [k, p] of peers) {
    const path = p.touched.find(t => t.edited && mineAndWanted.has(t.path) && scan(live, id, t.path, now).blocking.some(b => b.id === k))?.path
    if (path) musts.push(`You must wait for ${label(k, p)} before editing ${path}: call mcp__helm__sync wait first.`)
  }
  return ['# Helm: other sessions in this folder', ...rows, ...musts, 'Raise mcp__helm__sync signal <name> when work others depend on is ready.'].join('\n')
}

// ---- engine glue: module state for this session; every export swallows its errors ----

type Ctx = { id: string; common: string; root: string; io: Io; pane: string }

const id = Math.random().toString(36).slice(2, 10)
let ctxP: Promise<Ctx | undefined> | undefined
let mine: LiveEntry | undefined
let seen: Live = {}
let lastKey = ''
/** The files git showed as changed after this session's last Bash call (to see what the next one changed). */
let dirty = new Set<string>()

/** Test helper: forget this session's state. */
export function resetLive(): void { ctxP = undefined; mine = undefined; seen = {}; lastKey = ''; dirty = new Set() }

const hash = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36) }

function ctx($: EngineInterface): Promise<Ctx | undefined> {
  ctxP ??= (async () => {
    // session coordination works inside herdr only; elsewhere every live* call is a no-op
    if (!(await inHerdr($))) return undefined
    const root = await projectRoot($)
    const cwd = await $.session.cwd().catch(() => undefined)
    const r = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { ...(cwd ? { cwd } : {}), timeoutMs: 3000 } as never)
    // no git: sessions on this machine still share a file, one per folder, under /tmp
    const common = r.exitCode === 0 && String(r.stdout ?? '').trim() ? String(r.stdout).trim() : `/tmp/helm-live-${hash(root)}`
    await $.process.run(['mkdir', '-p', `${common}/helm`], { timeoutMs: 3000 } as never)
    dirty = await dirtyNow($)
    const pane = String((await $.process.run(['printenv', 'HERDR_PANE_ID'], { timeoutMs: 3000 }).catch(() => undefined))?.stdout ?? '').trim()
    return { id, common, root, io: engineIo($), pane }
  })().catch(() => undefined)
  return ctxP
}

const readFile = async (c: Ctx) => parseLive(await c.io.read(`${c.common}/${LIVE_FILE}`).catch(() => undefined))
const withMe = (live: Live, c: Ctx): Live => (mine ? { ...live, [c.id]: mine } : live)

async function flush(c: Ctx, now: number): Promise<void> {
  mine = { ...(mine ?? blank(c.root)), ...(c.pane ? { pane: c.pane } : {}) }
  seen = upsert(await readFile(c), c.id, mine, now)
  await c.io.write(`${c.common}/${LIVE_FILE}`, JSON.stringify(seen))
}

/** The repo-relative path of `fp` when it is inside the project root; undefined otherwise. */
export function relIn(root: string, fp: string): string | undefined {
  if (!fp) return undefined
  if (fp.startsWith(root + '/')) return fp.slice(root.length + 1)
  return fp.startsWith('/') || fp.split('/').includes('..') ? undefined : fp.replace(/^\.\//, '')
}

/** The paths in `git status --porcelain` output (renames: the new path). */
export function porcelainPaths(out: string): string[] {
  return out.split('\n').filter(l => l.length > 3).map(l => l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, ''))
}

/** Files that changed since `before`, that no live peer already claimed: what a Bash call edited. */
export function newlyDirty(before: Set<string>, now: string[], live: Live, id: string, at: number): string[] {
  const claimed = new Set(Object.entries(live).filter(([k, p]) => k !== id && fresh(p, at)).flatMap(([, p]) => p.touched.filter(t => t.edited).map(t => t.path)))
  return now.filter(p => !before.has(p) && !claimed.has(p))
}

async function dirtyNow($: EngineInterface): Promise<Set<string>> {
  try {
    const cwd = await $.session.cwd().catch(() => undefined)
    const r = await $.process.run(['git', 'status', '--porcelain'], { ...(cwd ? { cwd } : {}), timeoutMs: 3000 } as never)
    return new Set(r.exitCode === 0 ? porcelainPaths(String(r.stdout ?? '')) : [])
  } catch {
    return new Set()
  }
}

/** After a Bash call: files it changed count as edited by this session, so peers are denied on them from now on. */
export async function liveAfterBash($: EngineInterface): Promise<void> {
  try {
    const c = await ctx($)
    if (!c) return
    const cur = await dirtyNow($)
    const now = await $.clock.now()
    const fresh_ = newlyDirty(dirty, [...cur], await readFile(c), c.id, now)
    dirty = cur
    if (!fresh_.length) return
    await liveUpdate($, (e, t) => fresh_.reduce((x, p) => touch(x, p, true, t), e))
  } catch { /* best-effort */ }
}

/** Changes this session's entry and writes it. */
export async function liveUpdate($: EngineInterface, fn: (e: LiveEntry, now: number) => LiveEntry): Promise<void> {
  try {
    const c = await ctx($)
    if (!c) return
    const now = await $.clock.now()
    mine = fn(mine ?? blank(c.root), now)
    await flush(c, now)
  } catch { /* coordination is best-effort */ }
}

/** Heartbeat: re-asserts this session's entry (title, state) so it stays live and a lost write heals. */
export function liveBeat($: EngineInterface, title: string): Promise<void> {
  return liveUpdate($, e => (title && title !== e.title ? { ...e, title } : e))
}
export function liveState($: EngineInterface, state: State): Promise<void> {
  return liveUpdate($, (e, now) => setState(e, state, now))
}

/** Removes this session's entry (session end). */
export async function liveEnd($: EngineInterface): Promise<void> {
  try {
    const c = await ctx($)
    if (!c) return
    const live = await readFile(c)
    delete live[c.id]
    mine = undefined
    await c.io.write(`${c.common}/${LIVE_FILE}`, JSON.stringify(live))
  } catch { /* best-effort */ }
}

/**
 * Before a Read/Edit/Write/NotebookEdit: a Read is only noted; an edit is denied (a message for the model) when
 * a peer owns the path, otherwise claimed. Undefined lets the call through; an error always lets it through.
 */
export async function liveGuard($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<string | undefined> {
  try {
    const edit = tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit'
    if (!edit && tool !== 'Read') return undefined
    const c = await ctx($)
    if (!c) return undefined
    const path = relIn(c.root, String(input.file_path ?? input.notebook_path ?? ''))
    if (!path) return undefined
    const now = await $.clock.now()
    if (!edit) { mine = touch(mine ?? blank(c.root), path, false, now); return undefined }
    const live = withMe(await readFile(c), c)
    const s = scan(live, c.id, path, now)
    const me = mine ?? blank(c.root)
    if (s.blocking.length && !capped(me, now)) {
      mine = { ...me, blockedSince: me.blockedSince ?? now, wants: [...new Set([...me.wants, path])] }
      await flush(c, now)
      return `${s.blocking.map(b => b.title).join(', ')} is editing ${path}. Call mcp__helm__sync wait, then retry.`
    }
    mine = touch({ ...setState(me, 'working', now), ...(s.blocking.length ? {} : { blockedSince: undefined, wants: me.wants.filter(w => w !== path) }) }, path, true, now)
    await flush(c, now)
    return undefined
  } catch {
    return undefined
  }
}

/** The per-turn note for the model, only when it changed since the last one. */
export async function liveContext($: EngineInterface): Promise<string> {
  try {
    const c = await ctx($)
    if (!c) return ''
    const now = await $.clock.now()
    const live = withMe(await readFile(c), c)
    seen = live
    const text = peersText(live, c.id, now)
    if (text === lastKey) return ''
    lastKey = text
    return text
  } catch {
    return ''
  }
}

/** The peers and whom this session waits for, from the last read, for the deck. */
export function livePeers(now: number): { peers: { title: string; state: State }[]; waitingOn: string[] } {
  const peers = shownPeers(seen, id, now)
  const me = seen[id] ?? mine
  return {
    peers: peers.map(([k, p]) => ({ title: label(k, p), state: p.state })),
    waitingOn: me?.state === 'waiting' ? me.waitingOn.map(k => (seen[k] ? label(k, seen[k]!) : k)) : [],
  }
}

/** Refreshes what the deck shows from the file; best-effort. */
export async function liveRefresh($: EngineInterface): Promise<void> {
  try {
    const c = await ctx($)
    if (!c) return
    seen = withMe(await readFile(c), c)
  } catch { /* best-effort */ }
}

/** Prompts the herdr pane of every live, idle peer that waits on signal `name`; returns how many it prompted. A signal alone does not wake an idle session. */
async function wakeWaiters($: EngineInterface, c: Ctx, name: string): Promise<number> {
  const now = await $.clock.now()
  const live = withMe(await readFile(c), c)
  const text = `Helm: signal "${name}" was raised by ${label(c.id, live[c.id] ?? blank(c.root))}. Call mcp__helm__sync wait ${name}, then continue your work.`
  let n = 0
  for (const [, p] of others(live, c.id, now)) {
    if (p.state !== 'idle' || !p.pane || !p.awaits.includes(name)) continue
    try {
      const r = await $.process.run(['herdr', 'agent', 'prompt', p.pane, text], { timeoutMs: 5000 })
      if (r.exitCode === 0) n++
    } catch { /* waking is a courtesy */ }
  }
  return n
}

export type SyncDeps = { sleep?: (ms: number) => Promise<void>; intervalMs?: number; maxMs?: number }

/** mcp__helm__sync: peers | signal <name> | wait [<name>]. wait polls up to maxMs (60 s) per call. */
export async function syncTool($: EngineInterface, args: Record<string, unknown>, deps: SyncDeps = {}): Promise<{ text: string; error?: boolean }> {
  try {
    const c = await ctx($)
    if (!c) return { text: 'Error: coordination works inside herdr only (HERDR_ENV=1).', error: true }
    const action = String(args.action ?? '')
    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined
    if (action === 'peers') {
      const now = await $.clock.now()
      const live = withMe(await readFile(c), c)
      const rows = others(live, c.id, now).map(([k, p]) => {
        const files = p.touched.filter(t => t.edited).map(t => t.path)
        return `- ${label(k, p)} [${p.state}] id=${k}${files.length ? ` edited: ${files.join(', ')}` : ''}${p.waitingOn.length ? ` waiting on: ${p.waitingOn.join(', ')}` : ''}${Object.keys(p.signals).length ? ` signals: ${Object.keys(p.signals).join(', ')}` : ''}`
      })
      return { text: rows.length ? rows.join('\n') : 'No other live sessions.' }
    }
    if (action === 'signal') {
      if (!name) return { text: 'Error: signal needs a name.', error: true }
      await liveUpdate($, (e, now) => ({ ...e, signals: { ...e.signals, [name]: now } }))
      const woke = await wakeWaiters($, c, name)
      return { text: `Signal raised: ${name}${woke ? `; woke ${woke} idle session${woke > 1 ? 's' : ''} waiting on it` : ''}` }
    }
    if (action !== 'wait') return { text: 'Error: action is one of peers, signal, wait.', error: true }
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
    const interval = deps.intervalMs ?? 2000
    const max = deps.maxMs ?? 60000
    if (name && !mine?.awaits.includes(name)) await liveUpdate($, e => ({ ...e, awaits: [...e.awaits, name] }))
    for (let i = 1; ; i++) {
      const now = await $.clock.now()
      const live = withMe(await readFile(c), c)
      const r = waitCheck(live, c.id, name, now)
      if (r.go) {
        mine = { ...setState(mine ?? blank(c.root), 'working', now), awaits: [], grants: { ...(mine?.grants ?? {}), ...r.grants }, wants: [], blockedSince: undefined }
        await flush(c, now)
        return { text: 'go' }
      }
      if (mine?.state !== 'waiting' || mine.waitingOn.join() !== r.on.join()) {
        mine = { ...setState(mine ?? blank(c.root), 'waiting', now), waitingOn: r.on }
        await flush(c, now)
      }
      if (i * interval >= max) return { text: `still waiting: ${r.text}. Call mcp__helm__sync wait again.` }
      await sleep(interval)
    }
  } catch (err) {
    return { text: `Error: ${(err as Error)?.message ?? 'sync failed'}`, error: true }
  }
}
