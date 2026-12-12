import { expect, test } from 'claude-code/testing'
import { addSpec, formatChecklist, formatSpecs, parseSpecs, removeSpec, slug } from './specs'

test('specs: slug stays inside specs/', () => {
  expect(slug('../x')).toBe('x'); expect(slug('a/b')).toBe('a-b'); expect(slug('///')).toBe('')
})
test('specs: round-trip, colon without marker stays plain', () => {
  const s = [{ text: 'API: keep v1 stable' }, { name: 'Auth', text: 'login rules' }]
  expect(parseSpecs(formatSpecs(s))).toEqual(s)
  expect(parseSpecs('# hi\n- API: keep v1 stable\n')).toEqual([{ text: 'API: keep v1 stable' }])
})
test('specs: add dedupes case-insensitively; doc replaces same slug', () => {
  expect(addSpec(addSpec([], { text: 'Be fast' }), { text: 'be FAST' })).toHaveLength(1)
  expect(addSpec([{ name: 'Auth', text: 'a' }], { name: 'auth', text: 'b' })).toEqual([{ name: 'auth', text: 'b' }])
})
test('specs: remove by n, name, text; miss returns no removed', () => {
  const s = [{ text: 'one' }, { name: 'Auth', text: 'two' }]
  expect(removeSpec(s, '1').removed).toEqual({ text: 'one' })
  expect(removeSpec(s, 'auth').removed?.name).toBe('Auth')
  expect(removeSpec(s, 'ONE').specs).toHaveLength(1)
  expect(removeSpec(s, '9').removed).toBeUndefined()
  expect(removeSpec(s, 'zzz').specs).toEqual(s)
})
test('specs: text clamped to 200, trailing [doc] stripped, name colon becomes dash', () => {
  expect(addSpec([], { text: 'a'.repeat(300) })[0].text).toHaveLength(200)
  expect(addSpec([], { text: 'plain [doc]' })).toEqual([{ text: 'plain' }])
  const s = addSpec([], { name: 'A:B', text: 'x' })
  expect(s).toEqual([{ name: 'A -B', text: 'x' }])
  expect(parseSpecs(formatSpecs(s))).toEqual(s)
})

test('specs: checklist board', () => {
  expect(formatChecklist([{ name: 'interface-taste', text: 'x' }, { text: 'fix before commit' }])).toBe('○ 1. interface-taste [doc]\n○ 2. fix before commit')
  expect(formatChecklist([])).toBe('no specs · add with the knowledge spec action')
  expect(formatChecklist([{ text: 'a'.repeat(80) }])).toBe(`○ 1. ${'a'.repeat(59)}…`)
})
