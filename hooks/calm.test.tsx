import { expect, test } from 'claude-code/testing'
import { DEFAULT_LEVEL, asLevel, calmSet, calmText } from './calm'

const memStore = () => {
  const m = new Map<string, unknown>()
  return { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v) } }
}
const fake = (store = memStore()) => ({
  session: { cwd: async () => '/p' },
  fs: { read: async () => { throw new Error('ENOENT') } },
  store,
}) as never

test('calm: levels parse, default is on', () => {
  expect(asLevel(' On\n')).toBe('on')
  expect(asLevel('OFF')).toBe('off')
  expect(asLevel('full')).toBe(undefined)
  expect(asLevel('')).toBe(undefined)
  expect(asLevel(undefined)).toBe(undefined)
  expect(DEFAULT_LEVEL).toBe('on')
})

test('calm: off has no text, on fits 700 bytes', () => {
  expect(calmText('off')).toBe(undefined)
  const t = calmText('on')!
  expect(new TextEncoder().encode(t).length).toBeLessThanOrEqual(700)
  expect(t.startsWith('# Calm mode')).toBe(true)
  expect(t).toContain('/helm:calm off')
  expect(t).toContain('stop calm')
})

test('calm: calmSet stores the level, rejects junk', async () => {
  const store = memStore()
  expect(await calmSet(fake(store), 'off')).toContain('Calm off.')
  expect(await store.get('calm')).toBe('off')
  expect(await calmSet(fake(store), 'status')).toContain('Calm is off.')
  expect(await calmSet(fake(store), 'banana')).toContain('Use on or off.')
  expect(await store.get('calm')).toBe('off')
})
