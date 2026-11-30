import { expect, test } from 'claude-code/testing'
import { LEAN_ID } from './lean'
import { TESTING_ID } from './testing'

// Every helm section reads through engine calls it already catches, so a failing engine call can not make a
// section reject; the `.catch(() => '')` per section in register.tsx guards a bug inside a section, which tests can not reach.
test('prompt.compose: failing engine reads do not drop the other sections', async ($, on) => {
  on('prompt.compose', (_, e) => ({ sections: (e as { sections: unknown[] }).sections }) as never)
  on('session.cwd', () => ({ value: '/proj' }) as never)
  on('fs.read', () => { throw new Error('boom') })
  on('store.get', (_, e) => {
    if ((e as { key: string }).key === 'workload') throw new Error('boom')
    return { value: undefined }
  })
  const r = await $.prompt.compose({ promptModel: 'opus-5-5', outputStyle: null, tools: [], traits: [], surfaces: [], sections: [] } as never)
  const ids = (r as { sections: { id: string }[] }).sections.map(s => s.id)
  expect(ids).toContain(LEAN_ID)
  expect(ids).toContain(TESTING_ID)
})
