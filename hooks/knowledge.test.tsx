import { expect, test } from 'claude-code/testing'
import { KNOWLEDGE_DIR, knowledgeSessionEnd, refreshKnowledgeGraph, KNOW_READ, KNOW_WRITE, coverage, formatIndex, knowledgeSet, knowledgeSection, knowledgeStats, parseIndex, removeEntry, stale, upsert } from './knowledge'
import { GRAPH_FILE } from './knowledge/graph'

const e = (topic: string, ...paths: string[]) => ({ topic, paths, note: 'n' })

test('knowledge: parse/format round-trips', () => {
  const x = [e('auth', 'src/auth.ts', 'src/login.ts'), e('db', 'lib/db.ts')]
  expect(parseIndex(formatIndex(x))).toEqual(x)
  expect(parseIndex('')).toEqual([])
})

test('knowledge: upsert dedupes case-insensitively and clamps; removeEntry ignores case', () => {
  const a = upsert([e('Auth', 'a')], { topic: 'auth', paths: ['1', '2', '3', '4'], note: 'x'.repeat(200) })
  expect(a).toHaveLength(1)
  expect(a[0]!.paths).toHaveLength(3)
  expect(a[0]!.note).toHaveLength(80)
  expect(removeEntry(a, 'AUTH')).toEqual([])
})

test('knowledge: malformed lines skipped, never throw', () => {
  const md = '# hi\n- no colon here\n- bad:\n- ok: a/b — fine\n\u0000garbage\n- : x — y\n'
  expect(parseIndex(md)).toEqual([{ topic: 'ok', paths: ['a/b'], note: 'fine' }])
})

test('knowledge: stale lists entries with a missing path', () => {
  const x = [e('a', 'ok', 'gone'), e('b', 'ok')]
  expect(stale(x, p => p === 'ok').map(y => y.topic)).toEqual(['a'])
})

test('knowledge: coverage: 2 of 4 dirs → 50; none → 0', () => {
  const t = ['src/a.ts', 'lib/b.ts', 'app/c.ts', 'pkg/d.ts', 'docs/x.md', 'test/t.ts', '.github/w.yml', 'README.md']
  expect(coverage([e('x', 'src/a.ts'), e('y', 'lib')], t)).toBe(50)
  expect(coverage([], ['docs/a', 'tests/b', 'README.md'])).toBe(0)
  expect(coverage([e('x', 'src')], [])).toBe(0)
})

const fake = (files: Record<string, string>, store: Record<string, unknown> = {}) => ({
  store: { get: async (k: string) => store[k], set: async (k: string, v: unknown) => { store[k] = v } },
  session: { cwd: async () => '/p' },
  fs: {
    read: async (p: string) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
    write: async (p: string, c: string) => { files[p] = c },
    list: async (d: string) => {
      const pre = d.replace(/\/+$/, '') + '/'
      const names = Object.keys(files).filter(k => k.startsWith(pre) && !k.slice(pre.length).includes('/')).map(k => k.slice(pre.length))
      if (!names.length) throw new Error('ENOENT')
      return names
    },
    remove: async (p: string) => { delete files[p] },
  },
  process: { run: async (c: string[]) => (c[1] === 'rev-parse' ? { exitCode: 1, stdout: '', stderr: '' } : { exitCode: 0, stdout: 'src/a.ts\nlib/b.ts\n', stderr: '' }) },
}) as never

test('knowledge: section is the latest vision line and the pointer, under 600 bytes, with a pending line when set', async () => {
  const files: Record<string, string> = {
    '/p/.claude/helm/knowledge/vision.md': '- old goal\n- small\n',
    '/p/.claude/helm/knowledge/direction.md': 'some direction\n',
    '/p/.claude/helm/knowledge/decisions.md': Array.from({ length: 40 }, (_, i) => `- 2026-01-01 decided ${i} ${'x'.repeat(100)} — why: ${'y'.repeat(100)} — files: a.ts — session: s1`).join('\n') + '\n',
  }
  const store: Record<string, unknown> = {}
  const $ = fake(files, store)
  const sec = await knowledgeSection($)
  expect(sec).toContain('Vision: small')
  expect(sec).not.toContain('old goal')
  expect(sec).not.toContain('Direction')
  expect(sec).not.toContain('Areas')
  expect(sec).toContain('Knowledge first')
  expect(sec).not.toContain('Retro pending')
  expect(new TextEncoder().encode(sec).length).toBeLessThanOrEqual(600)
  store['knowledge.retroPending'] = 's9'
  const p = await knowledgeSection($)
  expect(p).toContain('Retro pending for session s9: run /helm:retro.')
  expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(600)
  expect(files['/p/.claude/helm/knowledge/index.md']).toBeUndefined()
})

test('knowledge: session end marks retro pending unless one ran', async () => {
  const store: Record<string, unknown> = { 'knowledge.sessionId': 's1' }
  const $ = fake({}, store)
  await knowledgeSessionEnd($)
  expect(store['knowledge.retroPending']).toBe('s1')
  store['knowledge.retroPending'] = ''
  store['knowledge.retroRan'] = 's1'
  await knowledgeSessionEnd($)
  expect(store['knowledge.retroPending']).toBe('')
})

test('knowledge: agent rejects a bad name and writes nothing under .claude/agents', async () => {
  const files: Record<string, string> = {}
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'agent', name: 'Bad_Name', body: '---\nname: Bad_Name\n---\n' })).toMatch(/^Error:/)
  expect(Object.keys(files).filter(k => k.includes('/.claude/agents/'))).toEqual([])
})

const decisionsMd = (file = 'hooks/a.ts') => [1, 2, 3].map(i => `- 2026-12-0${i} decide ${i} — why: w${i} — files: ${file} — session: s1`).join('\n') + '\n'
const agentMd = (name = 'my-agent') => `---\nname: ${name}\ndescription: d\nmodel: sonnet\neffort: medium\n---\nOwns: hooks/a.ts\n`

test('knowledge: agents lists a file with 3 decisions and no owner', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '' }
  expect(await knowledgeSet(fake(files), { action: 'agents' })).toContain('hooks/a.ts — 3 decisions')
})

test('knowledge: agents output is unchanged when no TokenEconomizer state exists', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '' }
  const $ = fake(files) as unknown as { process: { run: (c: string[]) => Promise<unknown> } }
  const base = $.process.run, calls: string[][] = []
  $.process.run = async c => (calls.push(c), c[0] === 'printenv' ? { exitCode: 0, stdout: '/empty-home\n', stderr: '' } : c[0] === 'git' && c[3] === 'remote' ? { exitCode: 0, stdout: 'git@github.com:o/r.git\n', stderr: '' } : base(c))
  const out = await knowledgeSet($ as never, { action: 'agents' })
  expect(out).toBe(await knowledgeSet(fake({ ...files }), { action: 'agents' }))
  expect(out).not.toContain('fact:')
  expect(calls.filter(c => c[0] === 'ls' || c.includes('remote'))).toEqual([])
})

for (const viaLs of [false, true]) {
  test(`knowledge: agents adds TokenEconomizer facts under the file (${viaLs ? 'ls fallback' : 'fs.list'})`, async () => {
    const files: Record<string, string> = {
      '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '',
      '/h/.tokeneconomizer/repos/k1/repo.json': '{"remote":"github.com/o/r"}',
      '/h/.tokeneconomizer/repos/k1/claude/injection.json': '{"facts":{"f":{"claim":"Run make test after editing hooks/a.ts"}}}',
    }
    const $ = fake(files) as unknown as { fs: { list: (d: string) => Promise<string[]> }; process: { run: (c: string[]) => Promise<unknown> } }
    const list = $.fs.list, base = $.process.run
    $.fs.list = async d => (d === '/h/.tokeneconomizer/repos' ? (viaLs ? [] : ['k1']) : list(d))
    $.process.run = async c => (c[0] === 'printenv' ? { exitCode: 0, stdout: '/h\n', stderr: '' }
      : c[0] === 'git' && c[3] === 'remote' ? { exitCode: 0, stdout: 'git@github.com:o/r.git\n', stderr: '' }
      : c[0] === 'ls' ? { exitCode: 0, stdout: 'k1\n', stderr: '' } : base(c))
    const out = await knowledgeSet($ as never, { action: 'agents' })
    expect(out.indexOf('  · fact: ')).toBeGreaterThan(out.indexOf('hooks/a.ts — 3 decisions'))
    expect(out).toContain('  · fact: Run make test after editing hooks/a.ts')
  })
}

test('knowledge: agents hides a file that an agent owns', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '', '/p/.claude/agents/x.md': 'Owns: hooks/a.ts\n' }
  expect(await knowledgeSet(fake(files), { action: 'agents' })).not.toContain('hooks/a.ts — ')
})

test('knowledge: agents and agent work without a .claude/agents dir', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '' }
  const $ = fake(files)
  expect(typeof await knowledgeSet($, { action: 'agents' })).toBe('string')
  expect(await knowledgeSet($, { action: 'agent', name: 'my-agent', body: agentMd() })).toBe('Saved .claude/agents/my-agent.md')
  expect(files['/p/.claude/agents/my-agent.md']).toBe(agentMd())
})

test('knowledge: agent does not overwrite an existing agent file', async () => {
  const files: Record<string, string> = { '/p/.claude/agents/bench.md': 'original\n' }
  expect(await knowledgeSet(fake(files), { action: 'agent', name: 'bench', body: agentMd('bench') })).toMatch(/^Error:/)
  expect(files['/p/.claude/agents/bench.md']).toBe('original\n')
})

test('knowledge: agent-decline at 3 decisions hides the file from agents', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': decisionsMd(), '/p/hooks/a.ts': '' }
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'agent-decline', paths: ['hooks/a.ts'] })).toBe('Declined 1 file(s).')
  expect(files['/p/.claude/helm/knowledge/agents-declined.md']).toContain('- hooks/a.ts — declined ')
  expect(files['/p/.claude/helm/knowledge/agents-declined.md']).toContain(' — decisions 3')
  expect(await knowledgeSet($, { action: 'agents' })).not.toContain('hooks/a.ts — ')
})

test('knowledge: status says "no knowledge yet" without a store', async () => {
  const $ = fake({})
  expect(await knowledgeSet($, { action: 'status' })).toBe('no knowledge yet')
})

test('knowledge: add writes folder notes into graph.json; case-different topic updates in place; stale and status', async () => {
  const files: Record<string, string> = { '/p/src/a.ts': '', '/p/lib/b.ts': '' }
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'add', topic: 'Auth', paths: ['src/a.ts'], note: 'one' })).toBe('noted: Auth')
  await knowledgeSet($, { action: 'add', topic: 'auth', paths: 'src/a.ts, lib/b.ts, x, y', note: 'two' })
  await knowledgeSet($, { action: 'add', topic: 'old', paths: ['src/missing.ts'], note: 'z' })
  const g = JSON.parse(files['/p/.claude/helm/graph.json']!)
  expect(g.nodes['src/a.ts'].note).toBe('auth: two')
  expect(g.nodes['x'].note).toBe('auth: two')
  expect(g.nodes['src/missing.ts'].note).toBe('old: z')
  const sec = await knowledgeSection($)
  expect(sec.includes('Knowledge first')).toBe(true)
  expect(await knowledgeSet($, { action: 'stale' })).toContain('old')
  expect(await knowledgeSet($, { action: 'status' })).toContain('100% coverage')
  expect(await knowledgeSet($, { action: 'remove', topic: 'OLD' })).toBe('removed: OLD')
  expect(await knowledgeSet($, { action: 'remove', topic: 'old' })).toBe('No entry "old".')
})

test('knowledge: index.md stays the committed source; notes are overlaid, section never writes', async () => {
  const idx = '/p/.claude/helm/knowledge/index.md'
  const files: Record<string, string> = { [idx]: '# K\n- deck: hooks/deck.ts — the pane\n' }
  const $ = fake(files)
  const before = JSON.stringify(files)
  expect(await knowledgeSection($)).toContain('Knowledge first')
  expect(JSON.stringify(files)).toBe(before)
  expect(files[idx]).toContain('- deck:')
  expect(await knowledgeSet($, { action: 'find', text: 'pane' })).toContain('hooks/deck.ts')
  await knowledgeSet($, { action: 'add', topic: 'db', paths: ['lib'], note: 'data' })
  expect(files[idx]).toContain('- deck: hooks/deck.ts — the pane')
  expect(files[idx]).toContain('- db: lib — data')
  expect(JSON.parse(files['/p/.claude/helm/graph.json']!).nodes['hooks/deck.ts'].note).toBe('deck: the pane')
  expect(await knowledgeSet($, { action: 'remove', topic: 'db' })).toBe('removed: db')
  expect(files[idx]).not.toContain('- db:')
})

test('knowledge: leftover index.md.migrated is restored as index.md', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/index.md.migrated': '- deck: hooks — the pane\n' }
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'find', text: 'pane' })).toContain('hooks')
  await knowledgeSet($, { action: 'add', topic: 'x', paths: ['y'], note: '' })
  expect(files['/p/.claude/helm/knowledge/index.md']).toContain('- deck: hooks — the pane')
  expect(files['/p/.claude/helm/knowledge/index.md.migrated']).toBeUndefined()
})

test('knowledge: a read error other than missing aborts the write', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': '- 2026-01-01 keep — why: w — files: a.ts — session: s1\n' }
  const $ = fake(files) as never as { fs: { read: (p: string) => Promise<string> } }
  const read = $.fs.read
  $.fs.read = async (p: string) => { if (p.endsWith('decisions.md') || p.endsWith('vision.md')) throw new Error('EACCES: denied'); return read(p) }
  expect(await knowledgeSet($ as never, { action: 'retro', session: 's2', decisions: ['x'] })).toContain('Error:')
  expect(await knowledgeSet($ as never, { action: 'vision', text: 'v' })).toContain('Error:')
  expect(files['/p/.claude/helm/knowledge/decisions.md']).toContain('keep')
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBeUndefined()
})

test('knowledge: session nodes and decided-in edges rebuild from decisions.md without graph.json', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/knowledge/decisions.md': '- 2026-01-01 use b — why: simple — files: b.ts — session: s1\n' }
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'graph', node: 'b.ts' })).toContain('session:s1')
})

test('knowledge: concurrent adds both land', async () => {
  const files: Record<string, string> = {}
  const $ = fake(files)
  await Promise.all([knowledgeSet($, { action: 'add', topic: 'a', paths: ['x'], note: '' }), knowledgeSet($, { action: 'add', topic: 'b', paths: ['y'], note: '' })])
  expect(files['/p/.claude/helm/knowledge/index.md']).toContain('- a: x')
  expect(files['/p/.claude/helm/knowledge/index.md']).toContain('- b: y')
})

test('knowledge tool: retro rejects an empty retro, takes a date, and a catch-up session keeps the mark', async () => {
  const files: Record<string, string> = {}
  const store: Record<string, unknown> = { 'knowledge.sessionId': 's1', 'knowledge.retroPending': 's0' }
  const $ = fake(files, store)
  expect(await knowledgeSet($, { action: 'retro', decisions: [] })).toBe('Error: retro needs at least one decision, dead end or open question.')
  expect(await knowledgeSet($, { action: 'retro', session: 'old', date: '2026-01-05', open: ['q'] })).toContain('session old')
  expect(files['/p/.claude/helm/knowledge/sessions/2026-01-05-old.md']).toBeDefined()
  expect(store['knowledge.retroRan']).toBeUndefined()
  expect(store['knowledge.retroPending']).toBe('s0')
  await knowledgeSet($, { action: 'retro', session: 'x-old', date: '2026-01-06', open: ['q'] })
  expect(Object.keys(files).filter(k => k.includes('/sessions/'))).toHaveLength(2)
  await knowledgeSet($, { action: 'retro', open: ['q'] })
  expect(store['knowledge.retroRan']).toBe('s1')
})

test('knowledge tool: graph/path/find/why return text', async () => {
  const g = {
    version: 1, builtAt: 0,
    nodes: { 'a.ts': { id: 'a.ts', kind: 'file', path: 'a.ts' }, 'b.ts': { id: 'b.ts', kind: 'file', path: 'b.ts', note: 'bee' } },
    edges: [{ from: 'a.ts', to: 'b.ts', kind: 'imports', tag: 'declared' }],
  }
  const files: Record<string, string> = {
    '/p/.claude/helm/graph.json': JSON.stringify(g),
    '/p/.claude/helm/knowledge/decisions.md': '- 2026-01-01 use b — why: simple — files: b.ts — session: s1\n',
  }
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'graph', node: 'a.ts' })).toBe('a.ts —imports→ b.ts [declared]')
  expect(await knowledgeSet($, { action: 'graph', node: 'zz' })).toContain('No node')
  expect(await knowledgeSet($, { action: 'path', from: 'a.ts', to: 'b.ts' })).toBe('a.ts → b.ts')
  expect(await knowledgeSet($, { action: 'find', text: 'bee' })).toBe('b.ts (file, bee)')
  expect(await knowledgeSet($, { action: 'why', node: 'b.ts' })).toContain('use b — why: simple')
  expect(await knowledgeSet($, { action: 'why', node: 'a.ts' })).toBe('No decisions for a.ts.')
  expect(await knowledgeSet($, { action: 'refs', symbol: 'nope' })).toContain('No symbol')
})

test('knowledge tool: refs says LSP unavailable when the call fails', async () => {
  const g = { version: 1, builtAt: 0, nodes: { 'a.ts#fooBar': { id: 'a.ts#fooBar', kind: 'symbol', path: 'a.ts', name: 'fooBar', line: 1 } }, edges: [] }
  const $ = fake({ '/p/.claude/helm/graph.json': JSON.stringify(g), '/p/a.ts': 'function fooBar() {}' }) as never as { tool: unknown }
  $.tool = { call: async () => { throw new Error('no lsp') } }
  expect(await knowledgeSet($ as never, { action: 'refs', symbol: 'fooBar' })).toBe('LSP unavailable')
})

test('knowledge tool: retro writes session + decisions, then why returns it; twice gives no duplicates', async () => {
  const files: Record<string, string> = {}
  const store: Record<string, unknown> = { 'knowledge.sessionId': 's1' }
  const $ = fake(files, store)
  const args = { action: 'retro', decisions: [{ text: 'use graph', why: 'cheap', files: ['hooks/a.ts'] }], deadEnds: ['embeddings'], open: ['q?'], proposals: { vision: 'v2' } }
  expect(await knowledgeSet($, args)).toContain('1 decisions, session s1')
  expect(await knowledgeSet($, args)).toContain('session s1')
  const names = Object.keys(files).filter(k => k.includes('/sessions/'))
  expect(names).toHaveLength(1)
  expect(files[names[0]!]).toContain('- embeddings')
  const dec = files['/p/.claude/helm/knowledge/decisions.md']!
  expect(dec.split('\n').filter(l => l.startsWith('- ')).length).toBe(1)
  const g = JSON.parse(files['/p/.claude/helm/graph.json']!)
  expect(g.edges).toEqual([{ from: 'hooks/a.ts', to: 'session:s1', kind: 'decided-in', tag: 'declared' }])
  expect(g.nodes['session:s1'].path).toContain('/sessions/')
  expect(await knowledgeSet($, { action: 'why', node: 'hooks/a.ts' })).toContain('use graph — why: cheap')
  expect(store['knowledge.retroRan']).toBe('s1')
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBeUndefined()
})

test('knowledge tool: retro folds sessions beyond 30 into decisions.md and deletes them', async () => {
  const files: Record<string, string> = {}
  for (let i = 0; i < 31; i++) files[`/p/.claude/helm/knowledge/sessions/2026-01-${String(i + 1).padStart(2, '0')}-old${i}.md`] = `# S\n\n## Decisions\n- d${i} — why: w${i} — files: f.ts\n\n## Files\n`
  const $ = fake(files, { 'knowledge.sessionId': 'new' })
  expect(await knowledgeSet($, { action: 'retro', decisions: ['d'] })).toContain('folded 2 old sessions')
  expect(Object.keys(files).filter(k => k.includes('/sessions/'))).toHaveLength(30)
  expect(files['/p/.claude/helm/knowledge/decisions.md']).toContain('d0 — why: w0')
  expect(files['/p/.claude/helm/knowledge/decisions.md']).toContain('d1 — why: w1')
})

test('knowledge tool: approve writes vision only when called', async () => {
  const files: Record<string, string> = {}
  const $ = fake(files)
  await knowledgeSet($, { action: 'retro', decisions: ['d'], proposals: { vision: 'v2', direction: 'd2' } })
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBeUndefined()
  await knowledgeSet($, { action: 'approve', vision: 'v2' })
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBe('- v2\n')
  expect(files['/p/.claude/helm/knowledge/direction.md']).toBeUndefined()
  await knowledgeSet($, { action: 'approve', direction: 'd2' })
  expect(files['/p/.claude/helm/knowledge/direction.md']).toBe('d2\n')
  expect(await knowledgeSet($, { action: 'approve' })).toBe('Need vision or direction.')
})

test('knowledge: refresh keeps notes, session nodes and decided-in edges across a rebuild', async () => {
  const g = {
    version: 1, builtAt: 0,
    nodes: { src: { id: 'src', kind: 'folder', path: 'src', note: 'core' }, 'src/a.ts': { id: 'src/a.ts', kind: 'file', path: 'src/a.ts', hash: 'h0' }, 'session:s1': { id: 'session:s1', kind: 'file', path: 'x' } },
    edges: [{ from: 'src/a.ts', to: 'session:s1', kind: 'decided-in', tag: 'declared' }],
  }
  const files: Record<string, string> = { '/p/.claude/helm/graph.json': JSON.stringify(g), '/p/src/a.ts': 'export const x = 1' }
  const $ = fake(files) as never as { process: unknown }
  $.process = { run: async (c: string[]) => ({ exitCode: 0, stdout: c.includes('ls-files') ? '100644 h1 0\tsrc/a.ts\n' : '', stderr: '' }) }
  await refreshKnowledgeGraph($ as never)
  const out = JSON.parse(files['/p/.claude/helm/graph.json']!)
  expect(out.nodes.src.note).toBe('core')
  expect(out.nodes['session:s1']).toBeDefined()
  expect(out.edges.some((e: { kind: string }) => e.kind === 'decided-in')).toBe(true)
})

test('knowledge: term and vision append one-line replies', async () => {
  const files: Record<string, string> = {}
  const $ = fake(files)
  expect(await knowledgeSet($, { action: 'term', term: 'Atlas', text: 'the map' })).toBe('noted: Atlas')
  expect(files['/p/.claude/helm/GLOSSARY.md']).toBe('# p\n\n## Language\n\n**Atlas**:\nthe map\n')
  await knowledgeSet($, { action: 'vision', text: 'small' })
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBe('- small\n')
})

test('knowledge: term accepts text as the definition; replaces an existing term; vision dedupes', async () => {
  const files: Record<string, string> = {}
  const $ = fake(files)
  await knowledgeSet($, { action: 'term', term: 'Atlas', text: 'the map' })
  expect(files['/p/.claude/helm/GLOSSARY.md']).toBe('# p\n\n## Language\n\n**Atlas**:\nthe map\n')
  await knowledgeSet($, { action: 'term', term: 'atlas', text: 'new' })
  expect(files['/p/.claude/helm/GLOSSARY.md']).toBe('# p\n\n## Language\n\n**atlas**:\nnew\n')
  await knowledgeSet($, { action: 'vision', text: 'Small' })
  await knowledgeSet($, { action: 'vision', text: ' small ' })
  expect(files['/p/.claude/helm/knowledge/vision.md']).toBe('- Small\n')
})

test('knowledge: empty note round-trips', () => {
  expect(formatIndex([{ topic: 't', paths: ['p'], note: '' }])).toBe('- t: p\n')
  expect(parseIndex('- t: p\n- u: q, r — n\n')).toEqual([{ topic: 't', paths: ['p'], note: '' }, { topic: 'u', paths: ['q', 'r'], note: 'n' }])
})

test('knowledge: coverage accepts bare dir names', () => {
  expect(coverage([e('x', 'hooks/a.ts')], ['hooks', 'skills'])).toBe(50)
  expect(coverage([e('x', 'hooks/a.ts')], ['hooks/', 'skills/'])).toBe(50)
})

test('knowledge: topic colons and comma paths are sanitized and round-trip', () => {
  const [n] = upsert([], { topic: 'a: b', paths: ['x,y', 'ok'], note: 'n' })
  expect(n).toEqual({ topic: 'a - b', paths: ['ok'], note: 'n' })
  expect(parseIndex(formatIndex([n!]))).toEqual([n])
})

test('knowledge: coverage ignores top-level files when tracked is file output', () => {
  expect(coverage([e('x', 'hooks/a.ts')], ['Makefile', 'LICENSE', 'hooks/a.ts', 'skills/b.md'])).toBe(50)
})

test('knowledge: term appends to Language and replace keeps _Avoid_', async () => {
  const files: Record<string, string> = { '/p/.claude/helm/GLOSSARY.md': '# p\n\n## Language\n\n**Atlas**:\nthe map\n_Avoid_: index\n\n## Other\nx\n' }
  const $ = fake(files)
  await knowledgeSet($, { action: 'term', term: 'Deck', text: 'the pane' })
  expect(files['/p/.claude/helm/GLOSSARY.md']).toBe('# p\n\n## Language\n\n**Atlas**:\nthe map\n_Avoid_: index\n\n**Deck**:\nthe pane\n\n## Other\nx\n')
  await knowledgeSet($, { action: 'term', term: 'atlas', text: 'new' })
  expect(files['/p/.claude/helm/GLOSSARY.md']).toBe('# p\n\n## Language\n\n**atlas**:\nnew\n_Avoid_: index\n\n**Deck**:\nthe pane\n\n## Other\nx\n')
})

test('knowledge: section states the capture triggers', async () => {
  const sec = await knowledgeSection(fake({}))
  expect(sec).toContain('Capture with that tool: add a new area, term a defined term, approve a stated goal; retro at wrap-up.')
})

test('knowledge: last access is recorded and shown by status', async () => {
  const store: Record<string, unknown> = {}
  const $ = fake({}, store)
  await knowledgeSet($, { action: 'add', topic: 'a', paths: ['x'], note: '' })
  expect((store['knowledge.last'] as { op: string }).op).toBe('write')
  expect(await knowledgeSet($, { action: 'status' })).toContain('last write 0s ago')
  expect((store['knowledge.last'] as { op: string }).op).toBe('read')
  await knowledgeSet($, { action: 'stale' })
  expect((store['knowledge.last'] as { op: string }).op).toBe('read')
  await knowledgeSet($, { action: 'vision', text: 'v' })
  expect((store['knowledge.last'] as { op: string }).op).toBe('write')
  expect(KNOW_READ).toEqual(['status', 'stale', 'graph', 'path', 'find', 'why', 'refs', 'specs', 'agents'])
  expect(KNOW_WRITE).toEqual(['add', 'remove', 'vision', 'term', 'retro', 'approve', 'spec', 'unspec', 'agent', 'agent-decline'])
})

test('knowledge: stats count csv tables, ignoring dotfiles and other files; 0 when list throws', async () => {
  const files = { '/p/.claude/helm/knowledge/index.md': '# Knowledge index\n' }
  const $ = fake(files) as never as { fs: { list: unknown } }
  $.fs.list = async () => ['a.csv', { name: 'B.CSV' }, '.x.csv', 'a.txt']
  expect((await knowledgeStats($ as never))!.tables).toBe(2)
  $.fs.list = async () => { throw new Error('ENOENT') }
  expect((await knowledgeStats($ as never))!.tables).toBe(0)
})

test('knowledge: spec -> specs -> unspec round trip', async () => {
  const files: Record<string, string> = {}; const $ = fake(files)
  expect(await knowledgeSet($, { action: 'spec', text: 'Be fast' })).toBe('noted: Be fast')
  await knowledgeSet($, { action: 'spec', text: 'be FAST' })
  expect(await knowledgeSet($, { action: 'specs' })).toBe('○ 1. Be fast')
  expect(await knowledgeSet($, { action: 'unspec', n: 1 })).toBe('removed: Be fast')
  expect(await knowledgeSet($, { action: 'specs' })).toBe('no specs · add with the knowledge spec action')
})
test('knowledge: doc spec writes specs/<slug>.md, unspec deletes it; bad names safe', async () => {
  const files: Record<string, string> = {}; const $ = fake(files)
  await knowledgeSet($, { action: 'spec', name: '../Auth', text: 'login', body: 'rules' })
  expect(files['/p/.claude/helm/knowledge/specs/auth.md']).toBe('# ../Auth\n\nrules\n')
  expect(Object.keys(files).every(k => k.startsWith('/p/.claude/helm/knowledge/'))).toBe(true)
  expect(await knowledgeSet($, { action: 'specs', name: 'auth' })).toContain('rules')
  await knowledgeSet($, { action: 'unspec', name: 'auth' })
  expect('/p/.claude/helm/knowledge/specs/auth.md' in files).toBe(false)
  expect(await knowledgeSet($, { action: 'spec', name: '///', text: 'x', body: 'b' })).toMatch(/^Error|Bad name/)
  const before = Object.keys(files).join()
  expect(await knowledgeSet($, { action: 'spec', name: 'A', text: 'x' })).toContain('Need body')
  expect(Object.keys(files).join()).toBe(before)
  expect(await knowledgeSet($, { action: 'specs', name: '!!!' })).toBe('Bad name.')
})
test('knowledge: unspec miss returns a message; section never mentions specs', async () => {
  const $ = fake({}); await knowledgeSet($, { action: 'spec', text: 'Be fast' })
  expect(await knowledgeSet($, { action: 'unspec', n: 9 })).toBe('No spec matches: 9')
  expect(await knowledgeSet($, { action: 'unspec', name: 'nope' })).toBe('No spec matches: nope')
  expect(await knowledgeSet($, { action: 'unspec', text: 'nada' })).toBe('No spec matches: nada')
  expect((await knowledgeSection($)).toLowerCase()).not.toContain('spec')
})

test('knowledge: the graph file is local, not under .claude/helm/knowledge', () => {
  expect(GRAPH_FILE.startsWith('.claude/helm/')).toBe(true)
  expect(KNOWLEDGE_DIR).toBe('.claude/helm/knowledge')
})
