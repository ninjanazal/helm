import { expect, test } from 'claude-code/testing'
import { extract, family } from './extract'

test('extract: ts', () => {
  const r = extract('a.ts', "import { x } from './b'\nexport function foo() {}\nclass Bar {}")
  expect(r.symbols).toContainEqual({ name: 'foo', kind: 'function', line: 2 })
  expect(r.symbols).toContainEqual({ name: 'Bar', kind: 'class', line: 3 })
  expect(r.imports).toEqual(['./b'])
})

test('extract: python', () => {
  const r = extract('a.py', 'from .c import d\ndef run():')
  expect(r.imports).toEqual(['.c'])
  expect(r.symbols).toContainEqual({ name: 'run', kind: 'function', line: 2 })
})

test('extract: go', () => {
  const r = extract('a.go', 'import "fmt"\nfunc Main()')
  expect(r.imports).toEqual(['fmt'])
  expect(r.symbols).toContainEqual({ name: 'Main', kind: 'function', line: 2 })
})

test('extract: rust', () => {
  const r = extract('a.rs', 'use crate::x;\nfn go()')
  expect(r.imports).toEqual(['crate::x'])
  expect(r.symbols).toContainEqual({ name: 'go', kind: 'function', line: 2 })
})

test('extract: shell', () => {
  const r = extract('a.sh', '. ./lib.sh\nbuild() {')
  expect(r.imports).toEqual(['./lib.sh'])
  expect(r.symbols).toContainEqual({ name: 'build', kind: 'function', line: 2 })
})

test('extract: markdown', () => {
  const r = extract('a.md', '# Title\n## Sub')
  expect(r.symbols).toEqual([
    { name: 'Title', kind: 'heading', line: 1 },
    { name: 'Sub', kind: 'heading', line: 2 },
  ])
})

test('extract: unknown', () => {
  expect(extract('a.xyz', 'foo')).toEqual({ symbols: [], imports: [] })
  expect(family('a.xyz')).toBeUndefined()
  expect(family('a.ts')).toBe('c-like')
})
