import { expect, test } from 'claude-code/testing'
import { herdrSection, herdrText, inHerdr, isHerdrEnv } from './herdr'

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
