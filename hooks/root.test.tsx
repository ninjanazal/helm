import { expect, test } from 'claude-code/testing'
import { pickRoot, projectRoot, resetRoot } from './root'

const t = (name: string, fn: () => Promise<void> | void) => test(name, async () => { resetRoot(); await fn() })

const fake = (cwd: () => Promise<string | undefined>, run?: (argv: string[], opts: unknown) => Promise<unknown>) => ({
  session: { cwd },
  ...(run ? { process: { run } } : {}),
}) as never

test('root: pickRoot uses trimmed git root when present', () => {
  expect(pickRoot('/p/sub', '/p')).toBe('/p')
})
test('root: pickRoot falls back to cwd for blank or missing git root', () => {
  expect(pickRoot('/p/sub', '  ')).toBe('/p/sub')
  expect(pickRoot('/p/sub', undefined)).toBe('/p/sub')
})
t('root: projectRoot returns git toplevel on success', async () => {
  const $ = fake(async () => '/p/sub', async () => ({ exitCode: 0, stdout: '/p\n' }))
  expect(await projectRoot($)).toBe('/p')
})
t('root: projectRoot falls back to cwd on non-zero exit', async () => {
  const $ = fake(async () => '/p1/sub', async () => ({ exitCode: 1, stdout: '/p1\n' }))
  expect(await projectRoot($)).toBe('/p1/sub')
})
t('root: projectRoot falls back to cwd without process', async () => {
  expect(await projectRoot(fake(async () => '/p2/sub'))).toBe('/p2/sub')
})
t('root: projectRoot falls back to cwd when run throws', async () => {
  const $ = fake(async () => '/p3/sub', async () => { throw new Error('boom') })
  expect(await projectRoot($)).toBe('/p3/sub')
})
t('root: projectRoot is . when session.cwd throws', async () => {
  const $ = fake(async () => { throw new Error('no session') })
  expect(await projectRoot($)).toBe('.')
})
t('root: projectRoot runs git rev-parse in cwd with a 3s timeout', async () => {
  const calls: { argv: string[]; opts: unknown }[] = []
  const $ = fake(async () => '/p4/sub', async (argv, opts) => {
    calls.push({ argv, opts })
    return { exitCode: 0, stdout: '/p4\n' }
  })
  await projectRoot($)
  expect(calls[0]).toEqual({
    argv: ['git', 'rev-parse', '--show-toplevel'],
    opts: { cwd: '/p4/sub', timeoutMs: 3000 },
  })
})
t('root: projectRoot pins the first root even after cwd changes', async () => {
  let cwd = '/p'
  let n = 0
  const $ = fake(async () => cwd, async () => { n++; return { exitCode: 0, stdout: n === 1 ? '/p\n' : '/p/sub\n' } })
  expect(await projectRoot($)).toBe('/p')
  cwd = '/p/sub'
  expect(await projectRoot($)).toBe('/p')
  expect(n).toBe(1)
})
t('root: a synchronously throwing session.cwd is not pinned', async () => {
  expect(await projectRoot(fake(() => { throw new Error('x') }))).toBe('.')
  expect(await projectRoot(fake(async () => '/p8', async () => ({ exitCode: 0, stdout: '/p8\n' })))).toBe('/p8')
})
t('root: concurrent first calls share one git run', async () => {
  let n = 0
  const $ = fake(async () => '/p6', async () => { n++; return { exitCode: 0, stdout: '/p6\n' } })
  expect(await Promise.all([projectRoot($), projectRoot($)])).toEqual(['/p6', '/p6'])
  expect(n).toBe(1)
})
t('root: a throwing session.cwd is not pinned', async () => {
  expect(await projectRoot(fake(async () => { throw new Error('no session') }))).toBe('.')
  expect(await projectRoot(fake(async () => '/p7', async () => ({ exitCode: 0, stdout: '/p7\n' })))).toBe('/p7')
})
