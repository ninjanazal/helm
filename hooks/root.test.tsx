import { expect, test } from 'claude-code/testing'
import { pickRoot, projectRoot } from './root'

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
test('root: projectRoot returns git toplevel on success', async () => {
  const $ = fake(async () => '/p/sub', async () => ({ exitCode: 0, stdout: '/p\n' }))
  expect(await projectRoot($)).toBe('/p')
})
test('root: projectRoot falls back to cwd on non-zero exit', async () => {
  const $ = fake(async () => '/p1/sub', async () => ({ exitCode: 1, stdout: '/p1\n' }))
  expect(await projectRoot($)).toBe('/p1/sub')
})
test('root: projectRoot falls back to cwd without process', async () => {
  expect(await projectRoot(fake(async () => '/p2/sub'))).toBe('/p2/sub')
})
test('root: projectRoot falls back to cwd when run throws', async () => {
  const $ = fake(async () => '/p3/sub', async () => { throw new Error('boom') })
  expect(await projectRoot($)).toBe('/p3/sub')
})
test('root: projectRoot is . when session.cwd throws', async () => {
  const $ = fake(async () => { throw new Error('no session') })
  expect(await projectRoot($)).toBe('.')
})
test('root: projectRoot runs git rev-parse in cwd with a 3s timeout', async () => {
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
test('root: projectRoot caches per cwd (run called once)', async () => {
  let n = 0
  const $ = fake(async () => '/p5/sub', async () => { n++; return { exitCode: 0, stdout: '/p5\n' } })
  expect(await projectRoot($)).toBe('/p5')
  expect(await projectRoot($)).toBe('/p5')
  expect(n).toBe(1)
})
