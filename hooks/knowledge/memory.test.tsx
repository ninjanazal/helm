import { expect, test } from 'claude-code/testing'
import { appendDecisions, formatDecision, memorySummary, parseDecisions } from './memory'

const d = (n: number) => ({ date: '2026-11-29', text: `decide ${n}`, why: `because ${n}`, files: ['a.ts', 'b.ts'], session: `s${n}` })

test('memory: decision round trip', () => {
  const x = d(1)
  expect(formatDecision(x)).toBe('- 2026-11-29 decide 1 — why: because 1 — files: a.ts, b.ts — session: s1')
  expect(parseDecisions(formatDecision(x))).toEqual([x])
})

test('memory: bad lines skipped, kept on append', () => {
  const md = '# Decisions\nnot a decision\n' + formatDecision(d(1)) + '\n'
  expect(parseDecisions(md)).toEqual([d(1)])
  const out = appendDecisions(md, [d(2)])
  expect(out).toContain('not a decision')
  expect(parseDecisions(out)).toEqual([d(1), d(2)])
})

test('memory: append dedupes by session+text', () => {
  const md = appendDecisions('', [d(1)])
  expect(appendDecisions(md, [d(1)])).toBe(md)
  expect(parseDecisions(appendDecisions(md, [{ ...d(1), session: 'other' }])).length).toBe(2)
})

test('memory: summary has last 5 decisions, fits 2048, ends with query line', () => {
  const md = Array.from({ length: 8 }, (_, i) => formatDecision(d(i))).join('\n')
  const s = memorySummary({ vision: 'V', direction: 'D', decisions: md, areas: ['hooks', 'skills'] })
  expect(s).toContain('decide 7')
  expect(s).toContain('decide 3')
  expect(s).not.toContain('decide 2 ')
  expect(s.endsWith('Before you grep, glob or read to find code or a reason, ask the graph first: mcp__helm__knowledge find <term>, why <file or area>, or graph <area>; search files only for what it did not answer.')).toBe(true)
  const big = memorySummary({ vision: 'v'.repeat(3000), areas: ['x'.repeat(500)] })
  expect(new TextEncoder().encode(big).length).toBeLessThanOrEqual(2048)
  expect(big.endsWith('what it did not answer.')).toBe(true)
})

test('memory: long vision line is truncated, not dropped', () => {
  const s = memorySummary({ vision: 'V'.repeat(3000), areas: ['hooks'] })
  expect(s.startsWith('Vision: VVV')).toBe(true)
  expect(s).toContain('…')
  expect(s).toContain('Areas: hooks')
  expect(s.endsWith('what it did not answer.')).toBe(true)
  expect(new TextEncoder().encode(s).length).toBeLessThanOrEqual(2048)
})
