import { expect, test } from 'claude-code/testing'
import { detectCheck, getTask, setTask } from './task'
import type { Io } from './task'

function memIo(files: Record<string, string> = {}) {
  const io: Io = {
    read: async p => (p in files ? files[p] : Promise.reject(new Error('ENOENT'))),
    write: async (p, t) => { files[p] = t },
  }
  return { io, files }
}

test('task file: set writes goal and prompt, get reads it back', async () => {
  const { io, files } = memIo()
  expect(await getTask(io, '/p')).toBe(undefined)
  await setTask(io, '/p', 'Full prompt.', 'Add a flag')
  expect(files['/p/.claude/helm/task.md']).toBe('# Add a flag\n\nFull prompt.\n')
  expect(await getTask(io, '/p')).toBe('# Add a flag\n\nFull prompt.\n')
})

test('task file: a multi-line goal is folded to one line, an empty file reads as no task', async () => {
  const { io, files } = memIo({ '/p/.claude/helm/task.md': '  \n' })
  expect(await getTask(io, '/p')).toBe(undefined)
  await setTask(io, '/p', '  Do it.  ', 'Fix\n  the bug')
  expect(files['/p/.claude/helm/task.md']).toBe('# Fix the bug\n\nDo it.\n')
})

test('task file: a detected check is written as a Check line, unless the prompt already names it', async () => {
  const { io, files } = memIo()
  await setTask(io, '/p', 'Do it.', 'Goal', 'make check')
  expect(files['/p/.claude/helm/task.md']).toBe('# Goal\n\nDo it.\n\nCheck: make check\n')
  await setTask(io, '/p', 'Do it, then run make check.', 'Goal', 'make check')
  expect(files['/p/.claude/helm/task.md']).toBe('# Goal\n\nDo it, then run make check.\n')
})

test('detectCheck: Makefile check, then test; package.json test; cargo, go, pytest; none', async () => {
  const at = (f: Record<string, string>) => detectCheck(memIo(f).io, '/p')
  expect(await at({ '/p/Makefile': 'all:\n\techo\ncheck: lint\n\tgo\ntest:\n' })).toBe('make check')
  expect(await at({ '/p/Makefile': '.PHONY: help setup check\nhelp setup check:\n\tsh x\n' })).toBe('make check')
  expect(await at({ '/p/Makefile': 'test:\n\tx\n' })).toBe('make test')
  expect(await at({ '/p/package.json': JSON.stringify({ scripts: { test: 'vitest' } }) })).toBe('npm test')
  expect(await at({ '/p/package.json': '{ broken' })).toBe(undefined)
  expect(await at({ '/p/Cargo.toml': '[package]' })).toBe('cargo test')
  expect(await at({ '/p/go.mod': 'module x' })).toBe('go test ./...')
  expect(await at({ '/p/pyproject.toml': '[project]' })).toBe('pytest')
  expect(await at({})).toBe(undefined)
})
