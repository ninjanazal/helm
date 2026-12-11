/**
 * Deck: pure parts (no `$`), so they are unit-tested. The deck is a list of sections (session: drift, context,
 * limits, cost, tokens), skills, agents, todo) drawn open: a coloured title and a rule, no boxes. Colours are theme names only. While a turn
 * runs the spinner turns and a light sweeps the rule of the sections where work flows; idle, nothing moves.
 */

export * from './suggest'
export * from './charts'
import { bar, rule } from './charts'
import { suggestSkills } from './suggest'
import { KNOW_READ, KNOW_WRITE } from './knowledge'
import type { KnowStats } from './knowledge'
import type { AgentCard } from './knowledge/agents'
import { sessionRows } from './deck-session'
import { createdRows } from './deck-agents'
import type { DeckAgent, DeckCheck, DeckJudge, DeckTodo } from '../types'

/** A run of text: `c` its colour, `bg` a fill (the text then draws in `inverseText`), `b` bold, `d` dim. Theme names only. */
export type Seg = { t: string; c?: string; bg?: string; b?: boolean; d?: boolean }
export type Line = Seg[]

export type FeedItem = { at: number; kind: 'find' | 'read' | 'edit' | 'run' | 'test' | 'topic' | 'note'; text: string; note?: string; tone?: 'good' | 'bad' | 'warn' | 'dim' }

export type DeckSkill = { name: string; at: number; via: 'tool' | 'command' }

export type Mix = { find: number; read: number; edit: number; run: number; test: number; know: number }
export const ZERO_MIX: Mix = { find: 0, read: 0, edit: 0, run: 0, test: 0, know: 0 }
export type DeckData = {
  /** This session's tool calls by kind, for the tool-mix strip. */
  mix?: Mix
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
  /** helm's workload mode, as stored (it applies from the next session or /clear). */
  workload?: 'off' | 'sometimes' | 'always'
  /** helm's testing level, as stored. */
  testing?: 'off' | 'light' | 'thorough'
  /** helm's advisor level, as stored. */
  advisor?: 'low' | 'mid' | 'high'
  /** The model the built-in advisor runs on (Claude Code's `advisorModel` setting). */
  advisorModel?: string
  /** Cumulative sub-agent tokens; with the main tokens it gives the delegated share. */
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
const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

// ── skills ────────────────────────────────────────────────

/** Add a used skill: an earlier entry of the same name goes, the last 4 are kept. */
export function addSkill(list: DeckSkill[] | undefined, s: DeckSkill): DeckSkill[] {
  return [...(list ?? []).filter(x => x.name !== s.name), s].slice(-4)
}

/** The skill a prompt like "/helm:prompt foo" runs. Plugin skills have a ':'; a bare name counts only when known. */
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

/** haiku < sonnet < opus < fable, by substring; an unknown name has no rank. */
export const modelRank = (name?: string): number | undefined => {
  const i = ['haiku', 'sonnet', 'opus', 'fable'].findIndex(f => (name ?? '').toLowerCase().includes(f))
  return i < 0 ? undefined : i
}

export const len = (l: Line) => l.reduce((a, s) => a + [...s.t].length, 0)

/**
 * Text in `w` cells: as is when it fits; else, while a turn runs, a carousel that scrolls one cell every other
 * frame; else cut with `…`. Idle never moves.
 */
export function marquee(text: string, w: number, frame: number, moving: boolean): string {
  const ch = [...text]
  if (ch.length <= w) return text
  if (!moving || w < 4) return ch.slice(0, Math.max(0, w - 1)).join('') + '…'
  const loop = [...ch, ' ', ' ', '·', ' ', ' ']
  const at = (frame >> 1) % loop.length
  return [...loop.slice(at), ...loop.slice(0, at)].slice(0, w).join('')
}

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

/** A sub agent's type as a short tag: 'general-purpose' reads 'general'. */
export function agentTag(type?: string): string {
  return type === 'general-purpose' ? 'general' : type ?? ''
}

/** One sub agent on one row: status, task, then tag · model·effort · tokens (and the clock while running); the task clips first. */
export function agentRow(a: DeckAgent, w: number, frame: number, running: boolean, now: number, icon?: string): Line {
  const done = a.endedAt !== undefined
  const tag = agentTag(a.type)
  const parts = [tag, a.model ? a.model + (a.effort ? '·' + a.effort : '') : ''].filter(Boolean)
  const rest: Line = [...parts.flatMap(p => [{ t: ' · ', d: true }, { t: p, d: true }]), { t: ' · ', d: true }, { t: fmtTok(a.tokens), d: true, ...(done ? {} : { b: true }) }]
  if (!done) rest.push({ t: ' ' + clock(now - a.startedAt), d: true })
  const st: Seg = done ? { t: '✔', c: 'success' } : running ? { t: SPIN[frame % SPIN.length]!, c: 'claude', b: true } : { t: '○', c: 'subtle' }
  const pre: Line = icon ? [{ t: icon }, { t: ' ' }] : []
  const room = Math.max(4, w - 2 - len(pre) - len(rest) - 1)
  return [st, { t: ' ' }, ...pre, ...clip([{ t: a.task || 'agent', b: true }], room), ...rest]
}

const MAX_AGENT_ROWS = 4
const MAX_CREATED_ROWS = 10
const CHECK: Record<DeckCheck['state'], (spin: string | undefined) => Seg> = {
  done: () => ({ t: '✔', c: 'success' }),
  working: spin => ({ t: spin ?? '○', c: 'claude', b: true }),
  todo: () => ({ t: '○', c: 'subtle' }),
}

/**
 * The deck as sections: header (no title), session (drift, context, limits, cost, tokens as colours and values),
 * skills, agents (workers and created agents), todo (only with a task list). Colours are theme names only, so
 * light and dark themes both read; nothing moves unless a turn runs. `w` is the text width inside the pane.
 */
export function deck(d: DeckData, w: number, frame: number, now: number): Section[] {
  const out: Section[] = []
  const sec = (id: string, title: string, tone: string, body: Line[], live = false, meta?: string) => out.push({ id, title, meta, tone, body: body.map(l => clip(l, w)), live: live && d.running })
  const narrow = w < 40
  const spinner = d.running ? SPIN[frame % SPIN.length]! : undefined

  // task: the title, the stats, the branch, then a rounded box with model + effort, the mode bars (two columns when they fit) and calm centred last
  const centre = (l: Line): Line => { const p = (w - len(l)) >> 1; return p > 0 ? [{ t: ' '.repeat(p) }, ...l] : l }
  const ph = d.phase ?? { kind: 'idle' as const }
  const goal: Line = d.title
    ? [d.running ? { t: '◎ ', c: 'claude', b: true } : { t: '✔ ', c: 'success' }, { t: marquee(d.title, w - 2, frame, d.running), b: true }]
    : d.taskAt !== undefined ? [{ t: 'naming task…', d: true }]
    : [{ t: 'your next prompt becomes the task', d: true }]
  const modelRow: Line = []
  if (d.model) modelRow.push({ t: ` ${d.model} `, bg: 'claude', b: true })
  if (d.effort) {
    const n = EFFORT[d.effort]
    if (modelRow.length) modelRow.push({ t: ' ' })
    modelRow.push(...(n ? [{ t: '▰'.repeat(n), c: 'suggestion' }, { t: '▱'.repeat(4 - n), c: 'subtle' }, { t: ' ' + d.effort, c: 'suggestion', b: true }] : [{ t: d.effort, c: 'suggestion', b: true }]))
  }
  // a stored choice as a bar like effort's: filled cells grow with the level, then its name
  const choice = <T extends string>(label: string, all: readonly T[], cur: T): Line => {
    const n = all.indexOf(cur)
    return [{ t: label + ' ', d: true }, { t: '▰'.repeat(n), c: 'success' }, { t: '▱'.repeat(all.length - 1 - n), c: 'subtle' }, { t: ' ' + cur, c: 'success', b: true }]
  }
  const modes: Line[] = []
  if (d.lean) modes.push(choice('lean', ['off', 'lite', 'full'], d.lean))
  if (d.workload) {
    const chip = choice('workload', ['off', 'sometimes', 'always'], d.workload)
    const dl = d.delegated ?? 0, main = d.tokens.input + d.tokens.cacheWrite + d.tokens.output
    if (dl > 0 && dl + main > 0) chip.push({ t: ` ${Math.round((100 * dl) / (main + dl))}%${narrow ? '' : ' delegated'}`, d: true, b: true })
    modes.push(chip)
  }
  if (d.testing) modes.push(choice('testing', ['off', 'light', 'thorough'], d.testing))
  if (d.advisor) {
    const chip = choice('advisor', ['low', 'mid', 'high'], d.advisor)
    if (d.advisorModel) {
      const name = d.advisorModel.replace(/^claude-/, '').replace(/-\d{8}$/, '')
      const a = modelRank(d.advisorModel), m = modelRank(d.model)
      chip.push({ t: ' ' }, { t: name, b: true })
      if (a !== undefined && m !== undefined) chip.push(a < m ? { t: narrow ? ' ⚠' : ' ⚠ weaker', c: 'warning', b: true } : a === m ? { t: ' =', d: true } : { t: '' })
    }
    modes.push(chip)
  }
  // rows exactly `iw` wide: model + effort, a rule, the modes in two columns when they fit (else one), calm centred alone
  const iw = narrow ? w : w - 6
  const mid = (l: Line): Line => { const c = clip(l, iw); const p = (iw - len(c)) >> 1; return padTo([{ t: ' '.repeat(p) }, ...c], iw) }
  const colW = (c: number, n: number) => Math.max(0, ...modes.filter((_, i) => i % n === c).map(len))
  const cols = modes.length > 1 && colW(0, 2) + 2 + colW(1, 2) <= iw ? 2 : 1
  const col1 = colW(0, cols), col2 = cols === 2 ? colW(1, 2) : 0
  const gridPad = ' '.repeat(Math.max(0, (iw - (col1 + (col2 ? 2 + col2 : 0))) >> 1))
  const inner: Line[] = []
  if (modelRow.length) inner.push(mid(modelRow))
  if (modelRow.length && (modes.length || d.calm) && !narrow) inner.push([{ t: '─'.repeat(iw), c: 'subtle' }])
  for (let i = 0; i < modes.length; i += cols) {
    const row = modes.slice(i, i + cols)
    inner.push(padTo([{ t: gridPad }, ...(row.length > 1 ? [...padTo(row[0]!, col1), { t: '  ' }, ...row[1]!] : row[0]!)], iw))
  }
  if (d.calm) inner.push(mid(choice('calm', ['off', 'on'], d.calm)))
  const box: Line[] = narrow || !inner.length ? inner
    : [[{ t: ' ╭' + '─'.repeat(iw + 2) + '╮', c: 'subtle' }], ...inner.map(l => [{ t: ' │ ', c: 'subtle' }, ...l, { t: ' │', c: 'subtle' }]), [{ t: ' ╰' + '─'.repeat(iw + 2) + '╯', c: 'subtle' }]]
  const items: Line[] = []
  if (d.taskAt !== undefined) items.push([{ t: fmtDur(now - d.taskAt) }])
  items.push([{ t: String(d.turns), b: true }, { t: d.turns === 1 ? ' turn' : ' turns', d: true }])
  if (d.changes && d.changes.files > 0) items.push([{ t: String(d.changes.files), b: true }, { t: d.changes.files === 1 ? ' file ' : ' files ', d: true }, { t: `+${d.changes.added}`, c: 'success' }, { t: ' ' }, { t: `−${d.changes.removed}`, c: 'error' }])
  if (d.touched?.length) {
    const edited = d.touched.filter(t => t.edited).length
    items.push([{ t: '✎ ', c: 'claude' }, { t: String(edited), b: true }, { t: ' edited', d: true }, ...(d.touched.length - edited ? [{ t: ` ${d.touched.length - edited} read`, d: true }] : [])])
  }
  sec('head', '▣ TASK', 'claude', [centre(goal), ...flow(items, w).map(centre), ...(d.branch ? [centre([{ t: `⎇ ${d.branch}`, d: true }])] : []), ...box], ph.kind !== 'idle')

  // session: drift, context, limits, cost and tokens
  sec('session', '◷ SESSION', zone(d.drift.score), sessionRows(d, w, now))

  // skills: the one running, a suggestion, then the last used
  {
    const sk = d.skills ?? []
    const newest = sk.at(-1)
    const running = !!newest && d.running && newest.at >= (d.skillsSince ?? Infinity)
    const rows: Line[] = []
    if (running) rows.push([{ t: '▸ ', c: 'claude' }, { t: newest!.name, c: 'claude', b: true }])
    for (const sug of suggestSkills(d, now)) rows.push(sug.auto
      ? [{ t: '⚡ ', c: 'success' }, { t: sug.name, c: 'success', b: true }, { t: ' · auto · ' + sug.why, d: true }]
      : [{ t: '→ ', c: 'suggestion' }, { t: sug.name, c: 'suggestion', b: true }, { t: ' · ' + sug.why, d: true }])
    for (const s of sk.slice(0, running ? -1 : undefined).slice(-3).reverse()) rows.push([{ t: `${s.name} · ${fmtDur(Math.max(0, now - s.at))}`, d: true }])
    if (rows.length) sec('skills', '✦ SKILLS', running ? 'claude' : 'suggestion', rows)
  }

  // agents: the workers (only while the session has sub agents), then the project's created agents
  const ag = d.agents ?? []
  const cards = d.projectAgents ?? []
  if (ag.length || cards.length) {
    const running = ag.filter(a => a.endedAt === undefined)
    const ended = ag.filter(a => a.endedAt !== undefined).reverse()
    const shownEnded = ended.slice(0, MAX_AGENT_ROWS)
    const rows: Line[] = [...running, ...shownEnded].map(a => agentRow(a, w, frame, d.running, now, cards.find(c => c.name === a.type)?.icon))
    const total = d.delegated ?? ag.reduce((n, a) => n + a.tokens, 0)
    if (ended.length > shownEnded.length) rows.push([{ t: `+${ended.length - shownEnded.length} more · ${fmtTok(Math.max(0, total - running.reduce((n, a) => n + a.tokens, 0) - shownEnded.reduce((n, a) => n + a.tokens, 0)))}`, d: true }])
    if (cards.length) rows.push([{ t: 'created', d: true }], ...createdRows(cards, ag, w, MAX_CREATED_ROWS))
    const meta = [running.length ? `${running.length} running` : '', ag.length ? `${fmtTok(total)} total` : '', cards.length ? `${cards.length} created` : ''].filter(Boolean).join(' · ')
    sec('agents', '⌁ AGENTS', 'claude', rows, running.length > 0, meta)
  }

  // todo: Claude's own task list, while it has one
  const td = d.todos ?? []
  if (td.length) {
    const done = td.filter(t => t.state === 'done').length
    const shown = td.length > 8 ? [...td.filter(t => t.state !== 'done'), ...td.filter(t => t.state === 'done')].slice(0, 8) : td
    const rows: Line[] = shown.map(t => [CHECK[t.state](spinner), { t: ' ' }, t.state === 'todo' ? { t: t.text, d: true } : t.state === 'done' ? { t: t.text, d: true } : { t: t.text, b: true }])
    if (td.length > shown.length) rows.push([{ t: `+${td.length - shown.length} more`, d: true }])
    sec('todo', '☰ TODO', done === td.length ? 'success' : 'claude', rows, td.some(t => t.state === 'working'), `${done} of ${td.length}`)
  }


  return out
}

/**
 * The title-tab layout: per section a tab filled in its tone, its meta dim after it, then a rule (a light sweeps it
 * only where work is flowing, and only while a turn runs), then its body indented one column. No side borders.
 */
const TITLE_TONE: Record<string, string> = { claude: 'claude', success: 'success', warning: 'warning', error: 'error', suggestion: 'suggestion', subtle: 'subtle' }
export function layout(secs: Section[], w: number, frame: number, running: boolean): Line[] {
  const out: Line[] = []
  secs.forEach((sec, k) => {
    if (sec.title) {
      const [, ico = '', name = sec.title] = /^(\S+) (.*)$/.exec(sec.title) ?? []
      const head: Line = [{ t: ` ${ico} ${name.toLowerCase()} `, bg: TITLE_TONE[sec.tone], b: true }, ...(sec.meta ? [{ t: ' ' + sec.meta, d: true }] : []), { t: ' ' }]
      out.push([...head, ...rule(Math.max(4, w - len(head)), running && sec.live ? frame * 2 - k * 9 : undefined)])
    }
    for (const l of sec.body) out.push([{ t: ' ' }, ...l])
    out.push([])
  })
  return out.map(l => clip(l, w))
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

export const PANE_FRAME_MS = 120

// ── pipeline: you → model → tools, drawn in the pane's free rows ──

/** A new `git commit` anywhere in a command, not an amend. */
export const COMMIT_RE = /\bgit\s+commit\b(?![^\n;&|]*--amend)/
export const TEST_RE = /\b(make (test|check)|npm (run )?test|pnpm test|yarn test|bun test|cargo test|pytest|go test|claude plugin test)\b/

/** What the session is doing: the model writing, a tool running, a dialog waiting on the person, or nothing. */
export type Phase = { kind: 'thinking' } | { kind: 'tool'; verb: string; target: string } | { kind: 'waiting' } | { kind: 'idle' }

const GLYPH: Record<string, string> = { reading: '≡', editing: '✎', searching: '⌕', running: '>_', testing: '✔' }

/** The verb and target a tool call shows while it runs, from its name and input. */
export function toolPhase(tool: string, input: Record<string, unknown>): Phase {
  const base = (p: unknown) => String(p ?? '').split('/').slice(-2).join('/')
  if (tool === 'Read') return { kind: 'tool', verb: 'reading', target: base(input.file_path) }
  if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') return { kind: 'tool', verb: 'editing', target: base(input.file_path ?? input.notebook_path) }
  if (tool === 'Grep' || tool === 'Glob') return { kind: 'tool', verb: 'searching', target: String(input.pattern ?? '') }
  if (tool === 'Bash') {
    const cmd = String(input.command ?? '')
    const m = TEST_RE.exec(cmd)
    return m ? { kind: 'tool', verb: 'testing', target: m[0] } : { kind: 'tool', verb: 'running', target: cmd.split('\n')[0]! }
  }
  return { kind: 'tool', verb: 'using', target: tool.replace(/^mcp__/, '').replace(/__/g, ' ') }
}

/** The pipeline's height in rows. */
export const PIPE_ROWS = 1
const PIPE_W = 24
const EFFORT: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }
const PHASE_TONE = { thinking: 'claude', tool: 'suggestion', waiting: 'warning', idle: 'subtle' } as const

/**
 * One centred pill in the phase's colour (inverse): thinking has a spinner, the model and the turn's tokens; a tool its
 * glyph, verb and target; waiting a blinking `?`. Idle is a dim, still `○ idle`: it reads no frame. None when it does not fit.
 */
export function pipeline(p: Phase, frame: number, w: number, rows: number, turnTok = 0): Line[] {
  if (rows < PIPE_ROWS || w < PIPE_W) return []
  const tone = PHASE_TONE[p.kind]
  const pill = (t: string): Seg => ({ t: ` ${t} `, bg: tone, b: true })
  const seg: Seg =
    p.kind === 'idle' ? { t: ' ○ idle ', c: 'subtle', d: true }
    : p.kind === 'thinking' ? pill(`${SPIN[frame % SPIN.length]} model · thinking${turnTok > 0 ? ' ' + fmtTok(turnTok) : ''}`)
    : p.kind === 'waiting' ? pill(`${(frame >> 2) % 2 ? ' ' : '?'} waiting on you`)
    : pill(`${GLYPH[p.verb] ?? '·'} ${p.verb} ${marquee(p.target, Math.max(4, w - 6 - p.verb.length - 3), frame, true)}`)
  const c = clip([seg], w)
  const pad = (w - len(c)) >> 1
  return [pad > 0 ? [{ t: ' '.repeat(pad) }, ...c] : c]
}

/** The tool-mix strip's height in rows, and how long the knowledge segment stays lit. */
export const KNOW_ROWS = 2
export const KNOW_LIT_MS = 2000

export type MixKind = keyof Mix
const MIX_KINDS: MixKind[] = ['find', 'read', 'edit', 'run', 'test', 'know']
const MIX_GLYPH: Record<MixKind, string> = { find: '⌕', read: '≡', edit: '✎', run: '›', test: '✔', know: '↯' }
const MIX_TONE: Record<MixKind, string> = { find: 'subtle', read: 'subtle', edit: 'warning', run: 'claude', test: 'success', know: 'suggestion' }

/** The counting kind of a main-loop tool call: knowledge touches count as know, not read; other tools none. */
export function kindOf(tool: string, input: Record<string, unknown>): MixKind | undefined {
  if (knowOp(tool, input)) return 'know'
  if (tool === 'Read') return 'read'
  if (tool === 'Grep' || tool === 'Glob') return 'find'
  if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') return 'edit'
  if (tool === 'Bash') return TEST_RE.test(String(input.command ?? '')) ? 'test' : 'run'
  return undefined
}

/** Cell counts per kind summing to exactly `width`, largest remainder, at least 1 for each nonzero kind. */
export function mixCells(mix: Mix, width: number): Partial<Record<MixKind, number>> {
  const kinds = MIX_KINDS.filter(k => mix[k] > 0)
  const total = kinds.reduce((n, k) => n + mix[k], 0)
  const out: Partial<Record<MixKind, number>> = {}
  if (!total) return out
  const exact = (k: MixKind) => (mix[k] * width) / total
  let sum = 0
  for (const k of kinds) { out[k] = Math.max(1, Math.floor(exact(k))); sum += out[k]! }
  while (sum < width) { const k = kinds.reduce((a, b) => (exact(b) - out[b]! > exact(a) - out[a]! ? b : a)); out[k]!++; sum++ }
  while (sum > width) { const k = kinds.filter(x => out[x]! > 1).reduce((a, b) => (out[b]! - exact(b) > out[a]! - exact(a) ? b : a)); out[k]!--; sum-- }
  return out
}

/**
 * Two rows, centred, under the pipeline: this session's tool calls split by kind as a bar (find, read, edit, run, test,
 * know; the know segment bold, lit for 2000 ms after a knowledge read or write) and ` ↯NN%` its know share; under it one
 * legend row (glyph and word per kind in use, in its tone), and ` ⚠N` when entries are stale. Empty: a dim `▱` row and `≡ know`.
 * None when it does not fit.
 */
export type KnowView = { mix?: Mix; stats?: KnowStats; op?: 'read' | 'write'; at?: number }
export function knowStrip(k: KnowView, now: number, w: number, rows: number): Line[] {
  if (rows < KNOW_ROWS || w < PIPE_W) return []
  const bw = Math.min(w - 4, 30)
  const centre = (l: Line): Line => { const c = clip(l, w); const pad = (w - len(c)) >> 1; return pad > 0 ? [{ t: ' '.repeat(pad) }, ...c] : c }
  const mix = k.mix ?? ZERO_MIX
  const total = MIX_KINDS.reduce((n, x) => n + mix[x], 0)
  if (!total) return [centre([{ t: '▱'.repeat(bw), d: true }]), centre([{ t: '≡ know', d: true }])]
  const cells = mixCells(mix, bw)
  const lit = k.op && k.at !== undefined && now - k.at < KNOW_LIT_MS ? k.op : undefined
  const bar: Line = []
  const legend: Line = []
  for (const kind of MIX_KINDS) {
    const n = cells[kind]
    if (!n) continue
    const isKnow = kind === 'know'
    const dim = kind === 'read' ? { d: true } : {}
    bar.push({ t: '▰'.repeat(n), c: MIX_TONE[kind], ...dim, ...(isKnow ? { b: true } : {}), ...(isKnow && lit ? { bg: lit === 'read' ? 'suggestion' : 'warning' } : {}) })
    legend.push({ t: (legend.length ? ' ' : '') + MIX_GLYPH[kind] + kind, c: MIX_TONE[kind], ...dim })
  }
  const knowPct = Math.round((mix.know * 100) / total)
  bar.push({ t: ` ↯${mix.know > 0 && knowPct === 0 ? '<1' : knowPct}%`, c: 'suggestion', b: true })
  if ((k.stats?.stale ?? 0) > 0) legend.push({ t: ` ⚠${k.stats!.stale}`, c: 'warning' })
  return [centre(bar), centre(legend)]
}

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

/**
 * The pane's free rows, exactly `free` of them: blank filler on top, then the pipeline and the knowledge strip.
 * Too few rows drops the strip first, then the pipeline.
 */
export function bottomStack(parts: { pipe: Line[]; strip: Line[] }, free: number): Line[] {
  if (free <= 0) return []
  let { pipe, strip } = parts
  if (pipe.length + strip.length > free) strip = []
  if (pipe.length + strip.length > free) pipe = []
  const body = [...pipe, ...strip]
  return [...Array.from({ length: free - body.length }, (): Line => []), ...body]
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

/** Whether a tool call reads or writes the knowledge store (or the glossary), from its name and input. */
export function knowOp(tool: string, input: Record<string, unknown>): 'read' | 'write' | undefined {
  if (tool === 'Read') { const p = String(input.file_path ?? ''); return p.includes('.claude/helm/knowledge/') || /(^|\/)GLOSSARY\.md$/.test(p) ? 'read' : undefined }
  if (tool === 'Bash') {
    const c = String(input.command ?? '')
    return /\b(cat|head|tail|less|bat|sed|awk|grep|rg)\b/.test(c) && /(\.claude\/helm\/knowledge\/|(^|[\s\/])GLOSSARY\.md)/.test(c) ? 'read' : undefined
  }
  if (tool !== 'mcp__helm__knowledge') return undefined
  const a = String(input.action ?? '')
  return (KNOW_READ as readonly string[]).includes(a) ? 'read' : (KNOW_WRITE as readonly string[]).includes(a) ? 'write' : undefined
}
