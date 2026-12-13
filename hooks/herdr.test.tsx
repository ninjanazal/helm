import { expect, test } from 'claude-code/testing'
import { herdrSection, herdrTabName, herdrText, inHerdr, isHerdrEnv } from './herdr'

test('isHerdrEnv: only 1 counts', () => {
  expect(isHerdrEnv('1')).toBe(true)
  expect(isHerdrEnv('1\n')).toBe(true)
  for (const v of [undefined, '', '0', 'true', 'yes']) expect(isHerdrEnv(v)).toBe(false)
})

test('inHerdr: a failing process call is not herdr; the section is empty then', async () => {
  const bad = { process: { run: async () => { throw new Error('x') } } } as never
  expect(await inHerdr(bad)).toBe(false)
  expect(await herdrSection(bad)).toBe('')
  const ok = { process: { run: async () => ({ exitCode: 0, stdout: '1\n' }) } } as never
  expect(await herdrSection(ok)).toBe(herdrText())
})

const tabEnv = (inside: boolean, tab: string, calls: string[][], boom = false) => ({
  process: { run: async (argv: string[]) => {
    calls.push(argv)
    if (boom && argv[0] === 'herdr') throw new Error('x')
    return { exitCode: 0, stdout: argv.includes('HERDR_ENV') ? (inside ? '1' : '') : argv.includes('HERDR_TAB_ID') ? tab : '' }
  } },
}) as never

test('herdrTabName: renames only inside herdr with a title and a tab id, never throws', async () => {
  const run = async (inside: boolean, tab: string, title: string | undefined, boom = false) => {
    const calls: string[][] = []
    await herdrTabName(tabEnv(inside, tab, calls, boom), title)
    return calls.filter(c => c[0] === 'herdr')
  }
  expect(await run(false, 'w:t1', 'Fix login')).toEqual([])
  expect(await run(true, 'w:t1', '  ')).toEqual([])
  expect(await run(true, 'w:t1', undefined)).toEqual([])
  expect(await run(true, '', 'Fix login')).toEqual([])
  expect(await run(true, 'w:t1\n', 'Fix login')).toEqual([['herdr', 'tab', 'rename', 'w:t1', '🤖 Fix login']])
  expect(await run(true, 'w:t1', '🤖 Fix login')).toEqual([['herdr', 'tab', 'rename', 'w:t1', '🤖 Fix login']])
  expect(await run(true, 'w:t1', 'Fix login', true)).toHaveLength(1)
})
