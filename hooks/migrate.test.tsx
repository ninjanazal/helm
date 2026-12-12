import { expect, test } from 'claude-code/testing'
import { engineMigrateIo, HELM_GITIGNORE, migrateToHelm, type MigrateIo } from './migrate'

const ROOT = '/p'
const HELM = `${ROOT}/.claude/helm`
const KNOW = `${HELM}/knowledge`
const DOCS = `${ROOT}/docs/helm`
const SDD = `${ROOT}/.superpowers/sdd`

type Fake = MigrateIo & { calls: string[][]; writes: [string, string][] }
type Opts = {
  files?: Record<string, string>
  find?: string
  failArgv?: (argv: string[]) => boolean
  ok?: (argv: string[]) => boolean | undefined
}

function fakeIo(dirs: Record<string, string[]>, opts: Opts = {}): Fake {
  const calls: string[][] = []
  const writes: [string, string][] = []
  const files = { ...(opts.files ?? {}) }
  return {
    calls,
    writes,
    async list(path: string) { return dirs[path] },
    async read(path: string) { return files[path] },
    async write(path: string, text: string) { writes.push([path, text]); files[path] = text; return true },
    async run(argv: string[]) {
      calls.push(argv)
      if (argv[0] === 'find') return { ok: true, out: opts.find ?? '' }
      const forced = opts.ok?.(argv)
      if (forced !== undefined) return { ok: forced, out: '' }
      if (argv[0] === 'git' || argv[0] === 'test' || argv[0] === 'ls') return { ok: false, out: '' }
      if (opts.failArgv?.(argv)) return { ok: false, out: '' }
      return { ok: true, out: '' }
    },
  }
}

const mutating = (calls: string[][]) => calls.filter((a) => !['find', 'test', 'git', 'ls'].includes(a[0]))
const GI = { [`${HELM}/.gitignore`]: HELM_GITIGNORE }

test('migrate: moves docs/helm into .claude/helm/knowledge and task.md beside it', async () => {
  const io = fakeIo({ [DOCS]: ['decisions.md', 'vision.md', 'task.md'] }, { files: GI })
  const m = await migrateToHelm(io, ROOT)
  expect(m.moved).toBe(true)
  expect(mutating(io.calls)).toEqual([
    ['mkdir', '-p', KNOW],
    ['mv', `${DOCS}/decisions.md`, `${KNOW}/`],
    ['mv', `${DOCS}/vision.md`, `${KNOW}/`],
    ['mv', `${DOCS}/task.md`, `${HELM}/task.md`],
    ['rmdir', DOCS],
  ])
})

test('migrate: second run makes no mutating call', async () => {
  const io = fakeIo({ [KNOW]: ['decisions.md'], [`${ROOT}/.superpowers`]: ['sdd'] }, { files: GI, ok: (a) => (a[0] === 'test' && a[1] === '-L' ? true : undefined) })
  const m = await migrateToHelm(io, ROOT)
  expect(m.moved).toBe(false)
  expect(mutating(io.calls)).toEqual([])
  expect(io.writes).toEqual([])
})

test('migrate: graph.json alone in knowledge is not "both exist"', async () => {
  const io = fakeIo({ [DOCS]: ['vision.md'], [KNOW]: ['graph.json'] }, { files: GI })
  const m = await migrateToHelm(io, ROOT)
  expect(m.reason).toBeUndefined()
  expect(m.moved).toBe(true)
  expect(io.calls).toContainEqual(['mv', `${DOCS}/vision.md`, `${KNOW}/`])
})

test('migrate: docs/superpowers files move one by one; a destination plans/ holding another file still receives them; colliding names are kept', async () => {
  const io = fakeIo({
    [`${ROOT}/docs/superpowers/plans`]: ['a.md', 'b.md'],
    [`${ROOT}/docs/superpowers/specs`]: ['s.md'],
    [`${HELM}/superpowers/plans`]: ['other.md', 'b.md'],
  }, { files: GI })
  const m = await migrateToHelm(io, ROOT)
  expect(io.calls).toContainEqual(['mkdir', '-p', `${HELM}/superpowers/plans`])
  expect(io.calls).toContainEqual(['mv', `${ROOT}/docs/superpowers/plans/a.md`, `${HELM}/superpowers/plans/a.md`])
  expect(io.calls).toContainEqual(['mv', `${ROOT}/docs/superpowers/specs/s.md`, `${HELM}/superpowers/specs/s.md`])
  expect(io.calls.some((a) => a[0] === 'mv' && a[1].endsWith('b.md'))).toBe(false)
  expect(m.kept).toEqual(['superpowers/plans/b.md'])
  expect(io.calls).toContainEqual(['rmdir', `${ROOT}/docs/superpowers/specs`])
  expect(io.calls.some((a) => a[0] === 'rmdir' && a[1].endsWith('plans'))).toBe(false)
})

test('migrate: old .claude/helm/tables moves into knowledge/tables', async () => {
  const io = fakeIo({ [HELM]: ['tables'], [KNOW]: ['graph.json'] }, { files: GI })
  await migrateToHelm(io, ROOT)
  expect(io.calls).toContainEqual(['mv', `${HELM}/tables`, `${KNOW}/tables`])
})

test('migrate: git check-ignore exit 0 sets ignored', async () => {
  const yes = fakeIo({ [KNOW]: ['decisions.md'] }, { files: GI, ok: (a) => (a[0] === 'git' ? true : undefined) })
  expect((await migrateToHelm(yes, ROOT)).ignored).toBe(true)
  expect(yes.calls).toContainEqual(['git', '-C', ROOT, 'check-ignore', '-q', '.claude/helm/knowledge/index.md'])
  const no = fakeIo({ [KNOW]: ['decisions.md'] }, { files: GI })
  expect((await migrateToHelm(no, ROOT)).ignored).toBe(false)
})

test('migrate: helm-format GLOSSARY.md moves; other glossary is kept', async () => {
  const good = fakeIo({}, { files: { ...GI, [`${ROOT}/GLOSSARY.md`]: '# Helm\n\n## Language\n\n**x**' } })
  const g = await migrateToHelm(good, ROOT)
  expect(good.calls).toContainEqual(['mv', `${ROOT}/GLOSSARY.md`, `${HELM}/GLOSSARY.md`])
  expect(g.kept).toEqual([])
  const other = fakeIo({}, { files: { ...GI, [`${ROOT}/GLOSSARY.md`]: '# Terms\n\nhello' } })
  const o = await migrateToHelm(other, ROOT)
  expect(other.calls.some((a) => a[0] === 'mv')).toBe(false)
  expect(o.kept).toEqual(['GLOSSARY.md'])
})

test('migrate: no .superpowers → no sdd calls', async () => {
  const io = fakeIo({}, { files: GI })
  await migrateToHelm(io, ROOT)
  expect(io.calls.some((a) => a.some((x) => x.includes('sdd')))).toBe(false)
})

test('migrate: .superpowers without sdd → mkdir .claude/helm/sdd comes before ln', async () => {
  const io = fakeIo({ [`${ROOT}/.superpowers`]: [] }, { files: GI })
  await migrateToHelm(io, ROOT)
  const m = mutating(io.calls)
  expect(m).toEqual([
    ['mkdir', '-p', `${HELM}/sdd`],
    ['ln', '-s', '../.claude/helm/sdd', SDD],
  ])
})

test('migrate: real .superpowers/sdd moves then links; existing link untouched', async () => {
  const real = fakeIo(
    { [`${ROOT}/.superpowers`]: ['sdd'], [SDD]: ['plan.md'] },
    { files: GI, ok: (a) => (a[0] === 'test' ? a[1] === '-d' : undefined) },
  )
  await migrateToHelm(real, ROOT)
  expect(mutating(real.calls)).toEqual([
    ['mkdir', '-p', `${HELM}/sdd`],
    ['mv', `${SDD}/plan.md`, `${HELM}/sdd/`],
    ['rmdir', SDD],
    ['mkdir', '-p', `${HELM}/sdd`],
    ['ln', '-s', '../.claude/helm/sdd', SDD],
  ])
  const link = fakeIo({ [`${ROOT}/.superpowers`]: ['sdd'] }, { files: GI, ok: (a) => (a[0] === 'test' ? true : undefined) })
  await migrateToHelm(link, ROOT)
  expect(mutating(link.calls)).toEqual([])
})

test('migrate: writes .claude/helm/.gitignore only when missing', async () => {
  const io = fakeIo({})
  await migrateToHelm(io, ROOT)
  expect(io.writes).toEqual([[`${HELM}/.gitignore`, HELM_GITIGNORE]])
  expect(HELM_GITIGNORE).toBe('graph.json\nlean\ncalm\ntesting\nworkload\nadvisor\nsdd/\ntokeneconomizer/\n')
  const had = fakeIo({}, { files: { [`${HELM}/.gitignore`]: 'x\n' } })
  await migrateToHelm(had, ROOT)
  expect(had.writes).toEqual([])
})

test('migrate: failing mv stops with its name in the reason', async () => {
  const io = fakeIo(
    { [DOCS]: ['decisions.md', 'vision.md', 'sessions'] },
    { files: GI, failArgv: (a) => a[0] === 'mv' && a[1].endsWith('vision.md') },
  )
  const m = await migrateToHelm(io, ROOT)
  expect(m.reason).toContain('vision.md')
  const m2 = mutating(io.calls)
  expect(m2.some((a) => a[0] === 'mv' && a[1].endsWith('sessions'))).toBe(false)
  expect(m2.some((a) => a[0] === 'rmdir')).toBe(false)
})

test('migrate: strays drop the root own .claude/helm', async () => {
  const io = fakeIo({}, { files: GI, find: `${ROOT}/.claude/helm\n${ROOT}/sub/.claude/helm\n\n` })
  const m = await migrateToHelm(io, ROOT)
  expect(m.strays).toEqual([`${ROOT}/sub/.claude/helm`])
})

test('migrate: engine io turns a rejected or missing process into a failed step, so the move stops with a reason', async () => {
  const rejecting = { fs: { list: async () => [] }, process: { run: async () => { throw new Error('spawn failed') } } } as never
  expect(await engineMigrateIo(rejecting).run(['mv', 'a', 'b'])).toEqual({ ok: false, out: '' })
  expect(await engineMigrateIo({ fs: { list: async () => [] } } as never).run(['mv', 'a', 'b'])).toEqual({ ok: false, out: '' })
  const io = engineMigrateIo({ fs: { list: async (p: string) => (p === DOCS ? ['vision.md'] : []), read: async () => { throw new Error('nope') } }, process: { run: async () => { throw new Error('x') } } } as never)
  expect(await migrateToHelm(io, ROOT)).toEqual({ moved: false, reason: 'mkdir', kept: [], ignored: false, strays: [] })
})

test('migrate: a failing rmdir of docs/helm (leftover) is not fatal; later steps still run', async () => {
  const io = fakeIo({ [DOCS]: ['task.md'], [HELM]: ['task.md'] }, { ok: (a) => (a[0] === 'rmdir' ? false : undefined) })
  const m = await migrateToHelm(io, ROOT)
  expect(m.reason).toBeUndefined()
  expect(m.kept).toEqual(['task.md'])
  expect(io.writes).toEqual([[`${HELM}/.gitignore`, HELM_GITIGNORE]])
})

test('migrate: sdd name collision is kept; source dir stays and no link is made', async () => {
  const io = fakeIo(
    { [`${ROOT}/.superpowers`]: ['sdd'], [SDD]: ['a.md', 'b.md'], [`${HELM}/sdd`]: ['b.md'] },
    { files: GI, ok: (a) => (a[0] === 'test' ? a[1] === '-d' : undefined) },
  )
  const m = await migrateToHelm(io, ROOT)
  expect(m.kept).toEqual(['sdd/b.md'])
  expect(io.calls).toContainEqual(['mv', `${SDD}/a.md`, `${HELM}/sdd/`])
  expect(io.calls.some((a) => a[0] === 'mv' && a[1].endsWith('b.md'))).toBe(false)
  expect(io.calls.some((a) => a[0] === 'rmdir' || a[0] === 'ln')).toBe(false)
})

test('migrate: a dotfile left in sdd keeps the dir; no ln, later steps still run, no reason', async () => {
  const io = fakeIo(
    { [`${ROOT}/.superpowers`]: ['sdd'], [SDD]: [] },
    { ok: (a) => (a[0] === 'test' ? a[1] === '-d' : a[0] === 'rmdir' ? false : undefined) },
  )
  const run = io.run
  io.run = async (argv) => (argv[0] === 'ls' ? (io.calls.push(argv), { ok: true, out: '.gitignore\n' }) : run(argv))
  const m = await migrateToHelm(io, ROOT)
  expect(io.calls).toContainEqual(['mv', `${SDD}/.gitignore`, `${HELM}/sdd/`])
  expect(m.reason).toBeUndefined()
  expect(io.calls.some((a) => a[0] === 'ln')).toBe(false)
  expect(io.writes).toEqual([[`${HELM}/.gitignore`, HELM_GITIGNORE]])
})

test('migrate: one colliding entry is kept and reported; every other entry still moves', async () => {
  const io = fakeIo({ [DOCS]: ['vision.md', 'decisions.md'], [KNOW]: ['decisions.md'] }, { files: GI })
  const m = await migrateToHelm(io, ROOT)
  expect(m.reason).toBeUndefined()
  expect(m.moved).toBe(true)
  expect(m.kept).toEqual(['knowledge/decisions.md'])
  expect(io.calls).toContainEqual(['mv', `${DOCS}/vision.md`, `${KNOW}/`])
  expect(io.calls.some((a) => a[0] === 'mv' && a[1].endsWith('decisions.md'))).toBe(false)
})

test('migrate: a folder on both sides (sessions/) is merged; only the colliding file stays behind', async () => {
  const io = fakeIo(
    { [DOCS]: ['sessions'], [KNOW]: ['sessions'], [`${DOCS}/sessions`]: ['a.md', 'b.md'], [`${KNOW}/sessions`]: ['b.md'] },
    { files: GI, ok: (argv) => (argv[0] === 'test' && argv[1] === '-d' && argv[2].endsWith('/sessions') ? true : undefined) },
  )
  const m = await migrateToHelm(io, ROOT)
  expect(m.reason).toBeUndefined()
  expect(m.moved).toBe(true)
  expect(m.kept).toEqual(['knowledge/sessions/b.md'])
  expect(io.calls).toContainEqual(['mv', `${DOCS}/sessions/a.md`, `${KNOW}/sessions/`])
  expect(io.calls.some((a) => a[0] === 'mv' && a[1].endsWith('b.md'))).toBe(false)
  expect(io.calls.some((a) => a[0] === 'rmdir' && a[1].endsWith('/sessions'))).toBe(false)
})

test('migrate: a collision that is not a folder on both sides is still kept whole', async () => {
  const io = fakeIo({ [DOCS]: ['sessions'], [KNOW]: ['sessions'] }, { files: GI })
  const m = await migrateToHelm(io, ROOT)
  expect(m.kept).toEqual(['knowledge/sessions'])
  expect(mutating(io.calls).some((a) => a[0] === 'mv')).toBe(false)
})

test('migrate: a folder on both sides with no colliding file moves whole and its source is removed', async () => {
  const io = fakeIo(
    { [DOCS]: ['sessions'], [KNOW]: ['sessions'], [`${DOCS}/sessions`]: ['a.md'], [`${KNOW}/sessions`]: ['b.md'] },
    { files: GI, ok: (argv) => (argv[0] === 'test' && argv[1] === '-d' && argv[2].endsWith('/sessions') ? true : undefined) },
  )
  const m = await migrateToHelm(io, ROOT)
  expect(m.kept).toEqual([])
  expect(io.calls).toContainEqual(['mv', `${DOCS}/sessions/a.md`, `${KNOW}/sessions/`])
  expect(io.calls).toContainEqual(['rmdir', `${DOCS}/sessions`])
})
