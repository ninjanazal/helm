import { expect, mock, test } from 'claude-code/testing'
import { parseTarget, restart } from './auto'

const AUTO = '/p/.claude/helm/auto'
const HANDOFF = '/p/sub/.claude/helm/handoff.md'
const AGENTS = '/p/.claude/helm/subagents'

/** A session in /p/sub of the repo /p. `w` is what the engine holds; `sent`, `cleared` and `toasts` are what helm did. */
async function world($: any, on: any, files: Record<string, string> = {}, surface: string | null = 'terminal') {
  const clock = mock.clock(on)
  const w = { files, tokens: 20000 as number | undefined, draft: '', agents: [] as any[], sent: [] as string[], cleared: 0, toasts: [] as string[], busy: false, verdict: 'ask' }
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: any, e: any) => ({ sessionId: e.sessionId }))
  on('session.cwd', () => ({ value: '/p/sub' }))
  on('session.root', () => ({ value: '/p/sub' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, tokens: w.tokens }, rateLimits: [] } }))
  on('fs.exists', (_: any, e: any) => ({ value: e.path === '/p/.git' || w.files[e.path] !== undefined }))
  on('fs.remove', (_: any, e: any) => { delete w.files[e.path]; return { value: undefined } })
  on('fs.read', (_: any, e: any) => {
    if (w.files[e.path] === undefined) throw new Error('ENOENT')
    return { value: w.files[e.path] }
  })
  on('fs.write', (_: any, e: any) => { w.files[e.path] = String(e.data ?? e.content ?? e.text); return { value: undefined } })
  on('prompt.read', () => ({ value: { text: w.draft, cursor: 0 } }))
  on('agent.list', () => ({ value: w.agents }))
  on('ui.toast', (_: any, e: any) => { w.toasts.push(String(e.text)); return { value: undefined } })
  on('prompt.submit', (_: any, e: any) => { w.sent.push(e.text); return { text: e.text } })
  on('session.load', () => { if (w.busy) throw new Error('a turn runs'); w.cleared++; return { skip: 'the kit takes no other answer from a test' } })
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))
  on('tool.check', () => ({ decision: w.verdict }))
  await $.session.start({ cwd: '/p/sub', surface, isInteractive: surface !== null })
  let n = 0
  const turn = async (tokens: number, text = 'hi', more: object = {}) => {
    const turnId = `t${++n}`
    const agent = 'agentId' in more ? { agentId: (more as any).agentId } : {}
    await $.turn.start({ text, turnId, ...agent })
    w.tokens = tokens
    await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId, reason: 'answer', ...more })
    await clock.advance(1000)
  }
  const path = () => /auto (\S+\.md)`/.exec(w.sent.at(-1) ?? '')?.[1] ?? ''
  return { w, turn, path, clock }
}

test('parseTarget: counts with an optional k, nothing else', () => {
  expect(parseTarget('150k')).toBe(150000)
  expect(parseTarget(' 150K\n')).toBe(150000)
  expect(parseTarget('150000')).toBe(150000)
  for (const bad of ['', 'off', '0', '0k', '-5', '1.5k', '1m', '150 k', 'banana']) expect(parseTarget(bad)).toBe(undefined)
})

test('helm-auto: saves a target at the git top level, rejects garbage and keeps the old value', async ($: any, on: any) => {
  const { w } = await world($, on)
  expect((await $.command.run({ command: 'helm-auto', args: '' })).text).toContain('is off')
  await $.command.run({ command: 'helm-auto', args: '150k' })
  expect(w.files[AUTO]).toBe('150000\n')
  expect((await $.command.run({ command: 'helm-auto', args: 'lots' })).text).toContain('not a target')
  expect(w.files[AUTO]).toBe('150000\n')
  expect((await $.command.run({ command: 'helm-auto', args: '' })).text).toContain('150k')
  await $.command.run({ command: 'helm-auto', args: 'off' })
  expect(w.files[AUTO]).toBe('off\n')
})

test('handoff: nothing without a target, or below it', async ($: any, on: any) => {
  const { w, turn } = await world($, on)
  await turn(50000)
  await turn(190000)
  w.files[AUTO] = '195000\n'
  await turn(194999)
  expect(w.sent).toEqual([])
  expect(w.toasts).toEqual([])
})

test('handoff: at the target it hands off once, clears, and continues from the file', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  await turn(150000)
  expect(w.sent.length).toBe(1)
  expect(path()).toBe(HANDOFF)
  // another turn first (a prompt the person had queued) neither clears nor hands off again
  await turn(151000)
  expect([w.sent.length, w.cleared]).toEqual([1, 0])
  const p = path()
  w.files[p] = '# Handoff'
  await turn(152000, w.sent[0])
  expect(w.cleared).toBe(1)
})

// The kit lets no test answer a successful session.load, so this step runs against a stand-in for the engine.
test('restart: after the clear, the new session is told to read the file; a vetoed clear submits nothing', async () => {
  for (const skip of [undefined, 'on hold']) {
    const did: string[] = []
    await restart({
      fs: { read: async () => '# Handoff' },
      prompt: { read: async () => ({ text: '', cursor: 0 }), submit: async (p: { text: string }) => { did.push(p.text) } },
      agent: { list: async () => [] },
      session: { load: async () => { did.push('clear'); return skip ? { skip } : { id: 'new' } } },
      ui: { toast: (s: string) => { did.push(s) } },
    } as never, '/tmp/h.md')
    expect(did.length).toBe(2)
    expect(did[0]).toBe('clear')
    if (skip) expect(did[1]).toContain('not cleared: on hold')
    else expect(did[1]).toStartWith('Read /tmp/h.md and continue from it.')
  }
})

test('handoff: a missing file does not clear, even when an old handoff was there', async ($: any, on: any) => {
  const { w, turn } = await world($, on, { [AUTO]: '150000\n', [HANDOFF]: '# Old' })
  await turn(50000)
  await turn(160000)
  await turn(161000, w.sent[0])
  expect([w.cleared, w.sent.length]).toEqual([0, 1])
  expect(w.toasts.at(-1)).toContain('missing or empty')
})

test('handoff: an empty file does not clear', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  await turn(160000)
  w.files[path()] = ' \n'
  await turn(161000, w.sent[0])
  expect([w.cleared, w.sent.length]).toEqual([0, 1])
  expect(w.toasts.at(-1)).toContain('missing or empty')
})

test('handoff: a session that starts over the target is told once, not looped', async ($: any, on: any) => {
  const { w, turn } = await world($, on, { [AUTO]: '10000\n' })
  await turn(20000)
  await turn(21000)
  expect(w.sent).toEqual([])
  expect(w.toasts.length).toBe(1)
  // setting the target in this session is a request, so it counts
  await $.command.run({ command: 'helm-auto', args: '15k' })
  await turn(22000)
  expect(w.sent.length).toBe(1)
})

test('handoff: after a clear the new session must be seen below the target again', async ($: any, on: any) => {
  const { w, turn } = await world($, on, { [AUTO]: '30000\n' })
  await turn(20000)
  await $.session.end({ reason: 'clear', sessionId: 'a', resume: { id: 'a' } })
  await turn(31000)
  expect(w.sent).toEqual([])
  expect(w.toasts.length).toBe(1)
})

test('handoff: a long first turn seen below the target at a tool call counts', async ($: any, on: any) => {
  const { w, turn } = await world($, on, { [AUTO]: '150000\n' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await turn(160000)
  expect(w.sent.length).toBe(1)
})

test('handoff: sub agent turns, interrupted turns and headless sessions are ignored', async ($: any, on: any) => {
  const { w, turn } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  await turn(160000, 'x', { agentId: 'a1' })
  await turn(160000, 'x', { reason: 'aborted', isAborted: true })
  await turn(160000, 'x', { reason: 'error' })
  expect(w.sent).toEqual([])
  await $.session.start({ cwd: '/p/sub', surface: null, isInteractive: false })
  await turn(160000)
  expect(w.sent).toEqual([])
})

test('handoff: an interrupted handoff turn does not clear', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  await turn(160000)
  w.files[path()] = 'half'
  await turn(161000, w.sent[0], { reason: 'aborted', isAborted: true })
  expect(w.cleared).toBe(0)
})

test('handoff: a draft or a running agent postpones it, before and after writing', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  w.draft = 'half a thought'
  await turn(160000)
  w.draft = ''
  w.agents = [{ id: 'a', status: 'running' }]
  await turn(160000)
  expect(w.sent).toEqual([])
  w.agents = []
  await turn(160000)
  expect(w.sent.length).toBe(1)
  w.files[path()] = '# Handoff'
  w.draft = 'typed meanwhile'
  await turn(161000, w.sent[0])
  expect(w.cleared).toBe(0)
  w.draft = ''
  await turn(162000)
  expect(w.sent.length).toBe(2) // written anew, so it covers the turn in between
})

test('handoff: a busy session is not cleared, and the next turn tries again', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  await turn(50000)
  await turn(160000)
  w.files[path()] = '# Handoff'
  w.busy = true
  await turn(161000, w.sent[0])
  expect([w.cleared, w.sent.length]).toEqual([0, 1])
  w.busy = false
  await turn(162000)
  expect(w.sent.length).toBe(2)
})

test('permissions: only the handoff file is let through, and a deny stands', async ($: any, on: any) => {
  const { w, turn, path } = await world($, on, { [AUTO]: '150000\n' })
  const check = async (tool: string, file_path: string) => (await $.tool.check({ tool, input: { file_path } })).decision
  await turn(50000)
  await turn(160000)
  expect(await check('Write', path())).toBe('allow')
  expect(await check('Read', path())).toBe('allow')
  expect(await check('Edit', path())).toBe('ask')
  expect(await check('Write', '/p/sub/.claude/helm/other.md')).toBe('ask')
  w.verdict = 'deny'
  expect(await check('Write', path())).toBe('deny')
})

test('sub agents: off denies the Agent tool with a reason and nothing else', async ($: any, on: any) => {
  const { w } = await world($, on)
  const call = (tool: string) => $.tool.call(tool === 'Agent' ? { tool, prompt: 'x', description: 'x' } : { tool, command: 'ls' })
  const denied = async (tool: string) => JSON.stringify(await call(tool)).includes('switched off')
  expect(await denied('Agent')).toBe(false)
  await $.command.run({ command: 'helm-subagents', args: 'off' })
  expect(w.files[AGENTS]).toBe('off\n')
  expect(await denied('Agent')).toBe(true)
  expect(await denied('Bash')).toBe(false)
  expect((await $.command.run({ command: 'helm-subagents', args: 'maybe' })).text).toContain('not a setting')
  expect(w.files[AGENTS]).toBe('off\n')
  w.files[AGENTS] = 'banana\n'
  expect(await denied('Agent')).toBe(false)
  await $.command.run({ command: 'helm-subagents', args: 'on' })
  expect(await denied('Agent')).toBe(false)
})
