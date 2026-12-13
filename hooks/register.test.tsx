import { expect, test } from 'claude-code/testing'
import { LEAN_ID } from './lean'
import { CALM_ID } from './calm'
import { TESTING_ID } from './testing'
import { PIPELINE_ID } from './pipeline'
import { HERDR_ID } from './herdr'
import { helmIsOn } from './deck'
import { resetLive } from './live'
import { resetRoot } from './root'
import { FALLBACK_HEADER, helmSections, resetPromptFallback } from './register'

// Every helm section reads through engine calls it already catches, so a failing engine call can not make a
// section reject; the `.catch(() => '')` per section in register.tsx guards a bug inside a section, which tests can not reach.
test('prompt.compose: failing engine reads do not drop the other sections', async ($, on) => {
  on('prompt.compose', (_, e) => ({ sections: (e as { sections: unknown[] }).sections }) as never)
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('fs.read', () => { throw new Error('boom') })
  on('store.get', (_, e) => {
    if ((e as { key: string }).key === 'testing') throw new Error('boom')
    return { value: undefined }
  })
  const r = await $.prompt.compose({ promptModel: 'opus-5-5', outputStyle: null, tools: [], traits: [], surfaces: [], sections: [] } as never)
  const ids = (r as { sections: { id: string }[] }).sections.map(s => s.id)
  expect(ids).toContain(LEAN_ID)
  expect(ids).toContain(TESTING_ID)
  expect(ids).toContain(CALM_ID)
})

test('prompt.compose: calm is in the prompt by default and gone when stored off', async ($, on) => {
  let calm: unknown
  on('prompt.compose', (_, e) => ({ sections: (e as { sections: unknown[] }).sections }) as never)
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('fs.read', () => { throw new Error('boom') })
  on('store.get', (_, e) => ({ value: (e as { key: string }).key === 'calm' ? calm : undefined }) as never)
  const ids = async () => ((await $.prompt.compose({ promptModel: 'opus-5-5', outputStyle: null, tools: [], traits: [], surfaces: [], sections: [] } as never)) as { sections: { id: string }[] }).sections.map(s => s.id)
  expect(await ids()).toContain(CALM_ID)
  calm = 'off'
  expect(await ids()).not.toContain(CALM_ID)
})


// prompt.submit fallback: helm's sections ride on the submit context when prompt.compose never ran.
type Case = Parameters<Parameters<typeof test>[1]>[0]
type OnFn = Parameters<Parameters<typeof test>[1]>[1]
const composeEvent = { promptModel: 'opus-5-5', outputStyle: null, tools: [], traits: [], surfaces: [], sections: [] } as never
const deckTool = ($: Case, action: string) => $.tool.call({ tool: 'mcp__helm__deck', action } as never)

/** Fresh fallback and deck state (no turns or compactions left by an earlier test), helm on, engine calls stubbed. */
async function setup($: Case, on: OnFn) {
  resetPromptFallback()
  on('prompt.compose', (_, e) => ({ sections: (e as { sections: unknown[] }).sections }) as never)
  on('prompt.submit', (_, e) => e)
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('session.compact', (_, e) => e as never)
  on('session.end', () => ({ sessionId: 's1' }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.complete', (_, e) => e as never)
  on('session.usage', () => ({ value: {} }) as never)
  on('clock.now', () => ({ value: 1 }) as never)
  on('fs.read', () => { throw new Error('boom') })
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  await deckTool($, 'reset')
}
const compose = ($: Case) => $.prompt.compose(composeEvent)
const turn = ($: Case) => $.turn.complete({ text: 'ok', answer: 'ok' } as never)
const submit = async ($: Case) => ((await $.prompt.submit({ text: 'hi' } as never)) as { context?: string[] }).context?.join('\n') ?? ''
const hasFallback = async ($: Case) => (await submit($)).includes(FALLBACK_HEADER)

test('prompt.submit fallback: not sent once prompt.compose has run', async ($, on) => {
  await setup($, on)
  await compose($)
  await turn($)
  const pipeline = (await helmSections($)).find(s => s.id === PIPELINE_ID)
  expect(pipeline).toBeDefined()
  const context = await submit($)
  expect(context).not.toContain(FALLBACK_HEADER)
  expect(context).not.toContain(pipeline!.text)
})

test('prompt.submit fallback: sent once with the pipeline section when compose never ran', async ($, on) => {
  await setup($, on)
  await turn($)
  const pipeline = (await helmSections($)).find(s => s.id === PIPELINE_ID)
  expect(pipeline).toBeDefined()
  const first = await submit($)
  expect(first).toContain(FALLBACK_HEADER)
  expect(first).toContain(pipeline!.text)
  expect(await hasFallback($)).toBe(false)
})

test('prompt.submit fallback: sent again after a compaction', async ($, on) => {
  await setup($, on)
  await turn($)
  expect(await hasFallback($)).toBe(true)
  expect(await hasFallback($)).toBe(false)
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'x', toolUses: [] }] } as never)
  expect(await hasFallback($)).toBe(true)
})

test('prompt.submit fallback: sent again after /clear', async ($, on) => {
  await setup($, on)
  await turn($)
  expect(await hasFallback($)).toBe(true)
  expect(await hasFallback($)).toBe(false)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  await turn($)
  expect(await hasFallback($)).toBe(true)
})

test('fallback: compose seen survives /clear and session.start', async ($, on) => {
  on('session.start', (_, e) => e as never)
  await setup($, on)
  await compose($)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  await $.session.start({ cwd: '/proj' } as never)
  await turn($)
  expect(await hasFallback($)).toBe(false)
})

test('prompt.submit fallback: not sent while helm is off', async ($, on) => {
  await setup($, on)
  const wasOn = helmIsOn()
  await deckTool($, 'off')
  await turn($)
  try { expect(await hasFallback($)).toBe(false) }
  finally { await deckTool($, wasOn ? 'on' : 'off') }
})

test('prompt.submit fallback: waits for a completed turn', async ($, on) => {
  await setup($, on)
  expect(await hasFallback($)).toBe(false)
  await turn($)
  expect(await hasFallback($)).toBe(true)
})

// tool.call: a peer that owns a file denies our Edit through the engine, and nothing else.
test('tool.call: an Edit of a file a working peer owns is denied and never reaches the tool; a Read goes through', async ($, on) => {
  resetLive()
  resetRoot()
  const peer = { zzz: { root: '/proj', at: 1, title: 'Build lib', state: 'working', since: 0, waitingOn: [], wants: [], signals: {}, grants: {}, touched: [{ path: 'a.ts', at: 0, edited: true }] } }
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('process.run', (_, e) => ({ value: { exitCode: 0, stdout: JSON.stringify(e).includes('HERDR_ENV') ? '1' : JSON.stringify(e).includes('--git-common-dir') ? '/proj/.git' : '/proj' } }) as never)
  on('fs.read', () => ({ value: JSON.stringify(peer) }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1 }) as never)
  const reached: string[] = []
  on('tool.call', (_, e) => { reached.push((e as { tool: string }).tool); return { result: 'ok' } as never })
  const denied = await $.tool.call({ tool: 'Edit', file_path: '/proj/a.ts' } as never) as { deny?: string }
  expect(denied.deny).toContain('Build lib is editing a.ts')
  expect(reached).toEqual([])
  await $.tool.call({ tool: 'Read', file_path: '/proj/a.ts' } as never)
  expect(reached).toEqual(['Read'])
})

test('prompt.compose: the herdr pointer is in the prompt only when HERDR_ENV is 1', async ($, on) => {
  let env = ''
  on('prompt.compose', (_, e) => ({ sections: (e as { sections: unknown[] }).sections }) as never)
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('fs.read', () => { throw new Error('boom') })
  on('store.get', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => ({ value: { exitCode: 0, stdout: JSON.stringify(e).includes('HERDR_ENV') ? env : '' } }) as never)
  const sections = async () => ((await $.prompt.compose({ promptModel: 'opus-5-5', outputStyle: null, tools: [], traits: [], surfaces: [], sections: [] } as never)) as { sections: { id: string; text: string }[] }).sections
  expect((await sections()).map(s => s.id)).not.toContain(HERDR_ID)
  env = '1\n'
  const s = (await sections()).find(x => x.id === HERDR_ID)
  expect(s?.text).toContain('herdr --skill')
})

// tool.call: a helm tool that throws answers with its own error, not the engine's "no hook answered".
test('tool.call: a throw inside a helm tool is a deny naming the tool and the error', async ($, on) => {
  on('store.get', () => { throw new Error('store down') })
  on('store.set', () => { throw new Error('store down') })
  on('session.cwd', () => { throw new Error('cwd gone') })
  on('fs.read', () => { throw new Error('fs gone') })
  on('fs.write', () => { throw new Error('fs gone') })
  const r = await $.tool.call({ tool: 'mcp__helm__mode', mode: 'lean', action: 'on' } as never) as { deny?: string; result?: string }
  expect(r.deny).toMatch(/^helm mcp__helm__mode failed: \S/)
})
