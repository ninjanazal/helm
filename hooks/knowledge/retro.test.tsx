import { expect, test } from 'claude-code/testing'
import { appendDecisions } from './memory'
import { filesFromFeed, formatReceipt, formatSession, retainSessions, sessionsWithoutRetro, transcriptDigest } from './retro'
import type { Retro } from './retro'

const r: Retro = {
  session: 's1', date: '2026-11-29',
  decisions: [{ text: 'use json', why: 'simple', files: ['a.ts'] }],
  deadEnds: ['tried sqlite'], open: ['cache size?'], proposals: { vision: 'be small' },
}

test('retro: files from feed counted', () => {
  const feed = [
    { at: 1, kind: 'read' as const, text: 'a.ts' }, { at: 2, kind: 'read' as const, text: 'a.ts' },
    { at: 3, kind: 'edit' as const, text: 'b.ts' }, { at: 4, kind: 'run' as const, text: 'ls' },
  ]
  expect(filesFromFeed(feed)).toEqual({ read: [['a.ts', 2]], edited: [['b.ts', 1]] })
})

test('retro: session file has all sections, proposals marked awaiting approval', () => {
  const s = formatSession(r, filesFromFeed([{ at: 1, kind: 'edit', text: 'b.ts' }]))
  for (const h of ['Decisions', 'Files', 'Dead ends', 'Open questions', 'Proposals']) expect(s).toContain(`## ${h}`)
  expect(s).toContain('awaiting approval')
  expect(s).toContain('tried sqlite')
})

test('retro: second retro same session overwrites, no duplicate decisions', () => {
  expect(formatSession(r, { read: [], edited: [] })).toBe(formatSession(r, { read: [], edited: [] }))
  const ds = r.decisions.map(d => ({ date: r.date, text: d.text, why: d.why, files: d.files ?? [], session: r.session }))
  const once = appendDecisions('', ds)
  expect(appendDecisions(once, ds)).toBe(once)
})

test('retro: retention keeps 30, folds older', () => {
  const names = Array.from({ length: 35 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}-s.md`).reverse()
  const out = retainSessions(names)
  expect(out.keep.length).toBe(30)
  expect(out.fold.length).toBe(5)
  expect(out.fold[0]).toBe('2026-01-01-s.md')
  expect(retainSessions(['a.md']).fold).toEqual([])
})

test('retro: digest keeps prompts and paths, skips bad lines, fits maxBytes', () => {
  const j = [
    JSON.stringify({ type: 'user', message: { content: 'fix the bug' } }),
    'not json{',
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/x/a.ts' } }, { type: 'tool_use', name: 'Grep', input: { path: '/x/b' } }] } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'all done' }] } }),
  ].join('\n')
  const d = transcriptDigest(j)
  for (const s of ['fix the bug', '/x/a.ts', '/x/b', 'all done']) expect(d).toContain(s)
  const big = Array.from({ length: 500 }, (_, i) => JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'prompt number ' + i }] } })).join('\n')
  expect(new TextEncoder().encode(transcriptDigest(big, 300)).length).toBeLessThanOrEqual(300)
})

test('retro: missing sessions capped at 3', () => {
  expect(sessionsWithoutRetro(['a', 'b', 'c', 'd', 'e'], ['b.md'])).toEqual(['a', 'c', 'd'])
  expect(sessionsWithoutRetro(['a', 'b'], ['a.md', 'b.md'])).toEqual([])
})

test('retro: receipt exact, bars clamp, counts align', () => {
  const mk = (d: number, e: number, o: number): Retro => ({ session: 's', date: '2026-12-01', decisions: Array(d).fill({ text: 'x', why: 'y' }), deadEnds: Array(e).fill('x'), open: Array(o).fill('x'), proposals: {} })
  expect(formatReceipt(mk(5, 1, 2), 14)).toBe('── session 2026-12-01 ──\n◆ decisions   5 ▰▰▰▰▰▱\n✕ dead ends   1 ▰▱▱▱▱▱\n? open        2 ▰▰▱▱▱▱\n✎ files      14 ▰▰▰▰▰▰')
  expect(formatReceipt(mk(12, 0, 0), 0)).toContain('◆ decisions  12 ▰▰▰▰▰▰')
  expect(formatReceipt(mk(12, 0, 0), 0)).toContain('✕ dead ends   0 ▱▱▱▱▱▱')
})
