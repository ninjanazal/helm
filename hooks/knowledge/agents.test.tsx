import { expect, test } from 'claude-code/testing'
import type { Decision } from './memory'
import { DEFAULT_ICON, ICONS, agentCard, formatDeclined, formatHot, hotFiles, ownedFiles, parseDeclined, validateAgent } from './agents'

const d = (files: string[], text = 't', why = 'w'): Decision => ({ date: '2026-01-01', text, why, files, session: 's' })
const opts = (o: Partial<{ exists: (f: string) => boolean; owned: Set<string>; declined: Map<string, number> }> = {}) =>
  ({ exists: () => true, owned: new Set<string>(), declined: new Map<string, number>(), ...o })
const three = (f: string) => [d([f]), d([f]), d([f])]

const agent = `---
name: checker
description: Checks hooks
model: sonnet
effort: high
---

Owns: hooks/a.ts
`

test('agents: hot threshold is 2', () => {
  expect(hotFiles([d(['a.ts'])], opts())).toEqual([])
  const h = hotFiles([d(['a.ts']), d(['a.ts'])], opts())
  expect(h.map(x => x.file)).toEqual(['a.ts'])
  expect(h[0]!.n).toBe(2)
  expect(h[0]!.decisions).toHaveLength(2)
})

test('agents: a file listed twice in one decision counts once', () => {
  expect(hotFiles([d(['a.ts', 'a.ts']), d(['x'])], opts())).toEqual([])
  expect(hotFiles([d(['a.ts', 'a.ts']), d(['a.ts']), d(['a.ts'])], opts())[0]!.n).toBe(3)
})

test('agents: missing and owned files dropped', () => {
  expect(hotFiles(three('a.ts'), opts({ exists: () => false }))).toEqual([])
  expect(hotFiles(three('a.ts'), opts({ owned: new Set(['a.ts']) }))).toEqual([])
})

test('agents: declined file dropped at or below recorded count, back when it grows', () => {
  const declined = new Map([['a.ts', 3]])
  expect(hotFiles(three('a.ts'), opts({ declined }))).toEqual([])
  const grown = [...three('a.ts'), d(['a.ts'])]
  expect(hotFiles(grown, opts({ declined }))[0]!.n).toBe(4)
})

test('agents: sort n desc then file asc, cap at 8', () => {
  const ds: Decision[] = []
  const counts: [string, number][] = [['g.ts', 3], ['b.ts', 4], ['a.ts', 4], ['c.ts', 3], ['d.ts', 5], ['e.ts', 3], ['f.ts', 3]]
  for (const [f, n] of counts) for (let i = 0; i < n; i++) ds.push(d([f]))
  const h = hotFiles(ds, opts())
  expect(h.map(x => x.file)).toEqual(['d.ts', 'a.ts', 'b.ts', 'c.ts', 'e.ts', 'f.ts', 'g.ts'])
})

test('agents: hotFiles caps at 8', () => {
  const ds = Array.from({ length: 9 }, (_, i) => [d([`f${i}.ts`]), d([`f${i}.ts`])]).flat()
  expect(hotFiles(ds, opts())).toHaveLength(8)
})

test('agents: ownedFiles reads only Owns lines', () => {
  const md = `# Notes\nThe hooks/prose.ts file is mentioned here.\nOwns: hooks/a.ts, hooks/b.ts ,\n`
  expect(Array.from(ownedFiles([md, '']))).toEqual(['hooks/a.ts', 'hooks/b.ts'])
})

test('agents: validateAgent accepts a valid agent and rejects each bad field', () => {
  const bad = (r: string) => expect(r === '').toBe(false)
  expect(validateAgent('checker', agent, [])).toBe('')
  bad(validateAgent('Bad_Name', agent, []))
  bad(validateAgent('bench', agent.replace('checker', 'bench'), ['bench']))
  bad(validateAgent('checker', agent.replace('Owns: hooks/a.ts', 'prose only'), []))
  bad(validateAgent('checker', agent.replace('model: sonnet', 'model: gpt'), []))
  bad(validateAgent('checker', agent.replace('effort: high', 'effort: extreme'), []))
})

test('agents: icon validation and card', () => {
  const withIcon = (i: string) => agent.replace('effort: high', `effort: high\nicon: ${i}`)
  expect(DEFAULT_ICON).toBe('◇')
  expect(ICONS).toHaveLength(12)
  expect(validateAgent('checker', withIcon('◆'), [])).toBe('')
  expect(validateAgent('checker', withIcon('🤖'), [])).toBe('bad icon')
  expect(validateAgent('checker', withIcon('ab'), [])).toBe('bad icon')
  expect(validateAgent('checker', agent, [])).toBe('')
  expect(agentCard('checker', withIcon('  ◆  ')).icon).toBe('◆')
  expect(agentCard('checker', withIcon('🤖')).icon).toBeUndefined()
  expect(agentCard('checker', agent).icon).toBeUndefined()
})

test('agents: formatHot prints facts per file, unchanged without', () => {
  const hot = [{ file: 'a.ts', n: 2, decisions: [d(['a.ts'], 'use x', 'y')] }]
  const base = 'a.ts — 2 decisions\n  - 2026-01-01 use x — why: y\n'
  expect(formatHot(hot, [], new Map([['a.ts', ['c1', 'c2']]]))).toBe(base + '  · fact: c1\n  · fact: c2\nexisting agents: none')
  expect(formatHot(hot, [], new Map())).toBe(base + 'existing agents: none')
  expect(formatHot(hot, [])).toBe(base + 'existing agents: none')
})

test('agents: declined round-trip and re-decline replaces the line', () => {
  const md = formatDeclined('', [['a.ts', 3], ['b.ts', 4]], '2026-01-02')
  expect(parseDeclined(md)).toEqual(new Map([['a.ts', 3], ['b.ts', 4]]))
  const again = formatDeclined(md, [['a.ts', 5]], '2026-02-03')
  expect(again).toBe('- a.ts — declined 2026-02-03 — decisions 5\n- b.ts — declined 2026-01-02 — decisions 4\n')
  expect(parseDeclined(again)).toEqual(new Map([['a.ts', 5], ['b.ts', 4]]))
})

test('agents: formatHot stays within 4000 bytes', () => {
  const big = 'é'.repeat(300)
  const ds = Array.from({ length: 200 }, (_, i) => d([`f${i}.ts`], big, big))
  const hot = [{ file: 'x.ts', n: 200, decisions: ds }]
  const out = formatHot(hot, ['alpha', 'beta'])
  expect(new TextEncoder().encode(out).length <= 4000).toBe(true)
  expect(formatHot([{ file: 'a.ts', n: 3, decisions: [d(['a.ts'], 'use x', 'y')] }], [])).toBe(
    'a.ts — 3 decisions\n  - 2026-01-01 use x — why: y\nexisting agents: none',
  )
})

test('agents: agentCard reads model, effort and ordered unique Owns', () => {
  const gen = `---\nname: gen\ndescription: d\nmodel: sonnet\neffort: medium\n---\n\nOwns: hooks/a.ts, hooks/b.ts\n`
  expect(agentCard('gen', gen)).toEqual({ name: 'gen', model: 'sonnet', effort: 'medium', owns: ['hooks/a.ts', 'hooks/b.ts'] })
  const hand = `---\nname: plugin-dev\ndescription: Implements changes\nmodel: sonnet\neffort: high\n---\n\nBody text.\n`
  expect(agentCard('plugin-dev', hand)).toEqual({ name: 'plugin-dev', model: 'sonnet', effort: 'high', owns: [] })
  expect(agentCard('plain', '# no frontmatter\n')).toEqual({ name: 'plain', owns: [] })
  const two = `---\nname: t\n---\nOwns: hooks/b.ts, hooks/a.ts\r\nOwns: hooks/a.ts,hooks/c.ts,\n`
  expect(agentCard('t', two).owns).toEqual(['hooks/b.ts', 'hooks/a.ts', 'hooks/c.ts'])
})
