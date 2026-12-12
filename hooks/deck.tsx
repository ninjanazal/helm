import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { KnowView } from './deck-core'
import type { Migrated } from './migrate'
import { COMMIT_RE, anchorTask, autoTitle, titleOf, ZERO_MIX, kindOf, KNOW_ROWS, migrateNotes, DRIFT_AT, PANE_FRAME_MS, PIPE_ROWS, TEST_RE, addCtx, addFive, addSkill, skillCommand, keepLimits, knowOp, agentDone, applyStep, applyTodo, deck, driftOf, isDeckOn, bottomStack, knowStrip, layout, pipeline, terms, tokenSplit, toolPhase, localTopic, verdict } from './deck-core'
import type { DeckData, FeedItem, Phase, StepUsage } from './deck-core'
import type { DeckDone, DeckState } from '../types'
import { readLevel } from './lean'
import { readLevel as readCalm } from './calm'
import { readLevel as readTesting } from './testing'
import { readAdvisorModel } from './advisor'
import { trackerFor } from './pipeline'
import { judgeDue, runJudge } from './judge'
import type { parseVerdict } from './judge'
import { knowledgeStats } from './knowledge'
import type { KnowStats } from './knowledge'
import { agentCard } from './knowledge/agents'
import { projectRoot } from './root'
import { liveBeat, livePeers, liveRefresh, liveState } from './live'

/**
 * The deck pane: the session's health beside the chat. Every figure comes from the engine (session.measure,
 * $.session.usage, turn.step usage, session.compact, tool.call) or git; nothing is invented.
 * It animates only while a turn runs.
 */

const PANE = 'helm-deck'
const blank = (): DeckState => ({ turns: 0, compactions: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, feed: [], recent: [], taskTerms: [], mix: { ...ZERO_MIX } })
const state_ = atom({ plugin: 'helm', key: 'deck' } as const, blank(), { shape: 'deck-1' })
const frame = atom({ plugin: 'helm', key: 'deckFrame' } as const, 0)

let running = false
/** Repo set up by /setup-matt-pocock-skills; refreshed at session start and on each prompt. */
let tracker = false
/** What the main session is doing, for the pipeline; waiting is read at draw time from the pane's props. */
let phase: Phase = { kind: 'idle' }
/** The knowledge store's figures and its last read or write, for the strip under the pipeline. */
let know: KnowView = {}
async function refreshKnow($: EngineInterface) { know = { ...know, stats: await knowledgeStats($).catch(() => undefined) } }
/** The project's agents (<root>/.claude/agents/*.md), read at session start and after an agent is saved. */
async function refreshAgents($: EngineInterface) {
  const dir = `${await projectRoot($)}/.claude/agents`
  const names = await Promise.resolve($.fs.list(dir)).then(l => (Array.isArray(l) ? l : []) as unknown[], () => [])
  const files = names.map(e => (typeof e === 'string' ? e : (e as { name?: unknown } | null)?.name))
    .filter((n): n is string => typeof n === 'string').map(n => n.replace(/\/+$/, '')).filter(n => n.endsWith('.md'))
  const cards = await Promise.all(files.map(async f => {
    const md = await Promise.resolve($.fs.read(`${dir}/${f}`)).then(String, () => undefined)
    return md === undefined ? undefined : agentCard(f.slice(0, -3), md)
  }))
  const projectAgents = cards.filter((c): c is NonNullable<typeof c> => !!c).sort((a, b) => a.name.localeCompare(b.name))
  await set($, s => ({ ...s, projectAgents }))
}
/** The focus judge: one nested call at a time, the turn of the last attempt (kept even when it fails), the last prompts it reads. */
let judging = false
let lastTry: number | undefined
let lastAsks: string[] = []
let tickGen = 0
/** Off (/helm:switch off): no auto-open, no reopen after /clear, no polling. */
let deckIsOn = true
/** helm as a whole is on: lean mode follows the deck's switch. */
export const helmIsOn = () => deckIsOn
let deckKey: string | undefined

/** Per-project store key for the on/off choice, pinned to the launch directory. */
async function onKey($: EngineInterface): Promise<string> {
  if (!deckKey) deckKey = `deckOn:${(await $.session.cwd().catch(() => '')) || 'default'}`
  return deckKey
}

function set($: EngineInterface, fn: (s: DeckState) => DeckState) {
  return update($, state_, fn)
}
const quiet = async (fn: () => Promise<unknown>) => { try { await fn() } catch { /* display only */ } }

function addFeed(s: DeckState, f: Omit<FeedItem, 'at'>, at: number): DeckState {
  return { ...s, feed: [...s.feed, { ...f, at }].slice(-20) }
}

// Coordination with other sessions in this folder (live.ts): the deck shows the peers and whom this session waits for.
let liveView: Pick<DeckData, 'peers' | 'waitingOn'> = {}
const livePeersNow = () => liveView

/** Heartbeat: keeps this session's entry live, with the current task title, and refreshes the peers shown. */
export async function liveSync($: EngineInterface) {
  if (!deckIsOn) return
  const s = await read($, state_)
  await liveBeat($, s.title ?? s.task ?? '')
  await liveRefresh($)
  liveView = livePeers(await $.clock.now())
}

async function poll($: EngineInterface) {
  const cwd = await $.session.cwd().catch(() => undefined)
  const opts = cwd ? { cwd, timeoutMs: 3000 } : { timeoutMs: 3000 }
  await quiet(async () => {
    const u = await $.session.usage()
    const now = await $.clock.now()
    await set($, s => ({ ...s, ctx: u.context, limits: keepLimits(s.limits, (u.rateLimits ?? []).map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt })), now), cost: u.cost?.usd, startedAt: u.startedAt }))
  })
  await quiet(async () => {
    const lean = await readLevel($)
    await set($, s => (s.lean === lean ? s : { ...s, lean }))
  })
  await quiet(async () => {
    const calm = await readCalm($)
    await set($, s => (s.calm === calm ? s : { ...s, calm }))
  })
  await quiet(async () => {
    const testing = await readTesting($)
    await set($, s => (s.testing === testing ? s : { ...s, testing }))
  })
  await quiet(async () => {
    const advisorModel = await readAdvisorModel($)
    await set($, s => (s.advisorModel === advisorModel ? s : { ...s, advisorModel }))
  })
  await quiet(async () => {
    const r = await $.process.run(['git', 'status', '--porcelain', '-b'], opts)
    if (r.exitCode !== 0) return
    const lines = String(r.stdout).split('\n').filter(Boolean)
    const branch = lines[0]?.replace(/^## /, '').split('...')[0]
    let added = 0, removed = 0
    const n = await $.process.run(['git', 'diff', '--numstat', 'HEAD'], opts).catch(() => undefined)
    if (n && n.exitCode === 0) for (const l of String(n.stdout).split('\n')) {
      const [a, r] = l.split('\t')  // binary files show '-': counted as a file, no lines
      added += Number(a) || 0
      removed += Number(r) || 0
    }
    const changes = { files: lines.length - 1, added, removed }
    await set($, s => ({ ...s, branch, changes: s.changes && s.changes.files === changes.files && s.changes.added === added && s.changes.removed === removed ? s.changes : changes }))
  })
}

const ctxPct = (s: DeckState) => s.ctx?.percent ?? (s.ctx?.tokens ? (100 * s.ctx.tokens) / s.ctx.window : 0)
const touchedPaths = (s: DeckState) => (s.touched ?? []).map(t => t.path)

function view(s: DeckState): DeckData {
  const pct = ctxPct(s)
  return {
    ...s,
    title: s.title,
    limits: s.limits ?? [],
    drift: driftOf({ ctxPct: pct, local: localTopic(s.taskTerms, s.recent, touchedPaths(s)), turns: s.turns, compactions: s.compactions, judge: s.judge }),
    running,
    tracker,
    ...livePeersNow(),
  }
}

/** The deck's live data, as the pane sees it. */
export async function deckData($: EngineInterface): Promise<DeckData> {
  return view(await read($, state_))
}

export const registerDeck: Register = on => {

  on('turn.start', async ($, e, next) => {
    if (!(e as { agentId?: string }).agentId) {
      running = true
      phase = { kind: 'thinking' }
      const now = await $.clock.now()
      if (deckIsOn) await quiet(() => liveState($, 'working'))
      await quiet(() => set($, s => ({ ...s, curDone: false, ask: undefined, cur: { ask: s.ask, cost0: s.cost, seq: '', at: now, tok0: totalTok(s), whole: 0, edits: 0 } })))
    }
    return next(e)
  })




  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) {
      const now = await $.clock.now()
      await quiet(() => set($, s => addFeed({ ...s, compactions: s.compactions + 1 }, { kind: 'note', text: `context compacted (${e.trigger})`, tone: 'warn' }, now)))
    }
    return r
  })


  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, state_)
    const f = await read($, frame)
    const cols = e.props.bodyColumns
    const w = Math.max(24, cols - 2)
    const now = await $.clock.now()
    const p: Phase = running && e.props.isPromptCovered ? { kind: 'waiting' } : running ? phase : { kind: 'idle' }
    const v = { ...view(s), phase: p }
    const lines = layout(deck(v, w - 1, f, now), w, f, running)
    const strip = knowStrip({ ...know, mix: s.mix }, now, w - 1, KNOW_ROWS).map(l => [{ t: ' ' }, ...l])
    const pipe = pipeline(p, f, w - 1, PIPE_ROWS, s.cur && !s.curDone ? totalTok(s) - s.cur.tok0 : 0).map(l => [{ t: ' ' }, ...l])
    const bodyRows = e.props.placement === 'dock' ? (e.props.scroll?.bodyRows ?? 0) : 0
    if (bodyRows > 0) {
      lines.splice(Math.max(0, bodyRows - pipe.length - strip.length))
      lines.push(...bottomStack({ pipe, strip }, bodyRows - lines.length))
    } else {
      lines.push(...pipe, ...strip)
    }
    return (
      <Box flexDirection="column" width={cols} paddingX={1}>
        {lines.map((l, i) => (
          <Text key={`d${i}`} wrap="truncate-end">
            {l.length ? l.map((x, j) => <Text key={`d${i}s${j}`} color={x.bg ? 'inverseText' : x.c} backgroundColor={x.bg} weight={x.b ? 'bold' : undefined} dimColor={x.d} >{x.t}</Text>) : ' '}
          </Text>
        ))}
      </Box>
    )
  })
}

// ── called from register.tsx's own hooks (the engine allows one unmatched hook per event per plugin) ──

export async function deckStart($: EngineInterface) {
  let stored: unknown
  await quiet(async () => { stored = await $.store.get(await onKey($)) })
  deckIsOn = isDeckOn(stored)
  await quiet(async () => { tracker = await trackerFor($) })
  await quiet(() => refreshKnow($))
  await quiet(() => refreshAgents($))
  // /clear and /new fire session.start again: only the newest registration's timers do work.
  const gen = ++tickGen
  $.clock.every(PANE_FRAME_MS, () => void (gen === tickGen && deckIsOn && running && quiet(() => update($, frame, f => f + 1))))
  $.clock.every(5000, () => void (gen === tickGen && deckIsOn && quiet(() => poll($))))
  $.clock.every(5000, () => void (gen === tickGen && deckIsOn && quiet(() => liveSync($))))
  // /clear's reset closes panes after session.start returns, so an open right after next(e) can be undone:
  // reopen a few times once the session has settled (opening an open pane is a no-op).
  let reopens = 0
  $.clock.every(600, () => void (gen === tickGen && reopens++ < 4 && deckOpen($)))
  if (deckIsOn) void poll($)
}

/** Opens the deck once the session has settled: opened before next(e), /clear's reset closes it again. */
export function deckOpen($: EngineInterface) {
  if (!deckIsOn) return
  void quiet(async () => {
    const r = await $.ui.open({ id: PANE, title: 'Deck' })
    if (r?.isPlaced) reopenPending = false
  })
}

/** Set by /clear until the deck is drawn again; the next prompt retries if the timer could not. */
let reopenPending = false

/**
 * /clear ends the session (session.end, reason 'clear') and no session.start follows, so deckStart's reopen
 * never runs for it. Reopen from here, now and a few times once the cleared session has settled.
 */
export function deckCleared($: EngineInterface) {
  if (!deckIsOn) return
  reopenPending = true
  const gen = tickGen
  let n = 0
  deckOpen($)
  $.clock.every(600, () => void (gen === tickGen && reopenPending && n++ < 8 && deckOpen($)))
}

export async function deckPrompt($: EngineInterface, e: { text: string; isMeta?: true; command?: unknown }) {
  if (reopenPending) deckOpen($)
  await quiet(async () => { tracker = await trackerFor($) })
  await quiet(async () => {
    if (e.isMeta) return
    // the next turn's receipt names what was asked: the first line, commands included
    const ask = e.text.trim().split('\n')[0]!.replace(/\s+/g, ' ').slice(0, 60)
    await set($, s => ({ ...s, ask }))
    const now = await $.clock.now()
    const cmd = e.text.trim()
    await set($, s => {
      const name = skillCommand(cmd, (s.skills ?? []).map(k => k.name))
      return { ...s, skillsSince: now, ...(name ? { skills: addSkill(s.skills, { name, at: now, via: 'command' }) } : {}) }
    })
    if (e.command || cmd.startsWith('/')) return
    const t = [...terms(e.text)]
    await set($, s => {
      if (!s.task) return { ...s, task: e.text.trim().split('\n')[0]!.slice(0, 80), title: s.title ?? autoTitle(e.text.trim().split('\n')[0]!), taskAt: now, taskTerms: t, recent: [] }
      // a prompt of fewer than 3 content terms is chatter: it never counts as drift
      const recent = t.length >= 3 ? [...s.recent, t].slice(-3) : s.recent
      const touched = touchedPaths(s)
      const before = localTopic(s.taskTerms, s.recent, touched)
      const after = localTopic(s.taskTerms, recent, touched)
      const s2 = { ...s, recent }
      return after - before > 0.25 && after > 0.6 ? addFeed(s2, { kind: 'topic', text: e.text.trim().slice(0, 40), tone: 'warn' }, now) : s2
    })
    if (t.length >= 3) lastAsks = [...lastAsks, e.text.trim().replace(/\s+/g, ' ').slice(0, 200)].slice(-3)
    void maybeJudge($)
  })
}

/** What a finished judge call does to the state: a verdict is recorded with the turn it was asked on; no reply only adds a dim note; a re-anchored task (taskAt moved) gets nothing. */
export function applyJudge(s: DeckState, r: ReturnType<typeof parseVerdict>, at: number | undefined, asked: number, now: number): DeckState {
  if (s.taskAt !== at) return s
  if (!r) return addFeed(s, { kind: 'note', text: 'judge: no reply', tone: 'dim' }, now)
  return addFeed({ ...s, judge: { ...r, turn: asked } }, { kind: 'note', text: `judge: ${r.verdict}`, note: r.why.slice(0, 60), tone: r.verdict === 'on' ? 'good' : 'warn' }, now)
}

/** Asks the cheap judge whether the work left the task. Async and never blocking; a failed call keeps the local score. */
async function maybeJudge($: EngineInterface) {
  const s0 = await read($, state_)
  if (!s0.task || !judgeDue(s0.turns, lastTry, judging)) return
  judging = true
  lastTry = s0.turns
  // a re-anchor while the call is in flight makes its verdict stale: it is written only to the task it was asked about
  const at = s0.taskAt
  const asked = s0.turns
  try {
    await quiet(async () => {
      const r = await runJudge($, { task: s0.task!, prompts: lastAsks, targets: touchedPaths(s0).slice(-5) })
      const now = await $.clock.now()
      await set($, s => applyJudge(s, r, at, asked, now))
    })
  } finally { judging = false }
}

const totalTok = (s: DeckState) => tokenSplit(s.tokens).total

/** One feed note after the legacy move: it moved, it stopped, or both stores exist; and the stray `.claude/helm` folders found. */
export async function deckMigrated($: EngineInterface, m: Migrated) {
  const texts = migrateNotes(m)
  const stray = m.strays.length ? `${m.strays.length} stray .claude/helm folder${m.strays.length > 1 ? 's' : ''}` : ''
  if (!texts.length && !stray) return
  const now = await $.clock.now()
  await quiet(() => set($, s => {
    let n = s
    for (const text of texts) n = addFeed(n, { kind: 'note', text, tone: 'warn' }, now)
    if (stray) n = addFeed(n, { kind: 'note', text: stray, note: m.strays[0], tone: 'warn' }, now)
    return n
  }))
}

export async function deckTurnDone($: EngineInterface, e: { agentId?: string }) {
  if (e.agentId) {
    const at = await $.clock.now()
    await quiet(() => set($, s => ({ ...s, agents: agentDone(s.agents ?? [], e.agentId!, at) })))
    return
  }
  running = false
  phase = { kind: 'idle' }
  const now = await $.clock.now()
  // the cost now, so the turn's share is its own (the 5s poll may lag)
  const cost = await $.session.usage().then(u => u.cost?.usd).catch(() => undefined)
  await quiet(() => set($, s => {
    const n = s.turns + 1
    if (!s.cur) return { ...s, turns: n, cost: cost ?? s.cost, ctxSeries: addCtx(s.ctxSeries, s.ctx ? ctxPct(s) : undefined) }
    const spent = cost !== undefined && s.cur.cost0 !== undefined ? Math.max(0, cost - s.cur.cost0) : undefined
    const done: DeckDone = { n, seq: s.cur.seq, tok: totalTok(s) - s.cur.tok0, ms: now - s.cur.at, ...verdict(s.cur), ask: s.cur.ask, cost: spent }
    return { ...s, turns: n, cost: cost ?? s.cost, curDone: true, history: [...(s.history ?? []), done].slice(-8), ctxSeries: addCtx(s.ctxSeries, s.ctx ? ctxPct(s) : undefined) }
  }))
  await quiet(() => update($, frame, f => f + 1))
  if (deckIsOn) await quiet(() => liveState($, 'idle'))
}

/** A sub agent's step: counted on its own card, never in the main-session totals (see applyStep). */
async function agentStep($: EngineInterface, e: { agentId?: string; model: string; effort?: unknown }, u: StepUsage | undefined) {
  const now = await $.clock.now()
  // ask the engine for its task until the card has one (the list may not hold a just-spawned agent yet)
  const known = ((await read($, state_)).agents ?? []).some(a => a.id === e.agentId && a.task)
  const info = known ? undefined : await $.agent.list().then(l => l.find(a => a.id === e.agentId)).catch(() => undefined)
  await set($, s => applyStep(s, e, u, now, info && { task: info.description, type: info.type }))
}

export async function deckStep($: EngineInterface, e: { agentId?: string; model: string; effort?: unknown }, u: StepUsage | undefined) {
  if (e.agentId) return quiet(() => agentStep($, e, u))
  await quiet(async () => {
    const now = await $.clock.now()
    await set($, s => applyStep(s, e, u, now))
  })
}

export async function deckMeasure($: EngineInterface, e: { context: DeckState['ctx']; rateLimits?: unknown }) {
  const rl = Array.isArray(e.rateLimits) ? (e.rateLimits as { kind: string; percentUsed: number; resetsAt?: string }[]) : []
  const at = await $.clock.now()
  await quiet(() => set($, s => {
    const l = rl.find(r => /five|5h/i.test(r.kind))
    return { ...s, ctx: e.context, limits: keepLimits(s.limits, rl.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt })), at), ...addFive(s.fiveSeries, s.fiveAt, l?.percentUsed, l?.resetsAt, at) }
  }))
}

/** A main-session tool call is about to run: the pipeline shows it until it returns. */
export function deckToolStart(e: { tool: string; agentId?: string }) {
  if (e.agentId) return
  const a = e as unknown as Record<string, unknown>
  phase = toolPhase(e.tool, (a.input ?? a) as Record<string, unknown>)
}

export async function deckTool($: EngineInterface, e: { tool: string; agentId?: string }, r: unknown) {
  if (!e.agentId && phase.kind === 'tool') phase = { kind: 'thinking' }
  await quiet(async () => {
    if ((e as { agentId?: string }).agentId) return
    const now = await $.clock.now()
    const a = e as unknown as Record<string, unknown>
    const input = (a.input ?? a) as Record<string, unknown>
    const err = !!(r as { isError?: boolean }).isError
    if (e.tool === 'Skill' && typeof input.skill === 'string' && input.skill) await set($, s => ({ ...s, skills: addSkill(s.skills, { name: String(input.skill), at: now, via: 'tool' }) }))
    const base = (p: unknown) => String(p ?? '').split('/').slice(-2).join('/')
    let f: Omit<FeedItem, 'at'> | undefined
    const tool = e.tool
    if (tool === 'Read') {
      const ranged = input.offset !== undefined || input.limit !== undefined
      f = { kind: 'read', text: base(input.file_path), note: ranged ? 'range' : 'whole file', tone: ranged ? 'dim' : 'warn' }
    } else if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') {
      f = { kind: 'edit', text: base(input.file_path ?? input.notebook_path), note: err ? 'failed' : undefined, tone: err ? 'bad' : undefined }
    } else if (tool === 'Grep' || tool === 'Glob') {
      f = { kind: 'find', text: `${tool.toLowerCase()} ${String(input.pattern ?? '')}`.slice(0, 40), tone: 'dim' }
    } else if (tool === 'Bash') {
      const cmd = String(input.command ?? '')
      if (TEST_RE.test(cmd)) {
        const m = TEST_RE.exec(cmd)![0]
        f = { kind: 'test', text: m, note: err ? 'failed' : 'passed', tone: err ? 'bad' : 'good' }
      } else f = { kind: 'run', text: cmd.split('\n')[0]!.slice(0, 40), note: err ? 'exit≠0' : COMMIT_RE.test(cmd) ? 'commit' : undefined, tone: err ? 'bad' : undefined }
    } else if (tool === 'TodoWrite' || tool === 'TaskCreate' || tool === 'TaskUpdate') {
      if (!err) await set($, s => ({ ...s, todos: applyTodo(s.todos ?? [], tool, input, JSON.stringify(r)) }))
    } else if (tool === 'Agent' || tool === 'Task') {
      f = { kind: 'note', text: `agent: ${String(input.description ?? '')}`.slice(0, 40) }
    }
    const fp = String(input.file_path ?? input.notebook_path ?? '')
    const op = knowOp(tool, input)
    const kind = kindOf(tool, input)
    if (kind && !err) await set($, s => ({ ...s, mix: { ...(s.mix ?? ZERO_MIX), [kind]: (s.mix?.[kind] ?? 0) + 1 } }))
    if (op && !err) {
      know = { ...know, op, at: now }
      await refreshKnow($)
    }
    if (tool === 'mcp__helm__knowledge' && input.action === 'agent' && !err) await quiet(() => refreshAgents($))
    if (fp && (tool === 'Read' || tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit')) {
      const cwd = (await $.session.cwd().catch(() => '')) ?? ''
      const rel = cwd && fp.startsWith(cwd + '/') ? fp.slice(cwd.length + 1) : fp.split('/').slice(-3).join('/')
      const edited = tool !== 'Read' && !err
      await set($, s => {
        const prev = s.touched ?? []
        const was = prev.find(x => x.path === rel)?.edited ?? false
        return { ...s, touched: [...prev.filter(x => x.path !== rel), { path: rel, edited: edited || was }].slice(-30) }
      })
    }
    if (f) await set($, s => addFeed(s, f!, now))
    if (f && f.kind !== 'topic' && f.kind !== 'note') {
      // A tool call means a turn is running, even if its turn.start was missed (e.g. a reload mid-turn).
      if (!running) running = true
      await set($, s => (s.cur && !s.curDone ? s : { ...s, curDone: false, cur: { seq: '', at: now, tok0: totalTok(s), whole: 0, edits: 0 } }))
      const k = f.kind
      const letter = { find: 'f', read: 'r', edit: 'e', test: 't', run: 'x' }[k]
      const verb = { find: 'searching', read: 'reading', edit: 'editing', test: 'testing', run: 'running' }[k]
      await set($, s => (s.cur ? {
        ...s,
        cur: {
          ...s.cur,
          seq: (s.cur.seq + letter).slice(-200),
          doing: verb,
          target: f!.text,
          whole: s.cur.whole + (k === 'read' && f!.note === 'whole file' ? 1 : 0),
          edits: s.cur.edits + (k === 'edit' && !err ? 1 : 0),
          tests: k === 'test' ? !err : s.cur.tests,
        },
      } : s))
    }
  })
}

// ── the helm deck tool's actions ──

/** Turns the deck on or off for this project (remembered) and opens or closes the pane. */
export async function deckSet($: EngineInterface, isOn: boolean): Promise<string> {
  deckIsOn = isOn
  await quiet(async () => $.store.set(await onKey($), isOn))
  if (isOn) {
    await quiet(async () => { await $.ui.open({ id: PANE, title: 'Deck' }) })
    void poll($)
    return 'Deck on.'
  }
  reopenPending = false
  await quiet(async () => { await $.ui.close({ id: PANE }) })
  return 'Deck off.'
}

/** Opens the pane now; an off deck is turned on. */
export async function deckOpenNow($: EngineInterface): Promise<string> {
  if (!deckIsOn) await deckSet($, true)
  else {
    await quiet(async () => { await $.ui.open({ id: PANE, title: 'Deck' }) })
    void poll($)
  }
  return 'Deck opened.'
}

/** Re-anchors the task: drift and turn counts start again from it. */
export async function deckTask($: EngineInterface, text?: string, title?: string, check?: string): Promise<string> {
  const now = await $.clock.now()
  if (text?.trim()) { lastTry = undefined; lastAsks = [] }
  await set($, s => ({ ...anchorTask(s, text, title, now), check }))
  return `Deck task set: ${text?.trim() || titleOf(title) || ''}`
}

export async function deckReset($: EngineInterface): Promise<string> {
  lastTry = undefined
  lastAsks = []
  await set($, s => ({ ...blank(), ctx: s.ctx, limits: s.limits, fiveSeries: s.fiveSeries, fiveAt: s.fiveAt, skills: s.skills, skillsSince: s.skillsSince, cost: s.cost, startedAt: s.startedAt, projectAgents: s.projectAgents }))
  return 'Deck reset.'
}

export { DRIFT_AT }
