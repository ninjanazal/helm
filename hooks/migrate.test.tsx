import { expect, test } from 'claude-code/testing'
import { engineMigrateIo, migrateLegacy, type MigrateIo } from './migrate'

const ROOT = '/p'
const LEGACY = `${ROOT}/.claude/helm/knowledge`

type Fake = MigrateIo & { calls: string[][] }

function fakeIo(
  dirs: Record<string, string[]>,
  opts: { find?: string; failArgv?: (argv: string[]) => boolean } = {},
): Fake {
  const calls: string[][] = []
  return {
    calls,
    async list(path: string) {
      return dirs[path]
    },
    async run(argv: string[]) {
      calls.push(argv)
      if (argv[0] === 'find') return { ok: true, out: opts.find ?? '' }
      if (opts.failArgv?.(argv)) return { ok: false, out: '' }
      return { ok: true, out: '' }
    },
  }
}

const mutating = (calls: string[][]) => calls.filter((a) => a[0] !== 'find')

test('migrate: moves entries and sends graph.json to .claude/helm/graph.json', async () => {
  const io = fakeIo({
    [LEGACY]: ['decisions.md', 'vision.md', 'graph.json', 'sessions'],
  })
  const m = await migrateLegacy(io, ROOT)
  expect(m.moved).toBe(true)
  expect(io.calls).toContainEqual(['mv', `${LEGACY}/decisions.md`, `${ROOT}/docs/helm/`])
  expect(io.calls).toContainEqual(['mv', `${LEGACY}/graph.json`, `${ROOT}/.claude/helm/graph.json`])
  for (const a of io.calls) {
    if (a[0] === 'mv' && a[1].includes('graph.json')) expect(a[2]).not.toContain('docs/helm')
  }
})

test('migrate: mkdir comes first and rmdir last', async () => {
  const io = fakeIo({ [LEGACY]: ['decisions.md'] })
  await migrateLegacy(io, ROOT)
  const m = mutating(io.calls)
  expect(m[0]).toEqual(['mkdir', '-p', `${ROOT}/docs/helm`])
  expect(m[m.length - 1]).toEqual(['rmdir', LEGACY])
})

test('migrate: second run does nothing when legacy is gone', async () => {
  const io = fakeIo({})
  const m = await migrateLegacy(io, ROOT)
  expect(m.moved).toBe(false)
  expect(mutating(io.calls)).toEqual([])
})

test('migrate: both exist does nothing', async () => {
  const io = fakeIo({
    [LEGACY]: ['decisions.md'],
    [`${ROOT}/docs/helm`]: ['vision.md'],
  })
  const m = await migrateLegacy(io, ROOT)
  expect(m.moved).toBe(false)
  expect(m.reason).toBe('both exist')
  expect(mutating(io.calls)).toEqual([])
})

test('migrate: failing mv of vision.md stops with its name in the reason', async () => {
  const io = fakeIo(
    { [LEGACY]: ['decisions.md', 'vision.md', 'sessions'] },
    { failArgv: (a) => a[0] === 'mv' && a[1].endsWith('vision.md') },
  )
  const m = await migrateLegacy(io, ROOT)
  expect(m.moved).toBe(false)
  expect(m.reason).toContain('vision.md')
  const m2 = mutating(io.calls)
  expect(m2.some((a) => a[0] === 'mv' && a[1].endsWith('sessions'))).toBe(false)
  expect(m2.some((a) => a[0] === 'rmdir')).toBe(false)
})

test('migrate: strays drop the root own .claude/helm', async () => {
  const io = fakeIo({}, {
    find: `${ROOT}/.claude/helm\n${ROOT}/sub/.claude/helm\n\n`,
  })
  const m = await migrateLegacy(io, ROOT)
  expect(m.strays).toEqual([`${ROOT}/sub/.claude/helm`])
})

test('migrate: tables and task.md are moved when present', async () => {
  const io = fakeIo({
    [LEGACY]: ['decisions.md'],
    [`${ROOT}/.claude/helm`]: ['tables', 'task.md', 'knowledge'],
  })
  await migrateLegacy(io, ROOT)
  expect(io.calls).toContainEqual(['mv', `${ROOT}/.claude/helm/tables`, `${ROOT}/docs/helm/tables`])
  expect(io.calls).toContainEqual(['mv', `${ROOT}/.claude/helm/task.md`, `${ROOT}/docs/helm/task.md`])
})

test('migrate: engine io turns a rejected or missing process into a failed step, so the move stops with a reason', async () => {
  const rejecting = { fs: { list: async () => [] }, process: { run: async () => { throw new Error('spawn failed') } } } as never
  expect(await engineMigrateIo(rejecting).run(['mv', 'a', 'b'])).toEqual({ ok: false, out: '' })
  expect(await engineMigrateIo({ fs: { list: async () => [] } } as never).run(['mv', 'a', 'b'])).toEqual({ ok: false, out: '' })
  const io = engineMigrateIo({ fs: { list: async (p: string) => (p === LEGACY ? ['vision.md'] : []) }, process: { run: async () => { throw new Error('x') } } } as never)
  expect(await migrateLegacy(io, ROOT)).toEqual({ moved: false, reason: 'mkdir', strays: [] })
})
