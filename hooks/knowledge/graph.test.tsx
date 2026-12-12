import { expect, test } from 'claude-code/testing'
import { buildGraph, capGraph, cochangePairs, resolveImport, neighbours, shortestPath, findNodes, formatSubgraph, type Graph } from './graph'

const A = { path: 'src/a.ts', hash: 'h1', text: "import { foo } from './b'\nexport function callerOne() { return foo() }" }
const B = { path: 'src/b.ts', hash: 'h2', text: 'export function foo() {}' }

test('graph: builds nodes, defines and imports', () => {
  const g = buildGraph([A, B])
  expect(g.nodes['src/b.ts']?.kind).toBe('file')
  expect(g.nodes['src']?.kind).toBe('folder')
  expect(g.edges).toContainEqual({ from: 'src/a.ts', to: 'src/b.ts', kind: 'imports', tag: 'declared' })
  expect(g.edges).toContainEqual({ from: 'src/b.ts', to: 'src/b.ts#foo', kind: 'defines', tag: 'declared' })
})

test('graph: incremental keeps unchanged files', () => {
  const g1 = buildGraph([A, B])
  const g2 = buildGraph([{ ...A, text: '' }, { ...B, hash: 'h3', text: 'export function bar() {}' }], g1)
  expect(g2.nodes['src/a.ts']).toBe(g1.nodes['src/a.ts'])
  expect(g2.nodes['src/b.ts#bar']).toBeDefined()
  expect(g2.nodes['src/b.ts#foo']).toBeUndefined()
  expect(g2.edges).toContainEqual({ from: 'src/a.ts', to: 'src/b.ts', kind: 'imports', tag: 'declared' })
})

test('graph: removed file drops its nodes and edges', () => {
  const g1 = buildGraph([A, B])
  const g2 = buildGraph([{ ...A, text: '' }], g1)
  expect(g2.nodes['src/b.ts']).toBeUndefined()
  expect(g2.nodes['src/b.ts#foo']).toBeUndefined()
  expect(g2.edges.some(e => e.from.includes('b.ts') || e.to.includes('b.ts'))).toBe(false)
})

test('graph: references are inferred', () => {
  const g = buildGraph([{ path: 'x.ts', hash: '1', text: 'uniqueName()' }, { path: 'y.ts', hash: '2', text: 'export function uniqueName() {}' }])
  expect(g.edges).toContainEqual({ from: 'x.ts', to: 'y.ts#uniqueName', kind: 'references', tag: 'inferred' })
})

test('cochange: counts pairs, skips big commits, applies minCount', () => {
  const small = '\0\na.ts\nb.ts\n'
  const big = '\0\n' + Array.from({ length: 21 }, (_, i) => `f${i}.ts`).join('\n') + '\n'
  expect(cochangePairs(small.repeat(3) + big.repeat(5))).toEqual([['a.ts', 'b.ts', 3]])
  expect(cochangePairs(small.repeat(2))).toEqual([])
})

test('graph: no git → no cochange, no throw', () => {
  const g = buildGraph([A, B], undefined, undefined)
  expect(g.edges.some(e => e.kind === 'cochange')).toBe(false)
  const c = buildGraph([A, B], undefined, [['src/a.ts', 'src/b.ts', 4]])
  expect(c.edges).toContainEqual({ from: 'src/a.ts', to: 'src/b.ts', kind: 'cochange', tag: 'inferred', weight: 4 })
})

test('graph: skips vendored dirs and files over 512 KB', () => {
  const g = buildGraph([
    { path: 'node_modules/x/i.ts', hash: '1', text: 'export function zzzz() {}' },
    { path: 'big.ts', hash: '2', text: 'x'.repeat(513 * 1024) },
    { path: 'ok.ts', hash: '3', text: '' },
  ])
  expect(Object.keys(g.nodes).sort()).toEqual(['ok.ts'])
})

test('graph: unknown language keeps file node', () => {
  const g = buildGraph([{ path: 'a.xyz', hash: '1', text: 'whatever' }])
  expect(g.nodes['a.xyz']?.kind).toBe('file')
})

test('resolveImport: relative with extensions and index', () => {
  const p = new Set(['src/b.ts', 'src/d/index.ts'])
  expect(resolveImport('src/a.ts', './b', p)).toBe('src/b.ts')
  expect(resolveImport('src/a.ts', './d', p)).toBe('src/d/index.ts')
  expect(resolveImport('src/a.ts', 'react', p)).toBeUndefined()
})

const qn = (id: string, extra: object = {}) => ({ id, kind: 'file' as const, path: id, ...extra })
const qe = (from: string, to: string) => ({ from, to, kind: 'imports' as const, tag: 'declared' as const })
const chain: Graph = { version: 1, builtAt: 0, nodes: Object.fromEntries(['a', 'b', 'c', 'd'].map(i => [i, qn(i)])), edges: [qe('a', 'b'), qe('b', 'c'), qe('c', 'd')] }

test('query: neighbours depth 1 and 2', () => {
  expect(neighbours(chain, 'b').nodes.map(n => n.id).sort()).toEqual(['a', 'b', 'c'])
  expect(neighbours(chain, 'a', 2).nodes.map(n => n.id).sort()).toEqual(['a', 'b', 'c'])
  expect(neighbours(chain, 'a', 1, ['defines']).nodes.map(n => n.id)).toEqual(['a'])
})

test('query: neighbours capped at 60', () => {
  const ids = Array.from({ length: 100 }, (_, i) => `n${i}`)
  const g: Graph = { version: 1, builtAt: 0, nodes: { hub: qn('hub'), ...Object.fromEntries(ids.map(i => [i, qn(i)])) }, edges: ids.map(i => qe('hub', i)) }
  expect(neighbours(g, 'hub').nodes.length).toBe(60)
})

test('query: path found / none', () => {
  expect(shortestPath(chain, 'a', 'd')).toEqual(['a', 'b', 'c', 'd'])
  expect(shortestPath(chain, 'd', 'a')).toEqual(['d', 'c', 'b', 'a'])
  expect(shortestPath({ ...chain, nodes: { ...chain.nodes, z: qn('z') } }, 'a', 'z')).toBeUndefined()
})

test('query: find matches name and note', () => {
  const g: Graph = { ...chain, nodes: { x: qn('x', { name: 'Alpha' }), y: qn('y', { note: 'about ALPHA' }), z: qn('z') } }
  expect(findNodes(g, 'alpha').map(n => n.id).sort()).toEqual(['x', 'y'])
  expect(findNodes(g, 'alpha', 1).length).toBe(1)
})

test('query: find tokenizes and ranks by matched tokens', () => {
  const g: Graph = { ...chain, nodes: { 'deck.ts': qn('deck.ts'), 'deck-drift.ts': qn('deck-drift.ts'), 'other.ts': qn('other.ts') } }
  expect(findNodes(g, 'deck drift').map(n => n.id)).toEqual(['deck-drift.ts', 'deck.ts'])
  const h: Graph = { ...chain, nodes: { 'deck.ts#a': qn('deck.ts#a', { kind: 'symbol' }), 'deck.ts': qn('deck.ts') } }
  expect(findNodes(h, 'deck').map(n => n.id)).toEqual(['deck.ts', 'deck.ts#a'])
  expect(findNodes(g, 'nomatch zzz')).toEqual([])
  expect(findNodes(g, '   ')).toEqual([])
})

test('query: format line shape', () => {
  expect(formatSubgraph({ nodes: [], edges: [qe('a.ts', 'b.ts')] })).toBe('a.ts —imports→ b.ts [declared]')
})

test('graph: references use token lookup, skip same file and short names', () => {
  const g = buildGraph([
    { path: 'x.ts', hash: '1', text: 'a.uniqueName(); foo()' },
    { path: 'y.ts', hash: '2', text: 'export function uniqueName() {}\nexport function foo() {}' },
  ])
  const refs = g.edges.filter(e => e.kind === 'references').map(e => `${e.from}>${e.to}`).sort()
  expect(refs).toEqual(['x.ts>y.ts#uniqueName'])
})

test('cap: oversized graph ends under the cap, files stay', () => {
  const nodes: Graph['nodes'] = {}
  const edges: Graph['edges'] = []
  for (let i = 0; i < 200; i++) {
    nodes[`f${i}`] = { id: `f${i}`, kind: 'file', path: `f${i}`, imports: ['./aaaaaaaaaaaa', './bbbbbbbbbbbb'] }
    nodes[`f${i}#s`] = { id: `f${i}#s`, kind: 'symbol', path: `f${i}`, name: 's' }
    edges.push({ from: `f${i}`, to: `f${i}#s`, kind: 'defines', tag: 'declared' })
    if (i) edges.push({ from: `f${i}`, to: `f${i - 1}`, kind: 'cochange', tag: 'inferred', weight: 3 })
  }
  const g: Graph = { version: 1, builtAt: 0, nodes, edges }
  const full = JSON.stringify(g).length
  for (const cap of [full - 1, Math.floor(full / 2), Math.floor(full / 4)]) {
    const c = capGraph(g, cap)
    expect(JSON.stringify(c).length <= cap).toBe(true)
    expect(Object.values(c.nodes).some(n => n.kind === 'symbol')).toBe(false)
    expect(Object.keys(c.nodes).length).toBe(200)
  }
  expect(capGraph(g, 1e9)).toBe(g)
})
