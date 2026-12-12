import { expect, test } from 'claude-code/testing'
import { cleanTitle, runTitle, titlePrompt } from './title'

test('cleanTitle: first line only, quotes, fences and trailing punctuation removed, capped at 5 words', () => {
  expect(cleanTitle('Fix login session expiry')).toBe('Fix login session expiry')
  expect(cleanTitle('"Fix login session."\nbecause users get logged out')).toBe('Fix login session')
  expect(cleanTitle('```\nSummarized task titles\n```')).toBe('Summarized task titles')
  expect(cleanTitle('**Add dark mode to the settings page now**')).toBe('Add dark mode to the')
  for (const v of ['', '   ', '```\n```', '"..."']) expect(cleanTitle(v)).toBe(undefined)
})

test('titlePrompt: caps the request at 500 characters', () => {
  expect(titlePrompt('x'.repeat(900)).split('Request: ')[1]).toHaveLength(500)
})

test('runTitle: a failing or non-zero call is undefined, a reply is cleaned', async () => {
  const run = (r: unknown) => ({ process: { run: async () => { if (r instanceof Error) throw r; return r } } }) as never
  expect(await runTitle(run(new Error('x')), 'fix grid')).toBe(undefined)
  expect(await runTitle(run({ exitCode: 1, stdout: 'Fix grid' }), 'fix grid')).toBe(undefined)
  expect(await runTitle(run({ exitCode: 0, stdout: '"Fix grid layout."\n' }), 'fix grid')).toBe('Fix grid layout')
})
