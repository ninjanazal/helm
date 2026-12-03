import { expect, test } from 'claude-code/testing'
import { JUDGE_ARGV, judgeDue, judgePrompt, parseVerdict, runJudge } from './judge'

const fake = (run: (argv: string[], opts: unknown) => Promise<unknown>) => ({
  process: { run },
}) as never

test('parseVerdict: a plain JSON reply parses', () => {
  expect(parseVerdict('{"verdict":"fresh","why":"billing now"}')).toEqual({ verdict: 'fresh', why: 'billing now' })
})

test('parseVerdict: a code-fenced reply parses', () => {
  expect(parseVerdict('```json\n{"verdict":"drifting","why":"partly off"}\n```')).toEqual({ verdict: 'drifting', why: 'partly off' })
})

test('parseVerdict: bad replies are undefined', () => {
  expect(parseVerdict('nope')).toBe(undefined)
  expect(parseVerdict('{"verdict":"maybe","why":"x"}')).toBe(undefined)
  expect(parseVerdict('{"verdict":"on"}')).toBe(undefined)
})

test('parseVerdict: why is cut to 100 chars', () => {
  const r = parseVerdict(`{"verdict":"on","why":"${'a'.repeat(300)}"}`)
  expect(r!.why.length).toBe(100)
})

test('judgeDue: at most one attempt per 3 turns, never two in flight', () => {
  expect(judgeDue(1, undefined, false)).toBe(false)
  expect(judgeDue(2, undefined, false)).toBe(true)
  expect(judgeDue(4, 2, false)).toBe(false)
  expect(judgeDue(5, 2, false)).toBe(true)
  expect(judgeDue(9, undefined, true)).toBe(false)
})

test('judgePrompt: names the task and the reply shape', () => {
  const p = judgePrompt({ task: 'fix grid', prompts: ['check billing'], targets: ['src/grid.gd'] })
  expect(p).toContain('fix grid')
  expect(p).toContain('check billing')
  expect(p).toContain('src/grid.gd')
  expect(p).toContain('"verdict"')
})

test('runJudge: a good run returns the verdict with the exact argv and options', async () => {
  let seen: { argv: string[]; opts: unknown } | undefined
  const $ = fake(async (argv, opts) => {
    seen = { argv, opts }
    return { exitCode: 0, stdout: '{"verdict":"on","why":"ok"}', stderr: '' }
  })
  const r = await runJudge($, { task: 't', prompts: [], targets: [] })
  expect(r).toEqual({ verdict: 'on', why: 'ok' })
  expect(seen!.argv.slice(0, JUDGE_ARGV.length)).toEqual([...JUDGE_ARGV])
  const argv = seen!.argv
  expect(argv[0]).toBe('sh')
  expect(argv[1]).toBe('-c')
  expect(argv[2]).toContain('--model haiku')
  expect(argv[2]).toContain('--setting-sources ""')
  expect(argv[2]).toContain('--disable-slash-commands')
  expect(argv[2]).toContain('--no-session-persistence')
  expect(argv[2]).toContain('</dev/null')
  expect(argv[2]).not.toContain('--bare')
  expect(argv[3]).toBe('judge')
  expect(argv[argv.length - 1]).toBe(judgePrompt({ task: 't', prompts: [], targets: [] }))
  expect(JUDGE_ARGV.includes('--bare')).toBe(false)
  expect(seen!.opts).toEqual({ cwd: '/tmp', timeoutMs: 20000 })
})

test('runJudge: a throw, a non-zero exit or garbage stdout gives undefined', async () => {
  const input = { task: 't', prompts: [], targets: [] }
  expect(await runJudge(fake(async () => { throw new Error('boom') }), input)).toBe(undefined)
  expect(await runJudge(fake(async () => ({ exitCode: 1, stdout: '{"verdict":"on","why":"x"}', stderr: '' })), input)).toBe(undefined)
  expect(await runJudge(fake(async () => ({ exitCode: 0, stdout: 'garbage', stderr: '' })), input)).toBe(undefined)
})
