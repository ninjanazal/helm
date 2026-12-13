/**
 * Deck: pure parts (no `$`), so they are unit-tested: the session's figures (drift, tokens, limits, context),
 * its state helpers, and `readout`, the one-row band above the prompt. Colours are theme names only.
 */

export * from './suggest'
export * from './charts'
import { bar } from './charts'
import { suggestSkills } from './suggest'
import type { AgentCard } from './knowledge/agents'
import type { DeckAgent, DeckCheck, DeckJudge, DeckTodo } from '../types'

/** A run of text: `c` its colour, `bg` a fill (the text then draws in `inverseText`), `b` bold, `d` dim. Theme names only. */
export type Seg = { t: string; c?: string; bg?: string; b?: boolean; d?: boolean }
export type Line = Seg[]

export type FeedItem = { at: number; kind: 'find' | 'read' | 'edit' | 'run' | 'test' | 'topic' | 'note'; text: string; note?: string; tone?: 'good' | 'bad' | 'warn' | 'dim' }

export type DeckSkill = { name: string; at: number; via: 'tool' | 'command' }

export type DeckData = {
  /** Other live sessions in this folder, and the titles this session waits for (see live.ts). */
  peers?: { title: string; state: string }[]
  waitingOn?: string[]
  /** The session runs inside herdr (see herdr.ts). */
  herdr?: boolean
  task?: string
  /** A short name for the task, shown in place of the prompt. */
  title?: string
  taskAt?: number
  turns: number
  model?: string
  effort?: string
  /** helm's lean level, as stored (it applies from the next session or /clear). */
  /** The task's keywords and the last prompts' keywords, for the focus text. */
  taskTerms?: string[]
  recent?: string[][]
  lean?: 'off' | 'lite' | 'full'
  /** helm's calm level, as stored (it applies from the next session or /clear). */
  calm?: 'off' | 'on'
  /** helm's testing level, as stored. */
  testing?: 'off' | 'light' | 'thorough'
  /** The model the built-in advisor runs on (Claude Code's `advisorModel` setting). */
  advisorModel?: string
  /** The task's pass/fail check command, detected when the task was set. */
  check?: string
  /** Cumulative sub-agent tokens. */
  delegated?: number
  branch?: string
  /** Working tree vs HEAD: changed files (tracked and untracked) and the tracked lines added and removed. */
  changes?: { files: number; added: number; removed: number }
  ctx?: { tokens?: number; window: number; percent?: number }
  limits: { kind: string; percentUsed: number; resetsAt?: string | number }[]
  compactions: number
  cost?: number
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  day?: number
  touched?: { path: string; edited: boolean }[]
  cur?: { seq: string; at: number; tok0: number; doing?: string; target?: string }
  history?: { n: number; seq: string; tok: number; ms: number; result: 'ok' | 'warn' | 'err' | 'none'; text: string; ask?: string; cost?: number }[]
  agents?: DeckAgent[]
  /** The project's .claude/agents cards. */
  projectAgents?: AgentCard[]
  todos?: DeckTodo[]
  ctxSeries?: number[]
  fiveSeries?: FiveSample[]
  /** The current 5h window's reset time, ms. */
  fiveAt?: number
  drift: Drift
  /** The cheap-model judge's last verdict on the task (see `judgeLive`). */
  judge?: DeckJudge
  feed: FeedItem[]
  running: boolean
  /** Skills used, newest last. */
  skills?: DeckSkill[]
  /** Time of the last prompt submit: a skill with at >= this is running while d.running. */
  skillsSince?: number
  /** What the main session is doing now, for the task section's "now" row. */
  phase?: Phase
  /** Repo set up by /setup-matt-pocock-skills. */
  tracker?: boolean
}

export type Drift = { score: number; ctx: number; topic: number; turns: number }

export const DRIFT_AT = 0.7

// ── skills ────────────────────────────────────────────────

/** Add a used skill: an earlier entry of the same name goes, the last 4 are kept. */
export function addSkill(list: DeckSkill[] | undefined, s: DeckSkill): DeckSkill[] {
  return [...(list ?? []).filter(x => x.name !== s.name), s].slice(-4)
}

/** The skill a prompt like "/helm:brief foo" runs. Plugin skills have a ':'; a bare name counts only when known. */
export function skillCommand(text: string, known?: Iterable<string>): string | undefined {
  const m = /^\s*\/([^\s/]+)/.exec(text)
  if (!m) return undefined
  const n = m[1]!
  return n.includes(':') || (known && new Set(known).has(n)) ? n : undefined
}


// ── numbers ───────────────────────────────────────────────

/** Session tokens as spent: in = fresh input (uncached + cache writes), out = output. Cache reads are
 *  re-sent context on every step, so they are left out here and only feed the cache %. */
export function tokenSplit(t: DeckData['tokens']): { in: number; out: number; total: number } {
  const i = t.input + t.cacheWrite
  return { in: i, out: t.output, total: i + t.output }
}

export function fmtTok(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`
  return String(Math.round(n))
}

/** The band's usage % for one limit kind (`five_hour`, `seven_day`), by name; undefined when the engine has none yet. */
const limitPct = (d: DeckData, re: RegExp): number | undefined => d.limits.find(l => re.test(l.kind))?.percentUsed

/** Time left to a limit's reset, as ` ↻2h 10m`; empty when `now` is unknown or the reset is absent or past. */
const resetLeft = (d: DeckData, re: RegExp, now: number | undefined): string => {
  const r = resetMs(d.limits.find(l => re.test(l.kind))?.resetsAt)
  return now !== undefined && r !== undefined && r > now ? ` ↻${fmtDur(r - now)}` : ''
}

const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const PET_W = 8

/** The pet follows the session: it works with a spinner while a turn runs, sleeps (z, zZ, zZz) when idle, is startled as the context fills (from 70%) and out at 90%. `frame` advances it. */
export function petFace(running: boolean, ctx: number | undefined, frame: number): Seg {
  const pad = (t: string) => t.padEnd(PET_W)
  if (ctx !== undefined && ctx >= 90) return { t: pad('ʕ×ᴥ×ʔ'), c: 'error', b: true }
  if (ctx !== undefined && ctx >= 70) return { t: pad(frame % 2 ? 'ʕ°ᴥ°ʔ!' : 'ʕ°ᴥ°ʔ'), c: 'warning', b: true }
  if (running) return { t: pad(`${frame % 4 === 2 ? 'ʕ^ᴥ^ʔ' : 'ʕ•ᴥ•ʔ'}${SPINNER[frame % SPINNER.length]}`), c: 'claude', b: true }
  return { t: pad(`ʕ-ᴥ-ʔ${['z', 'zZ', 'zZz', 'zZ'][frame % 4]}`), c: 'suggestion' }
}

/**
 * The one-row band under the prompt: icon + figure for model and effort, lines added and removed, context, 5h and
 * week usage (with the time to each reset when `now` is given), tokens in and out, and what else is at work (running sub agents, herdr when detected, with 👥 when other sessions share the folder), the pet at
 * the far right. Categories sit apart (model | lines | usage | tokens | at work), their figures close. Labels are dim,
 * values coloured (a % is green, warning from 70, error from 90). Missing figures are left out. Blank space (no rule) fills
 * the gap so the pet sits at the right edge. When `w` is short the figures scroll left as a loop (one cell per `scroll` step, after a short
 * hold at the start); the pet stays where it is and is driven by `frame` alone.
 */
export function readout(d: DeckData, w: number, frame = 0, scroll = 0, now?: number): Line {
  const { text, pet, room } = bandParts(d, w, frame, now)
  if (room < 1) return clip([pet], w)
  if (len(text) <= room) {
    return [...text, { t: ' '.repeat(room - len(text) + 2) }, pet]
  }
  const cycle = len(text) + SCROLL_GAP
  const at = Math.max(0, scroll - SCROLL_HOLD) % cycle
  const loop: Line = [...text, { t: ' '.repeat(SCROLL_GAP) }]
  const win = [...cells(loop, at, Math.min(at + room, cycle)), ...(at + room > cycle ? cells(loop, 0, at + room - cycle) : [])]
  return [...win, { t: ' ' }, pet]
}

const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable']
const familyRank = (m: string | undefined): number => {
  const f = m?.match(/haiku|sonnet|opus|fable/i)?.[0].toLowerCase()
  return f ? FAMILIES.indexOf(f) : -1
}

/** True when the advisor's model family ranks below the session model's (haiku < sonnet < opus < fable); unknown never warns. */
export function advisorWeaker(model: string | undefined, advisor: string | undefined): boolean {
  const m = familyRank(model), a = familyRank(advisor)
  return m >= 0 && a >= 0 && a < m
}

/** True when the figures don't fit in `w` cells, so the band scrolls. */
export function overflows(d: DeckData, w: number, now?: number): boolean {
  const { text, room } = bandParts(d, w, 0, now)
  return room >= 1 && len(text) > room
}

const SCROLL_GAP = 5
const SCROLL_HOLD = 4

/** The cells `from`..`to` of a line, segments split and styles kept. */
function cells(l: Line, from: number, to: number): Line {
  const out: Line = []
  let pos = 0
  for (const s of l) {
    const ch = [...s.t]
    const lo = Math.max(from, pos), hi = Math.min(to, pos + ch.length)
    if (hi > lo) out.push({ ...s, t: ch.slice(lo - pos, hi - pos).join('') })
    pos += ch.length
  }
  return out
}

function bandParts(d: DeckData, w: number, frame: number, now?: number): { text: Line; pet: Seg; room: number } {
  const ico = (t: string, c?: string): Seg => ({ t: t + ' ', c: c ?? 'subtle' })
  const pct = (icon: string, label: string, p: number, left = ''): Line => {
    const v = Math.round(p)
    return [ico(icon), { t: label + ' ', d: true }, { t: `${v}%`, c: level(v), b: v >= 70 }, ...(left ? [{ t: left, d: true }] : [])]
  }
  const ctx = d.ctx?.percent ?? (d.ctx?.tokens && d.ctx.window ? (100 * d.ctx.tokens) / d.ctx.window : undefined)
  const five = limitPct(d, /five|5h/i)
  const week = limitPct(d, /seven|week|7d/i)
  const tk = tokenSplit(d.tokens)
  const model: Line = []
  if (d.model) model.push({ t: d.model, c: 'claude', b: true })
  if (d.effort) model.push({ t: (model.length ? ' · ' : '') + d.effort, c: 'suggestion' })
  const peers = d.peers ?? []
  const agents = (d.agents ?? []).filter(a => a.endedAt === undefined).length
  // `group`: items of one category sit two cells apart, categories five
  const items: { key: string; group: number; line: Line | undefined }[] = [
    { key: 'model', group: 0, line: model.length ? [ico('✦', 'claude'), ...model] : undefined },
    { key: 'advisor', group: 0, line: d.advisorModel ? [ico('⌕', 'claude'), { t: d.advisorModel, c: 'claude' }, ...(advisorWeaker(d.model, d.advisorModel) ? [{ t: ' ⚠', c: 'warning', b: true }] : [])] : undefined },
    { key: 'lines', group: 1, line: d.changes && (d.changes.added || d.changes.removed) ? [ico('✎'), { t: `+${d.changes.added}`, c: 'success' }, { t: ' ' }, { t: `−${d.changes.removed}`, c: 'error' }] : undefined },
    { key: 'ctx', group: 2, line: ctx !== undefined ? pct('◐', 'ctx', ctx) : undefined },
    { key: '5h', group: 2, line: five !== undefined ? pct('◷', '5h', five, resetLeft(d, /five|5h/i, now)) : undefined },
    { key: 'wk', group: 2, line: week !== undefined ? pct('▦', 'wk', week, resetLeft(d, /seven|week|7d/i, now)) : undefined },
    { key: 'tok', group: 3, line: tk.total > 0 ? [{ t: '↓ ', c: 'suggestion' }, { t: fmtTok(tk.in), c: 'subtle' }, { t: ' in', d: true }, { t: '  ' }, { t: '↑ ', c: 'suggestion' }, { t: fmtTok(tk.out), c: 'subtle' }, { t: ' out', d: true }] : undefined },
    { key: 'agents', group: 4, line: agents > 0 ? [ico('⌬', 'claude'), { t: `${agents} agent${agents > 1 ? 's' : ''}`, c: 'claude', b: true }] : undefined },
    { key: 'herdr', group: 4, line: d.herdr ? [ico('⬢'), { t: 'herdr', d: true }, ...(peers.length ? [{ t: ' 👥' }] : [])] : undefined },
  ]
  const shown = items.filter(i => i.line)
  const join = (xs: typeof shown): Line => xs.flatMap((x, i) => (i ? [{ t: x.group === xs[i - 1]!.group ? '  ' : '     ' }, ...x.line!] : x.line!))
  const pet = petFace(d.running, ctx, frame)
  return { text: join(shown), pet, room: w - [...pet.t].length - 2 }
}

export function fmtDur(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

export function resetMs(r: string | number | undefined): number | undefined {
  if (r === undefined) return undefined
  const v = typeof r === 'number' ? (r < 1e12 ? r * 1000 : r) : Date.parse(r)
  return Number.isFinite(v) ? v : undefined
}

/** The new limits by kind; a kind missing from this update keeps its last value until its reset passes. */
export function keepLimits(prev: DeckData['limits'] | undefined, next: DeckData['limits'], now: number): DeckData['limits'] {
  const kept = (prev ?? []).filter(p => {
    if (next.some(n => n.kind === p.kind)) return false
    const r = resetMs(p.resetsAt)
    return r === undefined || r > now
  })
  return [...next, ...kept]
}

export const SERIES_CAP = 120

/** The context % after each turn, newest last, at most SERIES_CAP; a non-finite pct adds nothing. */
export function addCtx(series: number[] | undefined, pct: number | undefined): number[] {
  const s = series ?? []
  return pct === undefined || !Number.isFinite(pct) ? s : [...s, pct].slice(-SERIES_CAP)
}

export type FiveSample = { at: number; pct: number }

/** The 5h usage, one sample a minute: a sample within a minute of the last updates its pct and keeps its minute; a reset time that moves forward by over 30 min (a new 5h window) starts the series over; jitter, a backward move or an absent one keeps it. */
const NEW_WINDOW_MS = 30 * 60_000

export function addFive(series: FiveSample[] | undefined, windowAt: number | undefined, pct: number | undefined, resetsAt: string | number | undefined, at: number): { fiveSeries: FiveSample[]; fiveAt?: number } {
  const r = resetMs(resetsAt)
  const fresh = r !== undefined && (windowAt === undefined || r - windowAt > NEW_WINDOW_MS)
  const fiveAt = r ?? windowAt
  const base = fresh ? [] : (series ?? [])
  if (pct === undefined || !Number.isFinite(pct)) return { fiveSeries: base, fiveAt }
  const last = base.at(-1)
  const next = last && at - last.at < 60_000 ? [...base.slice(0, -1), { at: last.at, pct }] : [...base, { at, pct }]
  return { fiveSeries: next.slice(-SERIES_CAP), fiveAt }
}

/** At the pace since `since`, when the window would hit 100%, or undefined if that is after its reset. */
export function paceToLimit(pct: number, since: number, resetAt: number | undefined, now: number): number | undefined {
  const spent = now - since
  if (pct <= 0 || spent < 60_000) return undefined
  const left = ((100 - pct) / pct) * spent
  if (resetAt !== undefined && now + left >= resetAt) return undefined
  return left
}

// ── drift ─────────────────────────────────────────────────

const STOP = new Set('the a an is are was be do does did where what which who how why when to of in on for and or it its this that with from by at as get i we you can should there any all now also just lets let me my our please so then than too very ok okay yes no not but if into out up down more some like make made use want need'.split(' '))

export function terms(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of text.toLowerCase().split(/[^a-z0-9_]+/)) if (w.length > 2 && !STOP.has(w)) out.add(w)
  return out
}

/** Share of `recent` terms not in the task's terms; 0 when either side is empty. */
export function topicShift(task: Set<string>, recent: Set<string>): number {
  if (task.size === 0 || recent.size === 0) return 0
  let miss = 0
  for (const w of recent) if (!task.has(w)) miss++
  return miss / recent.size
}

export function drift(ctxPct: number, topic: number, turns: number): Drift {
  const c = Math.min(1, Math.max(0, ctxPct / 100)) * 0.4
  const t = Math.min(1, Math.max(0, topic)) * 0.4
  const n = Math.min(1, turns / 60) * 0.2
  return { score: c + t + n, ctx: c, topic: t, turns: n }
}

/** Terms of each path, unique. */
export function pathTerms(paths: string[]): string[] {
  return [...new Set(paths.flatMap(p => [...terms(p)]))]
}

/**
 * Local topic signal: share of the terms that repeat across recent prompts (in at least 2 of them) and are
 * neither in the task nor in the files touched. Chatter that does not repeat is not drift. 0 under 2 prompts.
 */
/** Terms that appear in at least 2 of the prompts, in first-seen order. */
export function persistentTerms(recent: string[][]): string[] {
  const count = new Map<string, number>()
  for (const p of recent) for (const w of new Set(p)) count.set(w, (count.get(w) ?? 0) + 1)
  return [...count].filter(([, c]) => c >= 2).map(([w]) => w)
}

export function localTopic(task: string[], recent: string[][], touched: string[]): number {
  if (recent.length < 2) return 0
  const persistent = persistentTerms(recent)
  if (persistent.length === 0) return 0
  const known = new Set([...task, ...pathTerms(touched)])
  return persistent.filter(w => !known.has(w)).length / persistent.length
}

/** The judge's verdict while it is fresh: asked at most once per 3 turns, a verdict counts for 3 turns. */
export function judgeLive(j: DeckJudge | undefined, turns: number): DeckJudge | undefined {
  return j && turns - j.turn <= 3 ? j : undefined
}

/**
 * The drift score with the judge. A live judge replaces the topic share: `on` -> 0, `drifting` floors the score
 * at DRIFT_WARN, `fresh` at DRIFT_AT. No live judge -> `local`. Without a fresh verdict the score stays under
 * DRIFT_AT; context at 70% or 2+ compactions is a cost trigger that starts fresh.
 */
export function driftOf(i: { ctxPct: number; local: number; turns: number; compactions: number; judge?: DeckJudge }): Drift {
  const j = judgeLive(i.judge, i.turns)
  const d = drift(i.ctxPct, j ? (j.verdict === 'on' ? 0 : i.local) : i.local, i.turns)
  const judgeFresh = j?.verdict === 'fresh'
  const cost = i.ctxPct >= 70 || i.compactions >= 2
  let score = d.score
  let topic = d.topic
  if (j?.verdict === 'drifting') score = Math.max(score, DRIFT_WARN)
  if (judgeFresh) score = Math.max(score, DRIFT_AT)
  if (score !== d.score) topic = Math.max(0, score - d.ctx - d.turns)
  if (cost) score = Math.max(score, DRIFT_AT)
  else if (!judgeFresh) score = Math.min(score, DRIFT_AT - 0.01)
  return { score, ctx: d.ctx, topic, turns: d.turns }
}

// ── drawing helpers ───────────────────────────────────────

export const len = (l: Line) => l.reduce((a, s) => a + [...s.t].length, 0)

function padTo(l: Line, w: number): Line {
  const n = len(l)
  return n >= w ? clip(l, w) : [...l, { t: ' '.repeat(w - n) }]
}

function clip(l: Line, w: number): Line {
  const out: Line = []
  let left = w
  for (const s of l) {
    if (left <= 0) break
    const ch = [...s.t]
    if (ch.length <= left) { out.push(s); left -= ch.length } else { out.push({ ...s, t: ch.slice(0, Math.max(0, left - 1)).join('') + '…' }); left = 0 }
  }
  return out
}




export const level = (p: number) => (p >= 90 ? 'error' : p >= 70 ? 'warning' : 'success')


/** A section: `title` is drawn in the section's tone, `meta` (counts) dim after it. */
export type Section = { id: string; title: string; meta?: string; tone: string; body: Line[]; live: boolean }

/** Label column + bar + value, all rows aligned. */
export const DRIFT_WARN = 0.5
export const zone = (p: number) => (p >= DRIFT_AT ? 'error' : p >= DRIFT_WARN ? 'warning' : 'success')
export const driftWord = (p: number) => (p >= DRIFT_AT ? 'start fresh' : p >= DRIFT_WARN ? 'drifting' : 'on task')

/** The drift gauge: one row, the bar filled in the colour of its zone, and a word for the zone after it. */
export function driftGauge(p: number, w: number): Line[] {
  const narrow = w < 40
  const word = narrow ? (p >= DRIFT_AT ? 'fresh' : p >= DRIFT_WARN ? 'drift' : 'ok') : driftWord(p)
  return [meter('focus', p, w, zone(p), [{ t: word, c: zone(p), b: true }])]
}

/** Meters share one bar length: a fixed value column, so bars start and end together. Narrow panes shrink both columns. */
const VALUE_W = 14
const SHORT: Record<string, string> = { context: 'ctx', week: 'wk' }
export function meter(label: string, p: number, w: number, c: string, value: Line, mark?: number): Line {
  const narrow = w < 40
  const lw = narrow ? 5 : 8
  const vw = narrow ? 11 : VALUE_W
  const name = narrow ? (SHORT[label] ?? label).slice(0, lw - 1) : label
  const bw = Math.max(4, w - lw - 1 - vw)
  return [{ t: name.padEnd(lw), d: true }, ...bar(p, bw, c, mark), { t: ' ' }, ...padTo(value, vw)]
}

/**
 * Claude's task list after one task-tool call: TodoWrite replaces it; TaskCreate adds an item (its id from the
 * result, else the next number); TaskUpdate changes one by id (deleted removes it).
 */
export function applyTodo(list: DeckTodo[], tool: string, input: Record<string, unknown>, result: string): DeckTodo[] {
  const st = (s: unknown): DeckTodo['state'] | undefined => (s === 'completed' ? 'done' : s === 'in_progress' ? 'working' : s === 'pending' ? 'todo' : undefined)
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    return (input.todos as Record<string, unknown>[]).map(t => ({ text: String(t.content ?? ''), state: st(t.status) ?? 'todo' })).filter(t => t.text)
  }
  if (tool === 'TaskCreate' && typeof input.subject === 'string') {
    const id = /#\s*(\d+)|\btask\s+(\d+)/i.exec(result)
    return [...list, { id: id ? (id[1] ?? id[2])! : String(list.length + 1), text: input.subject, state: 'todo' }]
  }
  if (tool === 'TaskUpdate' && input.taskId !== undefined) {
    const id = String(input.taskId)
    if (input.status === 'deleted') return list.filter(t => t.id !== id)
    return list.map(t => (t.id === id ? { ...t, state: st(input.status) ?? t.state, text: typeof input.subject === 'string' ? input.subject : t.text } : t))
  }
  return list
}

const clock = (ms: number) => (ms < 60000 ? `${Math.max(0, Math.round(ms / 1000))}s` : fmtDur(ms))
const dot: Seg = { t: ' · ', d: true }

/** Pack items onto rows no wider than `w`, joined by a dim dot, so nothing is cut mid-item while a row has room. */
export function flow(items: Line[], w: number, sep?: string): Line[] {
  const rows: Line[] = []
  let cur: Line = []
  for (const it of items) {
    if (!it.length) continue
    const gap: Seg = sep === undefined ? dot : { t: sep }
    if (cur.length && len(cur) + gap.t.length + len(it) > w) { rows.push(cur); cur = [...it] }
    else cur = cur.length ? [...cur, gap, ...it] : [...it]
  }
  if (cur.length) rows.push(cur)
  return rows
}


// ── sub agents ────────────────────────────────────────────

/** At most this many sub agents are kept; the oldest go first. */
export const AGENTS_KEPT = 6

/**
 * A sub agent's model step, added to its own card (created on its first step, with the task and type the engine
 * lists for it). Tokens are input + cache writes + output, as the main totals count them.
 */
export function agentStep(list: DeckAgent[], id: string, x: { model: string; tokens: number; now: number; task?: string; type?: string; effort?: string }): DeckAgent[] {
  const model = x.model.replace(/^claude-/, '').replace(/-\d{8}$/, '')
  const i = list.findIndex(a => a.id === id)
  if (i < 0) return [...list, { id, task: x.task ?? '', type: x.type, model, effort: x.effort, tokens: x.tokens, steps: 1, startedAt: x.now }].slice(-AGENTS_KEPT)
  return list.map((a, k) => (k === i ? { ...a, model, effort: x.effort ?? a.effort, tokens: a.tokens + x.tokens, steps: a.steps + 1, task: a.task || x.task || '', type: a.type ?? x.type } : a))
}

export type StepUsage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }
type StepState = { tokens: DeckData['tokens']; agents?: DeckAgent[]; model?: string; effort?: string; delegated?: number }

/**
 * One model step, routed: a sub agent's (it has `agentId`) goes to its own card only; the main loop's sets the
 * model and effort and adds to the session totals. The main totals never include a sub agent's tokens.
 */
export function applyStep<S extends StepState>(s: S, e: { agentId?: string; model: string; effort?: unknown }, u: StepUsage | undefined, now: number, info?: { task?: string; type?: string }): S {
  if (e.agentId) {
    const tokens = u ? u.input_tokens + u.cache_creation_input_tokens + u.output_tokens : 0
    return { ...s, delegated: (s.delegated ?? 0) + tokens, agents: agentStep(s.agents ?? [], e.agentId, { model: e.model, tokens, now, effort: e.effort === undefined ? undefined : String(e.effort), ...info }) }
  }
  return {
    ...s,
    model: e.model.replace(/^claude-/, '').replace(/-\d{8}$/, ''),
    effort: e.effort === undefined ? s.effort : String(e.effort),
    tokens: u ? {
      input: s.tokens.input + u.input_tokens,
      output: s.tokens.output + u.output_tokens,
      cacheRead: s.tokens.cacheRead + u.cache_read_input_tokens,
      cacheWrite: s.tokens.cacheWrite + u.cache_creation_input_tokens,
    } : s.tokens,
  }
}

/** A sub agent's turn ended: its clock stops. */
export function agentDone(list: DeckAgent[], id: string, at: number): DeckAgent[] {
  return list.map(a => (a.id === id && a.endedAt === undefined ? { ...a, endedAt: at } : a))
}

/** How a turn ended, from what it did: tests decide; else whole-file reads or untested edits want a look. */
export function verdict(c: { seq: string; whole: number; edits: number; tests?: boolean }): { result: 'ok' | 'warn' | 'err' | 'none'; text: string } {
  if (c.tests === false) return { result: 'err', text: 'tests failed' }
  if (c.tests === true) return { result: 'ok', text: 'tests passed' }
  if (c.whole > 0) return { result: 'warn', text: `${c.whole} whole-file read${c.whole === 1 ? '' : 's'}` }
  if (c.edits > 0) return { result: 'warn', text: 'edited, not tested' }
  if (!c.seq) return { result: 'none', text: 'answer only' }
  return { result: 'ok', text: 'done' }
}

/** A new `git commit` anywhere in a command, not an amend. */
export const COMMIT_RE = /\bgit\s+commit\b(?![^\n;&|]*--amend)/
export const TEST_RE = /\b(make (test|check)|npm (run )?test|pnpm test|yarn test|bun test|cargo test|pytest|go test|claude plugin test)\b/

/** A display title: trimmed, at most 5 words and 40 characters; undefined when empty. */
export const titleOf = (v: string | undefined): string | undefined => v?.trim().split(/\s+/).slice(0, 5).join(' ').slice(0, 40).trim() || undefined

const TITLE_SKIP = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'please', 'can', 'could', 'you', 'i', 'we', 'me', 'my', 'is', 'it', 'for', 'in', 'on', 'this', 'that', 'let', 'lets', "let's", 'want', 'need'])
/** A title from task text: its first 5 meaningful words, trimmed. */
export const autoTitle = (text: string): string | undefined => {
  const w = text.trim().split(/\s+/)
  const keep = w.filter(x => !TITLE_SKIP.has(x.toLowerCase()))
  return titleOf((keep.length ? keep : w).join(' '))
}

/**
 * Names and/or re-anchors the task. Text re-anchors drift (task, taskAt, taskTerms, recent, turns) and starts untitled
 * unless a title comes with it; a title alone only sets the display title and leaves the anchor untouched.
 */
export function anchorTask<S extends { task?: string; taskAt?: number; taskTerms: string[]; recent: string[][]; turns: number; title?: string; judge?: DeckJudge }>(s: S, text: string | undefined, title: string | undefined, now: number): S {
  const body = text?.trim() ?? ''
  const name = titleOf(title) ?? (body ? autoTitle(body) : undefined)
  if (body) return { ...s, task: body.slice(0, 80), taskAt: now, taskTerms: [...terms(body)], recent: [], turns: 0, title: name, judge: undefined }
  return name ? { ...s, title: name } : s
}

/** Whether the deck opens: on unless stored off for the project. */
export function isDeckOn(stored: unknown): boolean {
  return stored !== false
}

/** Feed notes for the legacy move: what moved, what stayed, and why the knowledge store is git-ignored. */
export function migrateNotes(m: { moved: boolean; reason?: string; kept: string[]; ignored: boolean }): string[] {
  const out: string[] = []
  if (m.moved) out.push('helm data moved to .claude/helm')
  if (m.reason === 'both exist') out.push('docs/helm and .claude/helm/knowledge both exist')
  else if (m.reason) out.push(`helm move stopped at ${m.reason}`)
  if (m.moved && m.kept.length) out.push(`kept ${m.kept.join(', ')}`)
  if (m.ignored) out.push('knowledge is git-ignored here: un-ignore .claude/helm/knowledge')
  return out
}
