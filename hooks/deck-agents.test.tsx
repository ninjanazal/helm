import { expect, test } from 'claude-code/testing'
import { createdRows } from './deck-agents'
import type { Line } from './deck-core'
import type { DeckAgent } from '../types'
import type { AgentCard } from './knowledge/agents'

const worker = (type: string, x: object = {}): DeckAgent => ({ id: type, task: 't', type, tokens: 0, steps: 0, startedAt: 0, ...x })
const card = (name: string, x: object = {}): AgentCard => ({ name, model: 'haiku', effort: 'low', owns: ['hooks/deck-core.ts'], ...x })
const text = (l: Line) => l.map(s => s.t).join('')
const cells = (l: Line) => [...text(l)].length

test('createdRows: the mark shows running, finished and unused', () => {
  const cards = [card('a'), card('b'), card('c')]
  const workers = [worker('a'), worker('b', { endedAt: 5 })]
  const rows = createdRows(cards, workers, 80, 10)
  expect(rows.map(r => r[0]!.t)).toEqual(['▸', '✔', '○'])
  expect(rows[0]![0]!.c).toBe('claude')
  expect(rows[1]![0]!.c).toBe('success')
  expect(rows[2]![0]!.c).toBe('subtle')
})

test('createdRows: rows fit the width, dropping owned files and model before clipping the name', () => {
  const long = card('a-very-long-agent-name-for-testing', { owns: ['src/some/deeply/nested/path/to/a/file.ts', 'other.ts'] })
  for (const w of [24, 40, 80]) {
    for (const r of createdRows([long], [], w, 4)) expect(cells(r) <= w).toBe(true)
  }
  expect(text(createdRows([long], [], 120, 4)[0]!)).toBe('○ ◇ a-very-long-agent-name-for-testing · haiku·low · src/some/deeply/nested/path/to/a/file.ts +1')
  expect(text(createdRows([long], [], 80, 4)[0]!)).toBe('○ ◇ a-very-long-agent-name-for-testing · haiku·low')
  expect(text(createdRows([long], [], 40, 4)[0]!)).toBe('○ ◇ a-very-long-agent-name-for-testing')
  expect(text(createdRows([long], [], 24, 4)[0]!)).toBe('○ ◇ a-very-long-agent-n…')
})

test('createdRows: the cap shows max rows and a +N more remainder', () => {
  const cards = [card('a'), card('b'), card('c'), card('d'), card('e')]
  const rows = createdRows(cards, [], 80, 4)
  expect(rows.length).toBe(4)
  expect(text(rows[3]!)).toBe('+2 more')
  expect(rows[3]![0]!.d).toBe(true)
  expect(createdRows(cards, [], 80, 0)).toEqual([])
  expect(createdRows([], [], 80, 4)).toEqual([])
})

test('createdRows: a card with no model and no owns renders just mark and name', () => {
  const rows = createdRows([{ name: 'bare', owns: [] }], [], 80, 4)
  expect(text(rows[0]!)).toBe('○ ◇ bare')
})

test('createdRows: a card icon replaces the default and rows fit the width', () => {
  const c = card('a-very-long-agent-name-for-testing', { icon: '◆' })
  expect(text(createdRows([c], [], 80, 4)[0]!).startsWith('○ ◆ ')).toBe(true)
  for (const w of [24, 40, 80]) for (const r of createdRows([c], [], w, 4)) expect(cells(r) <= w).toBe(true)
})
