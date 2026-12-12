import { expect, test } from 'claude-code/testing'
import { pipelineText, trackerFor, trackerReady } from './pipeline'

test('pipeline: three rules (check, commit, push), no skill routing, within 300 bytes', async () => {
  const t = pipelineText()
  expect(t.length).toBeLessThanOrEqual(300)
  expect(t).toContain('make check')
  expect(t).toContain('helm:commit')
  expect(t).toContain('push')
  expect(t).not.toContain('mattpocock-skills')
  expect(t).not.toMatch(/MUST|IMPORTANT/)
  const fake = (files: string[]) => ({ fs: { read: async (p: string) => { if (!files.includes(p)) throw new Error('ENOENT'); return '' } } }) as never
  expect(await trackerReady(fake([]), '/p')).toBe(false)
  expect(await trackerReady(fake(['/p/docs/agents/issue-tracker.md']), '/p')).toBe(true)
  expect(await trackerFor({ session: { cwd: async () => { throw new Error('x') } } } as never)).toBe(false)
})
