import { expect, test } from 'claude-code/testing'
import { leanText } from './lean'
import { workloadText } from './workload'
import { testingText } from './testing'
import { advisorText } from './advisor'
import { calmText } from './calm'

// Bytes of the four injected sections at their largest level, measured before the shortening (772 + 1623 + 305 + 767).
const BASELINE = 3467
const BUDGET = 2900 // new total (2879) rounded up to the next 100
const bytes = (s?: string) => new TextEncoder().encode(s ?? '').length
const sizes = () => ({
  lean: bytes(leanText('full')),
  workload: bytes(workloadText('always', true)),
  testing: Math.max(...(['off', 'light', 'thorough'] as const).map(l => bytes(testingText(l)))),
  advisor: bytes(advisorText('high')),
})

test('sections: the largest level of each fits the budget and is at most 85% of the baseline', () => {
  const s = sizes()
  const total = s.lean + s.workload + s.testing + s.advisor
  expect(total).toBeLessThanOrEqual(BUDGET)
  expect(total).toBeLessThanOrEqual(0.85 * BASELINE)
})

test('sections: calm fits its own 700-byte cap', () => {
  expect(bytes(calmText('on'))).toBeLessThanOrEqual(700)
})
