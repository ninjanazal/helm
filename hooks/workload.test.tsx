import { expect, test } from 'claude-code/testing'
import { DEFAULT_MODE, asMode, readMode, workloadText } from './workload'

test('workload: modes parse, off has no text, always differs from sometimes, haiku and sonnet are named', () => {
  expect(asMode(' Always\n')).toBe('always')
  expect(asMode('on')).toBe(undefined)
  expect(asMode(undefined)).toBe(undefined)
  expect(workloadText('off')).toBe(undefined)
  expect(workloadText('always')).not.toBe(workloadText('sometimes'))
  expect(workloadText('sometimes')).toContain('haiku')
  expect(workloadText('sometimes')).toContain('sonnet')
  expect(workloadText('always')).toContain('multi-file or ≥3 independent steps')
  expect(workloadText('always', false)).not.toContain('Lean:')
  expect(workloadText('always', true)).toContain('Lean:')
  for (const m of ['always', 'sometimes'] as const) {
    for (const w of ['model', 'approve', 'haiku', 'sonnet']) expect(workloadText(m)).toContain(w)
  }
  for (const m of ['always', 'sometimes'] as const) {
    expect(workloadText(m)).toContain('never above the host')
    expect(workloadText(m)).not.toContain('sonnet (effort medium)')
  }
  expect(workloadText('sometimes')).toContain('cheaper')
  expect(workloadText('always')).not.toContain('do the unit yourself')
  expect(workloadText('always')).not.toContain('after the plan is settled')
})

test('workload: always names the review and bulk-read rules, sometimes does not, and the default is always', async () => {
  expect(workloadText('always')).toContain('diff and check output')
  expect(workloadText('always')).toContain('Bulk reads')
  expect(workloadText('always')).toContain('never per unit')
  expect(workloadText('sometimes')).not.toContain('Bulk reads')
  const $ = {
    fs: { read: () => Promise.reject(new Error('no file')) },
    store: { get: async () => undefined },
  } as never
  expect(await readMode($)).toBe('always')
  expect(DEFAULT_MODE).toBe('always')
})
