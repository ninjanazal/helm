import { expect, test } from 'claude-code/testing'
import { cutTitle, handleHelmTool, registerHelmTools, toolArgs } from './tools'

const memStore = () => {
  const m = new Map<string, unknown>()
  return { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v) } }
}
const fake = (store = memStore()) => ({
  session: { cwd: async () => '/p' },
  fs: { read: async () => { throw new Error('ENOENT') }, list: async () => { throw new Error('ENOENT') } },
  store,
}) as never

test('deck: bogus action is an error with the usage text', async () => {
  const r = await handleHelmTool(fake(), 'mcp__helm__deck', { action: 'bogus' })
  expect(r).toEqual({ deny: 'Error: action is one of open, on, off, task, reset.' })
})

test('tools: a non-helm tool name is not handled', async () => {
  expect(await handleHelmTool(fake(), 'mcp__other__mode', { action: 'status' })).toBe(undefined)
})

test('status: lean, calm and testing each return a text result', async () => {
  for (const mode of ['lean', 'calm', 'testing']) {
    const r = await handleHelmTool(fake(), 'mcp__helm__mode', { mode, action: 'status' }) as { result?: string }
    expect(typeof r.result).toBe('string')
    expect(r.result!.length).toBeGreaterThan(0)
  }
})

test('testing: thorough sets the level and status reports it', async () => {
  const store = memStore()
  const r = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'testing', action: 'thorough' }) as { result?: string }
  expect(r.result).toContain('Testing thorough.')
  expect(await store.get('testing')).toBe('thorough')
  const s = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'testing', action: 'status' }) as { result?: string }
  expect(s.result).toContain('Testing is thorough.')
})

test('lean: off stores off and status reports it', async () => {
  const store = memStore()
  const r = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'lean', action: 'off' }) as { result?: string }
  expect(r.result).toContain('Lean off.')
  expect(await store.get('lean')).toBe('off')
  const s = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'lean', action: 'status' }) as { result?: string }
  expect(s.result).toContain('Lean is off.')
})

test('calm: off stores off and status reports it', async () => {
  const store = memStore()
  const r = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'calm', action: 'off' }) as { result?: string }
  expect(r.result).toContain('Calm off.')
  expect(await store.get('calm')).toBe('off')
  const s = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'calm', action: 'status' }) as { result?: string }
  expect(s.result).toContain('Calm is off.')
})

test('testing: an invalid value leaves the stored level unchanged', async () => {
  const store = memStore()
  await store.set('testing', 'off')
  const r = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'testing', action: 'bogus' }) as { deny?: string }
  expect(r.deny).toBe('Error: testing action is one of off, light, thorough, status.')
  const b = await handleHelmTool(fake(store), 'mcp__helm__mode', { mode: 'nope', action: 'on' }) as { deny?: string }
  expect(b.deny).toContain('mode is one of lean, calm')
  expect(await store.get('testing')).toBe('off')
})

test('toolArgs: drops tool, tool_use_id and agentId, keeps the rest', () => {
  expect(toolArgs({ tool: 'mcp__helm__deck', tool_use_id: 'u1', agentId: 'a1', action: 'task', text: 'x' }))
    .toEqual({ action: 'task', text: 'x' })
})

test('tools: knowledge schema has spec actions and name, body, n', async () => {
  const tools: { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }[] = []
  await registerHelmTools({ tool: { register: async (t: never) => { tools.push(t) } } } as never)
  const k = tools.find(t => t.name === 'knowledge')!
  for (const p of ['name', 'body', 'n']) expect(p in k.inputSchema.properties).toBe(true)
  const t = k as unknown as { name: string; description: string; inputSchema: unknown }
  expect(JSON.stringify({ name: t.name, description: t.description, schema: t.inputSchema }).length).toBeLessThanOrEqual(1000)
  for (const a of ['spec', 'unspec', 'specs', 'agents', 'agent', 'agent-decline']) expect(k.inputSchema.properties.action!.enum).toContain(a)
})

test('deck task: no text and no title is an error', async () => {
  const r = await handleHelmTool(fake(), 'mcp__helm__deck', { action: 'task' })
  expect(JSON.stringify(r)).toContain('needs text or title')
})

test('cutTitle: trims, cuts to 40 chars, empty is undefined; set_task schema accepts title', async () => {
  expect(cutTitle('  ' + 'x'.repeat(60))).toBe('x'.repeat(40))
  expect(cutTitle('  ')).toBe(undefined)
  expect(cutTitle(5)).toBe(undefined)
  expect(cutTitle('one two three four five six')).toBe('one two three four five')
})

test('tools: one mode tool replaces the per-mode tools', async () => {
  const names: string[] = []
  await registerHelmTools({ tool: { register: async (t: { name: string }) => { names.push(t.name) } } } as never)
  expect(names).toContain('mode')
  for (const n of ['lean', 'calm', 'workload', 'advisor', 'testing']) expect(names).not.toContain(n)
})

test('sync: the tool is registered with peers, signal and wait, and a bad action is an error', async () => {
  const calls: { name: string; inputSchema: { properties: { action: { enum: string[] } } } }[] = []
  await registerHelmTools({ tool: { register: async (t: never) => { calls.push(t) } } } as never)
  expect(calls.find(c => c.name === 'sync')?.inputSchema.properties.action.enum).toEqual(['peers', 'signal', 'wait'])
  const r = await handleHelmTool({ session: { cwd: async () => '/p' }, process: { run: async (a: string[]) => ({ exitCode: 0, stdout: a.includes('HERDR_ENV') ? '1' : '/p/.git' }) }, fs: { read: async () => { throw new Error('x') }, write: async () => undefined }, clock: { now: async () => 1 } } as never, 'mcp__helm__sync', { action: 'bogus' })
  expect(r).toEqual({ deny: 'Error: action is one of peers, signal, wait.' })
})
