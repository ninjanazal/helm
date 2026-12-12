import { expect, test } from 'claude-code/testing'
import { leanText } from './lean'
import { testingText } from './testing'
import { calmText } from './calm'
import { pipelineText } from './pipeline'

// helm's standing sections at their largest level: lean full, testing (largest), calm on, the rules section.
// Measured 1359 bytes after workload and advisor were removed and the pipeline cut to three rules (2026-12-12).
// The knowledge section has its own 600-byte cap (hooks/knowledge.test.tsx).
const BUDGET = 1380
const bytes = (s?: string) => new TextEncoder().encode(s ?? '').length

test('sections: lean, testing, calm and rules together fit the budget', () => {
  const total = bytes(leanText('full'))
    + Math.max(...(['off', 'light', 'thorough'] as const).map(l => bytes(testingText(l))))
    + bytes(calmText('on'))
    + bytes(pipelineText())
  expect(total).toBeLessThanOrEqual(BUDGET)
})

test('sections: calm fits its own 700-byte cap', () => {
  expect(bytes(calmText('on'))).toBeLessThanOrEqual(700)
})
