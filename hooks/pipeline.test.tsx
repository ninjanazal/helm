import { expect, test } from 'claude-code/testing'
import { pipelineText, trackerFor, trackerReady } from './pipeline'

test('pipeline: routes to mattpocock-skills only, within 800 bytes', async () => {
  const t = pipelineText()
  expect(t).not.toContain('superpowers')
  expect(t.length).toBeLessThanOrEqual(800)
  expect(t).toContain('Design: mattpocock-skills:grilling')
  expect(t).toContain('Never push or open a PR')
  expect(t).toContain('never git commit directly')
  expect(t).toContain('invoke every other skill yourself')
  expect(t).toContain('named skill missing from your list is skipped')
  expect(t).not.toContain('user-only')
  const fake = (files: string[]) => ({ fs: { read: async (p: string) => { if (!files.includes(p)) throw new Error('ENOENT'); return '' } } }) as never
  expect(await trackerReady(fake([]), '/p')).toBe(false)
  expect(await trackerReady(fake(['/p/docs/agents/issue-tracker.md']), '/p')).toBe(true)
  expect(await trackerFor({ session: { cwd: async () => { throw new Error('x') } } } as never)).toBe(false)
})
