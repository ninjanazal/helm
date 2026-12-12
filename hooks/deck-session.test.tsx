import { expect, test } from 'claude-code/testing'
import { level, zone } from './deck-core'
import type { DeckData, Drift, Line } from './deck-core'
import { sessionRows } from './deck-session'

const dr = (score: number): Drift => ({ score, ctx: 0, topic: 0, turns: 0 })
const none = { limits: [], tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, compactions: 0 }
const full = (x: Partial<Pick<DeckData, 'drift' | 'ctx' | 'compactions' | 'limits' | 'cost' | 'tokens' | 'delegated'>> = {}) => ({
  drift: dr(0.59), ctx: { tokens: 118000, window: 200000, percent: 59 }, compactions: 1,
  limits: [{ kind: 'five_hour', percentUsed: 42, resetsAt: 1e9 / 1000 + 3 * 3600 }, { kind: 'seven_day', percentUsed: 80 }],
  cost: 4.8, tokens: { input: 1000, output: 2000, cacheRead: 9000, cacheWrite: 1000 }, delegated: 52000,
  ...x,
})
const NOW = 1e9
const text = (rows: Line[]) => rows.map(r => r.map(s => s.t).join(''))
const flat = (rows: Line[]) => text(rows).join(' ')
const seg = (rows: Line[], t: string) => rows.flat().find(s => s.t === t)!
const BRAILLE = /[⠀-⣿]/

test('every row fits the width at 24, 40 and 80, full and drift-only', () => {
  for (const w of [24, 40, 80]) {
    for (const d of [full(), { drift: dr(0.1), ...none }]) {
      for (const r of text(sessionRows(d, w, NOW))) expect(r.length <= w).toBe(true)
    }
  }
})

test('the rows hold the focus and context labels and at least one bar cell', () => {
  const rows = flat(sessionRows(full(), 80, NOW))
  expect(rows.includes('focus')).toBe(true)
  expect(rows.includes('context')).toBe(true)
  expect(rows.includes('▰') || rows.includes('▱')).toBe(true)
})

test('context colours follow level: 69 success, 70 warning, 90 error', () => {
  expect(level(69)).toBe('success')
  expect(level(70)).toBe('warning')
  expect(level(90)).toBe('error')
  for (const [p, c] of [[69, 'success'], [70, 'warning'], [90, 'error']] as const) {
    const rows = sessionRows(full({ ctx: { tokens: 0, window: 100, percent: p }, compactions: 0 }), 80, NOW)
    expect(seg(rows, `${p}%`).c).toBe(c)
  }
})

test('drift colours follow zone on the zone word: 0.49 success, 0.5 warning, 0.7 error', () => {
  expect(zone(0.49)).toBe('success')
  expect(zone(0.5)).toBe('warning')
  expect(zone(0.7)).toBe('error')
  expect(seg(sessionRows(full({ drift: dr(0.49) }), 80, NOW), 'on task').c).toBe('success')
  expect(seg(sessionRows(full({ drift: dr(0.5) }), 80, NOW), 'drifting').c).toBe('warning')
  expect(seg(sessionRows(full({ drift: dr(0.7) }), 80, NOW), 'start fresh').c).toBe('error')
})

test('compaction marks are capped at three', () => {
  const marks = (n: number) => (sessionRows(full({ compactions: n }), 80, NOW).flat().find(s => s.t.includes('⟲'))?.t ?? '')
  expect(marks(5).split('⟲').length - 1).toBe(3)
  expect(marks(1).split('⟲').length - 1).toBe(1)
})

test('absent data omits its row', () => {
  const bare = flat(sessionRows({ drift: dr(0.1), ...none }, 80, NOW))
  expect(bare.includes('context')).toBe(false)
  expect(bare.includes('$')).toBe(false)
  expect(bare.includes('agents')).toBe(false)
  expect(bare.includes('↓')).toBe(false)
  const noCtx = text(sessionRows({ ...full(), ctx: undefined }, 80, NOW))
  expect(noCtx.some(r => r.includes('context'))).toBe(false)
  const noTail = text(sessionRows(full({ cost: undefined, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, delegated: 0 }), 80, NOW))
  expect(noTail.some(r => r.includes('$') || r.includes('↓') || r.includes('⌁'))).toBe(false)
})

test('no row has braille characters', () => {
  for (const w of [24, 40, 80]) for (const r of text(sessionRows(full(), w, NOW))) expect(BRAILLE.test(r)).toBe(false)
})

test('with a title and drift 0.9 there is no title, Drifting or arrow row', () => {
  const titled = { ...full({ drift: dr(0.9) }), title: 'Refactor the parser' }
  const rows = text(sessionRows(titled, 80, NOW))
  for (const r of rows) {
    expect(r.includes('Drifting')).toBe(false)
    expect(r.includes('→')).toBe(false)
    expect(r.includes('Refactor the parser')).toBe(false)
  }
})

test('compact hint: from 60% context, a ready /compact line with the task, edited files and check', () => {
  const at = (percent: number, x: Partial<DeckData> = {}) => text(sessionRows({ ...full({ ctx: { tokens: 1, window: 100, percent } }), title: 'Fix the bug', check: 'make check',
    touched: [{ path: 'src/a.ts', edited: true }, { path: 'src/read.ts', edited: false }, { path: 'lib/b.ts', edited: true }], ...x } as never, 80, NOW))
  expect(at(59).some(r => r.includes('/compact'))).toBe(false)
  const row = at(60).find(r => r.includes('/compact'))!
  expect(row).toBe('/compact keep: Fix the bug; files a.ts, b.ts; check make check')
  expect(at(85, { check: undefined, touched: [] }).find(r => r.includes('/compact'))).toBe('/compact keep: Fix the bug')
  expect(at(85, { title: undefined, task: undefined, check: undefined, touched: [] }).some(r => r.includes('/compact'))).toBe(false)
})
