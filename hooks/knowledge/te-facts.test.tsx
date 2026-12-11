import { expect, test } from 'claude-code/testing'
import { factsFor, matchRepo, normRemote } from './te-facts'

test('te-facts: remote forms normalize equal', () => {
  for (const u of ['git@github.com:o/r.git', 'https://github.com/o/r.git', 'ssh://git@github.com/o/r']) expect(normRemote(u)).toBe('github.com/o/r')
})

test('te-facts: matchRepo hits, misses, skips malformed', () => {
  const j = [JSON.stringify({ remote: 'github.com/x/y' }), '{', JSON.stringify({ remote: 'github.com/o/r' })]
  expect(matchRepo('git@github.com:o/r.git', j)).toBe(2)
  expect(matchRepo('git@github.com:o/none.git', j)).toBe(-1)
})

test('te-facts: factsFor maps claims to files, skips non-claims and bad json', () => {
  const j = '{"facts":{"_task":{"iid":"x"},"_vocab":"generic","k":{"claim":"Run tests in hooks/deck-core.ts"}}}'
  expect(factsFor(j, ['hooks/deck-core.ts', 'x.ts'])).toEqual(new Map([['hooks/deck-core.ts', ['Run tests in hooks/deck-core.ts']]]))
  expect(factsFor('nope', ['x.ts']).size).toBe(0)
})

test('te-facts: basename needs a boundary', () => {
  const m = factsFor('{"facts":{"k":{"claim":"Run tests for hooks/deck-agents.ts"}}}', ['hooks/deck-agents.ts', 'hooks/knowledge/agents.ts'])
  expect([...m.keys()]).toEqual(['hooks/deck-agents.ts'])
})

test('te-facts: a match needs an end boundary', () => {
  const f = (c: string) => factsFor(JSON.stringify({ facts: { k: { claim: c } } }), ['hooks/agents.ts']).size
  expect(f('edit hooks/agents.tsx')).toBe(0)
  expect(f('edit hooks/agents.ts.')).toBe(1)
  expect(f('edit hooks/agents.ts, then test')).toBe(1)
})
