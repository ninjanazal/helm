import { expect, mock, test } from 'claude-code/testing'
import { COMMIT_RE, anchorTask, titleOf, addSkill, skillCommand, suggestSkills, keepLimits, petFace, fmtDur, addCtx, addFive, agentDone, agentStep, applyStep, applyTodo, bar, isDeckOn, drift, driftOf, localTopic, len, paceToLimit, overflows, advisorWeaker, readout, terms, topicShift, verdict, migrateNotes } from './deck-core'
import type { DeckData, FiveSample, Line } from './deck-core'
import { applyJudge, applyTitle } from './deck'
import type { DeckState } from '../types'

const data = (x: Partial<DeckData> = {}): DeckData => ({
  task: 'Add GDScript support to the parser', title: 'Add GDScript support', taskAt: 0, turns: 12, model: 'opus-5-5', effort: 'medium', branch: 'main', changes: { files: 3, added: 40, removed: 7 },
  ctx: { tokens: 118000, window: 200000, percent: 59 }, limits: [{ kind: 'five_hour', percentUsed: 42, resetsAt: 3 * 3600 }],
  compactions: 1, cost: 4.8, tokens: { input: 1000, output: 2000, cacheRead: 9000, cacheWrite: 1000 },
  touched: [{ path: 'hooks/deck.tsx', edited: true }, { path: 'hooks/tools.ts', edited: false }, { path: 'src/parser/query.rs', edited: false }],
  cur: { seq: 'ffrre', at: 0, tok0: 1000, doing: 'editing', target: 'hooks/deck-core.ts' }, history: [{ n: 11, seq: 'frr', tok: 31000, ms: 60000, result: 'warn', text: '2 whole-file reads' }, { n: 12, seq: 'ffret', tok: 18000, ms: 42000, result: 'ok', text: 'tests passed' }],
  drift: drift(59, 0.5, 12), feed: [{ at: 0, kind: 'find', text: 'grep exit', tone: 'dim' }], running: true, ...x,
})

test('drift weighs context, topic and turns, and topic shift counts new terms', () => {
  const d = drift(50, 0.5, 30)
  expect(Number(d.score.toFixed(2))).toBe(0.5)
  const task = terms('add gdscript support to the parser')
  expect(topicShift(task, terms('gdscript grammar for the parser'))).toBe(1 / 3)
  expect(topicShift(task, new Set())).toBe(0)
})

test('localTopic: chatter that does not repeat is not drift, a repeated off-task subject is', () => {
  const task = ['mid', 'feature', 'double', 'grid']
  expect(localTopic(task, [['yap', 'fine'], ['talk', 'okay2'], ['chat', 'hmm']], [])).toBe(0)
  expect(localTopic(task, [['invoice', 'billing'], ['invoice', 'refund'], ['billing', 'tax']], [])).toBe(1)
  expect(localTopic(task, [['invoice', 'grid'], ['invoice', 'grid']], ['src/grid.gd'])).toBe(0.5)
})

test('driftOf: the judge floors the score, cost can start fresh, vocabulary alone cannot', () => {
  const base = { ctxPct: 10, local: 1, turns: 2, compactions: 0 }
  const none = driftOf(base)
  expect(none.score < 0.7).toBe(true)
  const drifting = driftOf({ ...base, judge: { verdict: 'drifting', why: 'x', turn: 2 } })
  expect(drifting.score >= 0.5 && drifting.score < 0.7).toBe(true)
  const fresh = driftOf({ ...base, judge: { verdict: 'fresh', why: 'x', turn: 2 } })
  expect(fresh.score >= 0.7).toBe(true)
  const on = driftOf({ ctxPct: 75, local: 1, turns: 2, compactions: 0, judge: { verdict: 'on', why: 'x', turn: 2 } })
  expect(on.score >= 0.7).toBe(true)
  const stale = driftOf({ ...base, turns: 6, judge: { verdict: 'fresh', why: 'x', turn: 2 } })
  expect(stale.score < 0.7).toBe(true)
  expect(driftOf({ ctxPct: 75, local: 0, turns: 2, compactions: 0 }).topic).toBe(0)
  expect(driftOf({ ctxPct: 75, local: 0, turns: 2, compactions: 0, judge: { verdict: 'on', why: 'x', turn: 2 } }).topic).toBe(0)
  expect(driftOf({ ctxPct: 50, local: 1, turns: 2, compactions: 0 }).score >= 0.5).toBe(true)
  expect(driftOf({ ctxPct: 10, local: 0, turns: 2, compactions: 0, judge: { verdict: 'drifting', why: 'x', turn: 2 } }).score >= 0.5).toBe(true)
})

test('bars: filled, track and threshold cells', () => {
  expect(bar(0.5, 4, 'x').map(s => s.c ?? 'dim').join(',')).toBe('x,subtle')
  expect(bar(0.2, 10, 'x', 0.7).map(s => `${s.c ?? 'dim'}:${s.t.length}`).join(',')).toBe('x:2,subtle:5,warning:1,subtle:2')
})

test('pace: only when the limit would hit before the reset', () => {
  expect(paceToLimit(50, 0, undefined, 3.6e6)).toBe(3.6e6)
  expect(paceToLimit(10, 0, 2 * 3.6e6, 3.6e6)).toBe(undefined)
})

test('applyStep: effort is stored on the agent, and a step without effort keeps it', () => {
  const u = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  let s = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as { tokens: DeckData['tokens']; agents?: DeckData['agents'] }
  s = applyStep(s, { agentId: 'a1', model: 'claude-haiku-5-5', effort: 'high' }, u, 0, { task: 'audit hooks', type: 'Explore' })
  expect(s.agents![0]!.effort).toBe('high')
  s = applyStep(s, { agentId: 'a1', model: 'claude-haiku-5-5' }, u, 10)
  expect(s.agents![0]!.effort).toBe('high')
})

test('sub-agent steps add up on their own card; at most 6 agents are kept', () => {
  let list = agentStep([], 'a1', { model: 'claude-haiku-5-5', tokens: 160, now: 1000, task: 'audit hooks', type: 'Explore' })
  list = agentStep(list, 'a1', { model: 'claude-haiku-5-5', tokens: 160, now: 2000 })
  list = agentStep(list, 'a2', { model: 'claude-sonnet-5-5', tokens: 40, now: 3000 })
  list = agentDone(list, 'a1', 9000)
  expect(list).toEqual([
    { id: 'a1', task: 'audit hooks', type: 'Explore', model: 'haiku-5-5', tokens: 320, steps: 2, startedAt: 1000, endedAt: 9000 },
    { id: 'a2', task: '', type: undefined, model: 'sonnet-5-5', tokens: 40, steps: 1, startedAt: 3000 },
  ])
  let many: ReturnType<typeof agentStep> = []
  for (let i = 0; i < 9; i++) many = agentStep(many, `x${i}`, { model: 'm', tokens: 1, now: i })
  expect(many.map(a => a.id)).toEqual(['x3', 'x4', 'x5', 'x6', 'x7', 'x8'])
})

test('a step is routed: sub-agent tokens go to the agent card, the main total counts only the main loop', () => {
  const u = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 9000, cache_creation_input_tokens: 10 }
  let s = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as { tokens: DeckData['tokens']; agents?: DeckData['agents']; model?: string; effort?: string }
  s = applyStep(s, { model: 'claude-opus-5-5', effort: 'high' }, u, 0)
  s = applyStep(s, { agentId: 'a1', model: 'claude-haiku-5-5' }, u, 10, { task: 'audit hooks', type: 'Explore' })
  s = applyStep(s, { agentId: 'a1', model: 'claude-haiku-5-5' }, u, 20)
  expect(s.tokens).toEqual({ input: 100, output: 50, cacheRead: 9000, cacheWrite: 10 })
  expect(s.model).toBe('opus-5-5')
  expect(s.effort).toBe('high')
  expect(s.agents).toEqual([{ id: 'a1', task: 'audit hooks', type: 'Explore', model: 'haiku-5-5', tokens: 320, steps: 2, startedAt: 10 }])
})

test('delegated sums every sub-agent step even after old cards are dropped', () => {
  const u = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  let s = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as { tokens: DeckData['tokens']; agents?: DeckData['agents']; delegated?: number }
  for (let i = 0; i < 8; i++) s = applyStep(s, { agentId: `g${i}`, model: 'claude-haiku-5-5' }, u, i)
  expect(s.delegated).toBe(120)
  expect(s.agents!.length).toBe(6)
})

test('verdict: tests decide, then whole-file reads, untested edits, no tools', () => {
  const c = (x: object) => ({ seq: 'r', at: 0, tok0: 0, whole: 0, edits: 0, ...x })
  expect(verdict(c({ tests: false })).result).toBe('err')
  expect(verdict(c({ tests: true, whole: 2 })).text).toBe('tests passed')
  expect(verdict(c({ whole: 2 })).text).toBe('2 whole-file reads')
  expect(verdict(c({ edits: 1 })).text).toBe('edited, not tested')
  expect(verdict(c({ seq: '' })).result).toBe('none')
  expect(verdict(c({})).text).toBe('done')
})

const settle = () => new Promise<void>(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => unknown }).setTimeout(r, 50))

test('deck on/off: on unless stored off', () => {
  expect(isDeckOn(undefined)).toBe(true)
  expect(isDeckOn(true)).toBe(true)
  expect(isDeckOn(false)).toBe(false)
})

function stubDeck(on: Parameters<Parameters<typeof test>[1]>[1], stored: Record<string, unknown>, env: Record<string, string> = {}) {
  const opened: string[] = []
  const closed: string[] = []
  const clock = mock.clock(on, { now: Date.UTC(2026, 10, 22, 10, 0) })
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 's1' }))
  on('session.usage', () => ({ value: { context: { window: 200000 }, rateLimits: [] } }) as never)
  on('env.get', (_, e) => ({ value: Object.entries(env).find(([k]) => JSON.stringify(e).includes(k))?.[1] }) as never)
  on('store.get', (_, e) => ({ value: stored[(e as { key: string }).key] }))
  on('store.set', (_, e) => { stored[(e as { key: string }).key] = (e as { value: unknown }).value; return { value: undefined } })
  on('tool.register', () => ({ value: {} }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as never)
  on('fs.list', () => ({ value: [] }))
  on('ui.open', (_, e) => { opened.push((e as { id: string }).id); return { value: { isPlaced: true } } })
  on('ui.close', (_, e) => { closed.push((e as { id: string }).id); return { value: undefined } as never })
  return { opened, closed, clock }
}
const said = (r: unknown) => String((r as { result?: string; deny?: string }).result ?? (r as { deny?: string }).deny)
const deckTool = ($: Parameters<Parameters<typeof test>[1]>[0], args: Record<string, unknown>) => $.tool.call({ tool: 'mcp__helm__deck', ...args } as never)


test('deck tool: off stays off across /clear and a new session; on and open turn it on; no pane is ever opened', async ($, on) => {
  const stored: Record<string, unknown> = {}
  const { opened, clock } = stubDeck(on, stored)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)

  expect(said(await deckTool($, { action: 'off' }))).toBe('Deck off.')
  expect(stored['deckOn:/proj']).toBe(false)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  await clock.advance(6000)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  expect(stored['deckOn:/proj']).toBe(false)

  expect(said(await deckTool($, { action: 'on' }))).toBe('Deck on.')
  expect(stored['deckOn:/proj']).toBe(true)
  expect(said(await deckTool($, { action: 'task', text: 'ship it' }))).toBe('Deck task set: ship it')
  expect(said(await deckTool($, { action: 'reset' }))).toBe('Deck reset.')
  expect(said(await deckTool($, { action: 'open' }))).toBe('Deck on.')
  expect(opened).toEqual([])
})

test('todo: TodoWrite replaces the list; TaskCreate adds, TaskUpdate changes or deletes by id', () => {
  const w = applyTodo([], 'TodoWrite', { todos: [{ content: 'read', status: 'completed', activeForm: 'x' }, { content: 'edit', status: 'in_progress', activeForm: 'x' }, { content: 'test', status: 'pending', activeForm: 'x' }] }, '')
  expect(w.map(t => `${t.state}:${t.text}`)).toEqual(['done:read', 'working:edit', 'todo:test'])
  let t = applyTodo([], 'TaskCreate', { subject: 'first', description: 'd' }, '{"result":"Task #4 created successfully"}')
  t = applyTodo(t, 'TaskCreate', { subject: 'second', description: 'd' }, '{"result":"ok"}')
  expect(t.map(x => x.id)).toEqual(['4', '2'])
  t = applyTodo(t, 'TaskUpdate', { taskId: '4', status: 'in_progress' }, '')
  t = applyTodo(t, 'TaskUpdate', { taskId: '2', status: 'deleted' }, '')
  expect(t).toEqual([{ id: '4', text: 'first', state: 'working' }])
  expect(applyTodo(t, 'Read', {}, '')).toBe(t)
})

test('series: context per turn, capped', () => {
  let c: number[] = []
  for (let i = 0; i < 130; i++) c = addCtx(c, i % 100)
  expect(c.length).toBe(120)
  expect(c.at(-1)).toBe(29)
  expect(addCtx([5], NaN)).toEqual([5])
})

test('series: 5h per minute, resets with its window', () => {
  const R = 1.8e12 // epoch ms (resetMs reads numbers under 1e12 as seconds)
  let f = addFive(undefined, undefined, 10, R, 0)
  f = addFive(f.fiveSeries, f.fiveAt, 11, R + 2000, 30_000) // jitter, same minute: replaced
  expect(f.fiveSeries).toEqual([{ at: 0, pct: 11 }])
  f = addFive(f.fiveSeries, f.fiveAt, 12, R, 90_000) // a new minute: appended
  expect(f.fiveSeries.map(x => x.pct)).toEqual([11, 12])
  f = addFive(f.fiveSeries, f.fiveAt, 1, R + 5 * 3.6e6, 200_000) // a new window: reset
  expect(f.fiveSeries).toEqual([{ at: 200_000, pct: 1 }])
  let h = addFive(undefined, undefined, 1, R, 0)
  for (const t of [30_000, 50_000, 70_000]) h = addFive(h.fiveSeries, h.fiveAt, 2, R, t)
  expect(h.fiveSeries.length).toBe(2)
  let g = { fiveSeries: [] as FiveSample[], fiveAt: R as number | undefined }
  for (let i = 0; i < 130; i++) g = addFive(g.fiveSeries, g.fiveAt, i % 100, R, i * 60_000)
  expect(g.fiveSeries.length).toBe(120)
  expect(addFive([{ at: 0, pct: 3 }], R, undefined, R, 120_000).fiveSeries).toEqual([{ at: 0, pct: 3 }])
  // no reset time: the series is kept (same window), not restarted on every call
  let k = addFive(undefined, undefined, 1, undefined, 0)
  for (const t of [60_000, 120_000]) k = addFive(k.fiveSeries, k.fiveAt, 2, undefined, t)
  expect(k.fiveSeries.length).toBe(3)
})

test('keepLimits: a kind missing from an update is kept until its reset passes', () => {
  const five = { kind: 'five_hour', percentUsed: 40, resetsAt: 10_000 }
  expect(keepLimits([five], [], 5_000_000)).toEqual([five])
  expect(keepLimits([five], [], 11_000_000)).toEqual([])
  const week = { kind: 'seven_day', percentUsed: 8 }
  expect(keepLimits([five, week], [{ kind: 'five_hour', percentUsed: 50 }], 0)).toEqual([{ kind: 'five_hour', percentUsed: 50 }, week])
})

const sg = (x: Partial<DeckData> = {}) => data({ task: undefined, changes: undefined, feed: [], running: false, ...x })
const NOW = 3.6e6
const T = (at: number, tone: 'good' | 'bad') => ({ at, kind: 'test' as const, text: 'test', note: tone === 'bad' ? 'failed' : 'passed', tone })
const E = (at: number) => ({ at, kind: 'edit' as const, text: 'a.ts' })
const R = (at: number) => ({ at, kind: 'run' as const, text: 'x', note: 'exit≠0', tone: 'bad' as const })

const suggestSkill = (d: DeckData, n: number) => { const r = suggestSkills(d, n)[0]; return r && { name: r.name, why: r.why } }

test('suggestSkill: rules a-f, priority, used skills skipped', () => {
  const DB = 'mattpocock-skills:diagnosing-bugs'
  const ch = { files: 2, added: 1, removed: 0 }
  const sk = (name: string, at: number) => ({ name, at, via: 'tool' as const })
  expect(suggestSkill(sg({ feed: [T(1, 'bad')] }), NOW)).toEqual({ name: DB, why: 'tests failing' })
  expect(suggestSkill(sg({ feed: [R(NOW - 5), R(NOW - 4)] }), NOW)).toEqual({ name: DB, why: 'commands failing' })
  expect(suggestSkill(sg({ feed: [R(NOW - 5)] }), NOW)).toBeUndefined()
  expect(suggestSkill(sg({ feed: [E(5), T(3, 'good')] }), NOW)).toBeUndefined()
  expect(suggestSkill(sg({ feed: [E(5)] }), NOW)).toBeUndefined()
  // c: pass + uncommitted, unreviewed; d: reviewed after the edit
  const pc = sg({ feed: [E(1), T(3, 'good')], changes: ch })
  expect(suggestSkill(pc, NOW)).toEqual({ name: 'mattpocock-skills:code-review', why: 'checks pass, unreviewed' })
  expect(suggestSkill({ ...pc, skills: [sk('mattpocock-skills:code-review', 0)] }, NOW)?.name).toBe('mattpocock-skills:code-review')
  expect(suggestSkill({ ...pc, skills: [sk('mattpocock-skills:code-review', NOW - 1000)] }, NOW)).toEqual({ name: 'helm:commit', why: 'checks pass, uncommitted' })
  // f
  expect(suggestSkill(sg({ task: 'x' }), NOW)).toBeUndefined()
  // priority: failing test beats a new task and an edit
  expect(suggestSkill(sg({ task: 'x', feed: [T(1, 'bad')] }), NOW)?.name).toBe(DB)
  expect(suggestSkill(sg({ feed: [T(1, 'bad'), E(5)] }), NOW)?.why).toBe('tests failing')
  // recently used or running: skipped, falls through to b
  const dbg = { name: DB, at: NOW - 1000, via: 'tool' as const }
  expect(suggestSkill(sg({ feed: [T(1, 'bad'), E(5)], skills: [dbg] }), NOW)).toBeUndefined()
  expect(suggestSkill(sg({ taskAt: 0, feed: [T(1, 'bad')], skills: [{ ...dbg, at: -1 }] }), NOW)?.why).toBe('tests failing')
  expect(suggestSkill(sg({ feed: [T(1, 'bad')], skills: [{ ...dbg, at: 100 }], running: true, skillsSince: 50 }), NOW)).toBeUndefined()
})

test('suggest: retro after commit with checks passing, and when context ≥ 80%', () => {
  const retro = (d: DeckData) => suggestSkills(d, NOW).filter(x => x.name === 'retro')
  const c = { at: 2, kind: 'run' as const, text: 'git commit', note: 'commit' }
  expect(retro(sg({ feed: [T(1, 'good'), c] }))).toEqual([{ name: 'retro', why: 'commit landed, checks pass', auto: true }])
  expect(retro(sg({ feed: [T(1, 'bad'), c] }))).toEqual([])
  expect(retro(sg({ feed: [T(1, 'good')] }))).toEqual([])
  expect(retro(sg({ ctx: { tokens: 90, window: 100 } }))).toEqual([{ name: 'retro', why: 'context near full', auto: true }])
  expect(retro(sg({ feed: [T(1, 'good'), c], skills: [{ name: 'retro', at: 5, via: 'tool' }] }))).toEqual([])
})

test('skills: command names and the history list', () => {
  expect(skillCommand('/helm:brief x')).toBe('helm:brief')
  expect(skillCommand('/clear')).toBeUndefined()
  expect(skillCommand('/brainstorm', ['brainstorm'])).toBe('brainstorm')
  const l = [1, 2, 3, 4].map(i => ({ name: `s${i}`, at: i, via: 'tool' as const }))
  expect(addSkill(l, { name: 's2', at: 9, via: 'command' }).map(s => s.name)).toEqual(['s1', 's3', 's4', 's2'])
  expect(addSkill(l, { name: 's5', at: 9, via: 'tool' }).map(s => s.name)).toEqual(['s2', 's3', 's4', 's5'])
})

test('suggestSkill: a failing test from before taskAt does not trigger debugging', () => {
  expect(suggestSkill(sg({ feed: [T(1, 'bad')], taskAt: 100 }), NOW)).toBeUndefined()
})

const txtOf = (l: { t: string }[]) => l.map(s => s.t).join('')

test('suggestSkills: new rules, priority, cap of 3, auto flags', () => {
  const names = (x: Partial<DeckData>) => suggestSkills(sg(x), NOW).map(r => r.name)
  expect(suggestSkills(sg({ feed: [E(5)] }), NOW)).toEqual([])
  expect(names({ task: 'x' })).toEqual([])
  const C = { at: 7, kind: 'run' as const, text: 'git commit -m "x"', note: 'commit' }
  expect(suggestSkills(sg({ feed: [C] }), NOW)).toEqual([{ name: 'mattpocock-skills:pr', why: 'committed, no PR body', auto: false }])
  expect(names({ feed: [{ ...C, note: 'exit≠0', tone: 'bad' as const }] })).toEqual([])
  expect(suggestSkills(sg({ ctx: { window: 100, percent: 80 } }), NOW)).toEqual([{ name: 'retro', why: 'context near full', auto: true }])
  expect(names({ ctx: { window: 100, tokens: 79 } })).toEqual([])
  expect(names({ ctx: { window: 100, tokens: 90 } })).toEqual(['retro'])
  const all = sg({ feed: [T(1, 'bad'), E(5), C], ctx: { window: 100, percent: 90 } })
  expect(suggestSkills(all, NOW).map(r => r.name)).toEqual(['mattpocock-skills:diagnosing-bugs', 'mattpocock-skills:pr', 'retro'])
})

test('suggestSkills: only retro is auto; every skill is a manual suggestion', () => {
  expect(suggestSkills(sg({ feed: [T(1, 'bad')] }), NOW).find(r => r.name === 'mattpocock-skills:diagnosing-bugs')?.auto).toBe(false)
  const sk = (name: string, at: number) => ({ name, at, via: 'tool' as const })
  const pass = { at: NOW - 3000, kind: 'test', text: 'make check', tone: 'good' } as DeckData['feed'][number]
  const commit = suggestSkills(sg({ feed: [pass], changes: { files: 1, added: 1, removed: 0 }, skills: [sk('mattpocock-skills:code-review', 1000)] }), NOW).find(r => r.name === 'helm:commit')
  expect(commit?.auto).toBe(false)
})

test('suggestSkills: diagnose fires again only on a failing test newer than its last run', () => {
  const D = 'mattpocock-skills:diagnosing-bugs'
  const sk = (at: number) => ({ name: D, at, via: 'tool' as const })
  const names = (x: Partial<DeckData>) => suggestSkills(sg(x), NOW).map(r => r.name)
  expect(names({ feed: [T(10, 'bad')], skills: [sk(5)] })).toContain(D)
  expect(names({ feed: [T(3, 'bad')], skills: [sk(5)] })).not.toContain(D)
})

test('COMMIT_RE matches new commits, not amends', () => {
  expect(COMMIT_RE.test('cd x && git add -A && git commit -m "a"')).toBe(true)
  expect(COMMIT_RE.test('git commit -F -')).toBe(true)
  expect(COMMIT_RE.test('git commit --amend --no-edit')).toBe(false)
  expect(COMMIT_RE.test('git status')).toBe(false)
})

test('context rule ranks after diagnose, before retro', () => {
  const r = suggestSkills(sg({ feed: [T(1, 'bad'), E(5)], ctx: { window: 100, percent: 85 } }), NOW).map(x => x.name)
  expect(r.slice(0, 3)).toEqual(['mattpocock-skills:diagnosing-bugs', 'retro'])
})

test('anchorTask: text re-anchors drift, a title alone only names, a title is at most 5 words', () => {
  const s0 = { task: 'old', taskAt: 1, taskTerms: ['old'], recent: [['x']], turns: 7, title: 'Old name' }
  const named = anchorTask(s0, undefined, ' Fix the deck layout now please ', 5)
  expect(named.title).toBe('Fix the deck layout now')
  expect([named.task, named.taskAt, named.taskTerms, named.recent, named.turns]).toEqual(['old', 1, ['old'], [['x']], 7])
  const re = anchorTask(s0, 'redesign the deck pane', 'Redesign deck', 9)
  expect([re.taskAt, re.turns, re.recent, re.title]).toEqual([9, 0, [], 'Redesign deck'])
  expect(re.taskTerms).toEqual([...terms('redesign the deck pane')])
  expect(anchorTask(s0, 'please fix the login bug in auth module', undefined, 9).title).toBe('fix login bug auth module')
  expect(anchorTask(s0, '', '', 9)).toBe(s0)
  expect(anchorTask({ ...s0, judge: { verdict: 'fresh' as const, why: 'x', turn: 1 } }, 'new text', undefined, 9).judge).toBe(undefined)
  expect(titleOf('x'.repeat(60))).toBe('x'.repeat(40))
})

test('migrateNotes: moved, both exist, kept, ignored', () => {
  const base = { moved: false, kept: [] as string[], ignored: false, strays: [] as string[] }
  expect(migrateNotes({ ...base, moved: true })).toContain('helm data moved to .claude/helm')
  expect(migrateNotes({ ...base, reason: 'both exist' })).toContain('docs/helm and .claude/helm/knowledge both exist')
  expect(migrateNotes({ ...base, moved: true, kept: ['GLOSSARY.md'] }).join(' ')).toContain('kept GLOSSARY.md')
  expect(migrateNotes({ ...base, kept: ['GLOSSARY.md'] })).toEqual([])
  expect(migrateNotes({ ...base, moved: true, reason: 'tables' })).toContain('helm move stopped at tables')
  expect(migrateNotes({ ...base, ignored: true })).toContain('knowledge is git-ignored here: un-ignore .claude/helm/knowledge')
  expect(migrateNotes(base)).toEqual([])
})

/** The focus judge's wiring in deckPrompt, with the nested `claude` call stubbed at process.run (no real call). */
function stubJudge(on: Parameters<Parameters<typeof test>[1]>[1], stdout: string) {
  const calls: string[] = []
  mock.clock(on, { now: Date.UTC(2026, 10, 22, 10, 0) })
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('session.usage', () => ({ value: { context: { window: 200000 }, rateLimits: [] } }) as never)
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => e)
  on('turn.complete', (_, e) => e as never)
  on('process.run', (_, e) => {
    const argv = JSON.stringify(e)
    if (!argv.includes('verdict')) return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
    calls.push(argv)
    return { value: { exitCode: stdout ? 0 : 1, stdout, stderr: '' } } as never
  })
  return calls
}
const flush = () => new Promise(r => setTimeout(r, 150))
const turns = async ($: Parameters<Parameters<typeof test>[1]>[0], n: number) => { for (let i = 0; i < n; i++) await $.turn.complete({ text: 'ok', answer: 'ok' } as never) }

test('judge wiring: not asked before it is due, asked once it is due with a task set', async ($, on) => {
  const calls = stubJudge(on, '{"verdict":"fresh","why":"billing now"}')
  await $.tool.call({ tool: 'mcp__helm__deck', action: 'reset' } as never)
  await $.prompt.submit({ text: 'Fix the grid snapping bug' })
  await turns($, 1)
  await $.prompt.submit({ text: 'check the invoice billing refund tax flow' })
  await flush()
  expect(calls.length).toBe(0)
  await turns($, 1)
  await $.prompt.submit({ text: 'check the invoice billing refund tax flow' })
  await flush()
  expect(calls.length).toBe(1)
})

test('judge wiring: a failed call (no reply) is asked once and does not break the next turn (the recorded note is covered only through applyJudge)', async ($, on) => {
  const calls = stubJudge(on, '')
  await $.tool.call({ tool: 'mcp__helm__deck', action: 'reset' } as never)
  await $.prompt.submit({ text: 'Fix the grid snapping bug' })
  await turns($, 2)
  await $.prompt.submit({ text: 'check the invoice billing refund tax flow' })
  await flush()
  expect(calls.length).toBe(1)
  await turns($, 1) // the failed call left nothing in flight and did not throw: the deck still takes turns
})

const base = (x: Partial<DeckState> = {}): DeckState => ({ turns: 4, compactions: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, feed: [], recent: [], taskTerms: [], task: 'fix grid', taskAt: 7, ...x })
const scoreOf = (s: DeckState) => driftOf({ ctxPct: 10, local: 0, turns: s.turns, compactions: s.compactions, judge: s.judge }).score

test('applyJudge: the verdict lands in the state driftOf reads; no reply and a re-anchored task keep the local score', () => {
  const local = scoreOf(base())
  const fresh = applyJudge(base(), { verdict: 'fresh', why: 'billing now' }, 7, 4, 100)
  expect(fresh.judge).toEqual({ verdict: 'fresh', why: 'billing now', turn: 4 })
  expect(scoreOf(fresh) >= 0.7 && local < 0.7).toBe(true)
  const failed = applyJudge(base(), undefined, 7, 4, 100)
  expect(failed.judge).toBe(undefined)
  expect(scoreOf(failed)).toBe(local)
  expect(failed.feed.at(-1)?.text).toBe('judge: no reply')
  expect(applyJudge(base({ taskAt: 8 }), { verdict: 'fresh', why: 'x' }, 7, 4, 100).judge).toBe(undefined)
})

/** The band's text without the pet (last). */
const row = (d: DeckData, w = 120) => readout(d, w).slice(0, -1).map(x => x.t).join('').replace(/ +$/, '')
const petOf = (d: DeckData, w = 120, frame = 0) => readout(d, w, frame).at(-1)!
const full = () => data({ running: false, limits: [{ kind: 'five_hour', percentUsed: 31 }, { kind: 'seven_day', percentUsed: 12 }] })
const NIL = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const G = '     '
const USE = '◐ ctx 59%  ◷ 5h 31%'

test('readout: icon and figure each for model and effort, lines, context, 5h, week and tokens in and out, categories apart; no cost', () => {
  expect(row(full())).toBe(`✦ opus-5-5 · medium${G}✎ +40 −7${G}${USE}  ▦ wk 12%${G}↓ 2.0k in  ↑ 2.0k out`)
  expect(row(full())).not.toContain('$')
})

test('readout: tokens in count input plus cache writes, tokens out the output; cache reads are left out', () => {
  expect(row(data({ tokens: { input: 5000, output: 1000, cacheRead: 90000, cacheWrite: 2000 } }))).toContain('↓ 7.0k in  ↑ 1.0k out')
})

test('readout: 5h and wk show the time to their reset when the clock is given; a past or missing reset shows none', () => {
  const lim = (five?: number, week?: number) => data({ running: false, limits: [{ kind: 'five_hour', percentUsed: 31, resetsAt: five }, { kind: 'seven_day', percentUsed: 12, resetsAt: week }] })
  const at = (d: DeckData, now?: number) => readout(d, 200, 0, 0, now).slice(0, -1).map(x => x.t).join('')
  const t = at(lim(2 * 3600 + 600, 3 * 86400 + 4 * 3600), 0)
  expect(t).toContain('5h 31% ↻2h 10m')
  expect(t).toContain('wk 12% ↻3d 4h')
  expect(at(lim(2 * 3600, 3 * 86400))).not.toContain('↻')
  expect(at(lim(100, undefined), 200 * 1000)).not.toContain('↻')
})

test('readout: herdr shows only when detected, and goes right after the tokens when narrow', () => {
  expect(row(full())).not.toContain('herdr')
  const d = { ...full(), herdr: true }
  expect(row(d, 130)).toBe(`✦ opus-5-5 · medium${G}✎ +40 −7${G}${USE}  ▦ wk 12%${G}↓ 2.0k in  ↑ 2.0k out${G}⬢ herdr`)
  expect(overflows(d, 130)).toBe(false)
  expect(overflows(d, 90)).toBe(true)
})

test('readout: figures that are missing are left out, and no changes means no lines', () => {
  const d = data({ model: undefined, effort: undefined, changes: undefined, ctx: undefined, limits: [], tokens: NIL, running: false })
  expect(row(d)).toBe('')
  expect(row(data({ running: false, changes: { files: 2, added: 0, removed: 0 }, limits: [] }))).toBe(`✦ opus-5-5 · medium${G}◐ ctx 59%${G}↓ 2.0k in  ↑ 2.0k out`)
  expect(row(data({ limits: [{ kind: 'five_hour', percentUsed: 42 }] }))).toContain('5h 42%')
  expect(row(data({ limits: [{ kind: 'five_hour', percentUsed: 42 }] }))).not.toContain('wk')
})

test('readout: when narrow the figures scroll as a loop, after a hold; the pet is the last cell and stays', () => {
  const text = `✦ opus-5-5 · medium${G}✎ +40 −7${G}${USE}  ▦ wk 12%${G}↓ 2.0k in  ↑ 2.0k out`
  const at = (scroll: number, w = 45) => row(full(), w).length && readout(full(), w, 0, scroll)
  const str = (l: ReturnType<typeof readout>) => l.slice(0, -1).map(x => x.t).join('')
  const loop = text + ' '.repeat(5)
  expect(petOf(full()).t.trim()).toBe('ʕ-ᴥ-ʔz')
  expect(overflows(full(), 120)).toBe(false)
  expect(overflows(full(), 45)).toBe(true)
  // scroll 0..hold shows the start, then moves one cell per step
  expect(str(at(0)!)).toBe((text.slice(0, 35)) + ' ')
  expect(str(at(4)!)).toBe(str(at(0)!))
  expect(str(at(5)!)).toBe(text.slice(1, 36) + ' ')
  // wraps around: the window past the end continues from the start
  const n = text.length + 5
  expect(str(at(4 + n - 10)!)).toBe((loop + loop).slice(n - 10, n - 10 + 35) + ' ')
  expect(str(at(4 + n)!)).toBe(str(at(0)!))
  // every figure shows in some window; the width never exceeds w; the pet does not move with the scroll
  const seen = new Set<string>()
  for (let i = 0; i < n + 4; i++) {
    const l = readout(full(), 45, 0, i)
    expect(len(l)).toBeLessThanOrEqual(45)
    expect(l.at(-1)).toEqual(petOf(full(), 45))
    for (const f of ['opus-5-5', '+40', 'ctx 59%', '5h 31%', 'wk 12%', '2.0k out']) if (str(l).includes(f)) seen.add(f)
  }
  expect(seen.size).toBe(6)
  expect(len(readout(full(), 12, 0, 7))).toBeLessThanOrEqual(12)
  expect(petOf(full(), 12).t.trim()).toBe('ʕ-ᴥ-ʔz')
})

test('readout: a % is green below 70, warning from 70, error from 90, and the pet follows', () => {
  const seg = (p: number, running = false) => ({ d: data({ running, model: undefined, effort: undefined, changes: undefined, tokens: NIL, ctx: { window: 200000, percent: p }, limits: [] }) })
  const pctOf = (p: number) => readout(seg(p).d, 40).find(x => x.t.endsWith('%'))!
  expect(pctOf(69).c).toBe('success')
  expect(pctOf(70).c).toBe('warning')
  expect(pctOf(89).c).toBe('warning')
  expect(pctOf(90).c).toBe('error')
  expect(petOf(seg(10, true).d, 40).t.trim()).toBe('ʕ•ᴥ•ʔ⠋')
  expect(petOf(seg(10).d, 40).t.trim()).toBe('ʕ-ᴥ-ʔz')
  expect(petOf(seg(75).d, 40).t.trim()).toBe('ʕ°ᴥ°ʔ')
  expect(petOf(seg(95, true).d, 40).t.trim()).toBe('ʕ×ᴥ×ʔ')
})

test('pet: it animates with the frame, running and idle, keeps one width, and sleeps in z, zZ, zZz', () => {
  const faces = (running: boolean) => [0, 1, 2, 3, 4].map(f => petFace(running, 10, f).t)
  expect(new Set(faces(true)).size).toBeGreaterThan(3)
  expect(faces(false).map(t => t.trim())).toEqual(['ʕ-ᴥ-ʔz', 'ʕ-ᴥ-ʔzZ', 'ʕ-ᴥ-ʔzZz', 'ʕ-ᴥ-ʔzZ', 'ʕ-ᴥ-ʔz'])
  for (const t of [...faces(true), ...faces(false), petFace(false, 75, 1).t, petFace(false, 95, 0).t]) expect([...t].length).toBe(8)
})

test('readout: running sub agents get an icon; other sessions show only as 👥 after the herdr label, no count', () => {
  const d = (x: Partial<DeckData>) => row(data({ running: false, model: undefined, effort: undefined, changes: undefined, ctx: undefined, limits: [], tokens: NIL, ...x }))
  const ag = (id: string, endedAt?: number) => ({ id, task: 't', tokens: 1, steps: 1, startedAt: 0, endedAt })
  const peers = [{ title: 'a', state: 'idle' }]
  expect(d({ agents: [ag('a'), ag('b', 5)] })).toBe('⌬ 1 agent')
  expect(d({ peers })).toBe('')
  expect(d({ herdr: true })).toBe('⬢ herdr')
  expect(d({ herdr: true, peers })).toBe('⬢ herdr 👥')
  expect(d({ agents: [ag('a')], herdr: true, peers })).toBe('⌬ 1 agent  ⬢ herdr 👥')
})

test('readout: blank space, not a rule, keeps the pet at the right edge, and nothing when there is no room', () => {
  const l = readout(full(), 120)
  expect(l.map(x => x.t).join('')).not.toContain('─')
  expect(len(l)).toBe(120)
  expect(l.at(-2)!.t).toMatch(/^ +$/)
  expect(len(readout(full(), 30))).toBeLessThanOrEqual(30)
  expect(row(full(), 110)).toBe(row(full(), 120))
})

const STATUS = { plugin: 'helm', component: 'StatusLine', props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 100 } } as const
const ABOVE = { plugin: 'helm', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100, scroll: { offset: 0, bodyRows: 5 }, view: {} } } as const

async function bandSetup($: Parameters<Parameters<typeof test>[1]>[0], on: Parameters<Parameters<typeof test>[1]>[1]) {
  stubDeck(on, {})
  on('session.measure', () => ({ changed: [] }))
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await $.session.measure({ context: { window: 200000, tokens: 150000, percent: 75 }, rateLimits: [{ kind: 'five_hour', percentUsed: 31 }, { kind: 'seven_day', percentUsed: 12 }] } as never)
}

test('band: one row under the prompt with the figures; the engine\'s own row when there is no room', async ($, on) => {
  await bandSetup($, on)
  const ui = await $.ui.mount({ ...STATUS, surface: 'terminal' })
  const row = await ui.find({ type: 'Text', text: /ctx/ })
  expect(row?.text).toContain('ctx 75%')
  expect(row?.text).toContain('5h 31%')
  expect(row?.text).toContain('wk 12%')
  expect(row?.text).not.toContain('$')
  expect((await ui.find({ type: 'Box', text: /ctx/ }))?.props.marginTop).toBeUndefined()
  await ui.unmount()

  const tight = await $.ui.mount({ ...STATUS, props: { ...STATUS.props, maxRows: 1 }, surface: 'terminal' })
  expect((await tight.find({ type: 'Text', text: /ctx/ }))?.text).toContain('ctx 75%')
  expect((await tight.find({ type: 'Box', text: /ctx/ }))?.props.marginTop).toBeUndefined()
  await tight.unmount()

  const none = await $.ui.mount({ ...STATUS, props: { ...STATUS.props, maxRows: 0 }, surface: 'terminal' })
  expect((await none.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  expect(await none.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await none.unmount()
})

test('band: a statusLine command\'s output stays and the band sits under it', async ($, on) => {
  await bandSetup($, on)
  const ui = await $.ui.mount({ ...STATUS, props: { ...STATUS.props, text: 'cmd out' }, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /ctx/ }))?.text).toContain('ctx 75%')
  await ui.unmount()
})

test('band: above the prompt only off the terminal, where StatusLine is never raised', async ($, on) => {
  await bandSetup($, on)
  const desktop = await $.ui.mount({ ...ABOVE, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /ctx/ }))?.text).toContain('ctx 75%')
  await desktop.unmount()
  const term = await $.ui.mount({ ...ABOVE, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  expect((await term.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await term.unmount()
})

test('applyTitle: the summary replaces the heuristic title; a re-anchored task, an explicit title or no reply keep what is there', () => {
  const b = base({ title: 'Fix grid' })
  expect(applyTitle(b, 'Repair grid layout', 7, 'Fix grid').title).toBe('Repair grid layout')
  expect(applyTitle(b, undefined, 7, 'Fix grid')).toBe(b)
  expect(applyTitle(base({ title: 'Fix grid', taskAt: 8 }), 'Repair grid layout', 7, 'Fix grid').title).toBe('Fix grid')
  expect(applyTitle(base({ title: 'Mine' }), 'Repair grid layout', 7, 'Fix grid').title).toBe('Mine')
})

test('title wiring: haiku is asked for a summary only when no explicit title is given, and never overwrites one', async ($, on) => {
  const asked: string[] = []
  mock.clock(on, { now: Date.UTC(2026, 10, 22, 10, 0) })
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('session.usage', () => ({ value: { context: { window: 200000 }, rateLimits: [] } }) as never)
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('process.run', (_, e) => {
    const argv = JSON.stringify(e)
    if (argv.includes('Summarize this coding request')) { asked.push(argv); return { value: { exitCode: 0, stdout: 'Summarized grid fix', stderr: '' } } as never }
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  await $.tool.call({ tool: 'mcp__helm__deck', action: 'task', text: 'Fix the grid snapping bug', title: 'My title' } as never)
  await flush()
  expect(asked.length).toBe(0)
  await $.tool.call({ tool: 'mcp__helm__deck', action: 'task', text: 'Fix the grid snapping bug' } as never)
  await flush()
  expect(asked.length).toBe(1)
})

test('advisorWeaker: compares model families (haiku < sonnet < opus < fable); unknown never warns', () => {
  expect(advisorWeaker('opus-5-5', 'sonnet')).toBe(true)
  expect(advisorWeaker('sonnet-5-5', 'opus')).toBe(false)
  expect(advisorWeaker('opus-5-5', 'claude-haiku-5-5')).toBe(true)
  expect(advisorWeaker('opus-5-5', 'claude-opus-5-5')).toBe(false)
  expect(advisorWeaker('opus-5-5', 'gpt-x')).toBe(false)
  expect(advisorWeaker(undefined, 'sonnet')).toBe(false)
})

test('readout: the advisor shows after the model, with a warning only when weaker', () => {
  expect(row(data({ running: false, advisorModel: 'opus' }), 200)).toContain('✦ opus-5-5 · medium  ⌕ opus')
  expect(row(data({ running: false, advisorModel: 'opus' }), 200)).not.toContain('⚠')
  expect(row(data({ running: false, advisorModel: 'sonnet' }), 200)).toContain('⌕ sonnet ⚠')
  expect(row(data({ running: false }), 200)).not.toContain('⌕')
})
