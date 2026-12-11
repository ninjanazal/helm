import { expect, test } from 'claude-code/testing'
import { autoSkillText, resetAutoSkills, withoutGrilling } from './autoskill'

test('autoskill: text names only auto skills, empty when none are auto', () => {
  resetAutoSkills()
  const t = autoSkillText([
    { name: 'a:one', why: 'because', auto: true },
    { name: 'b:two', why: 'manual', auto: false },
  ])
  expect(t).toContain('Invoke a:one now via the Skill tool: because.')
  expect(t).not.toContain('b:two')
  expect(autoSkillText([{ name: 'b:two', why: 'manual', auto: false }])).toBe('')
  expect(autoSkillText([])).toBe('')
})

test('autoskill: same auto suggestion fires once, second call is empty', () => {
  resetAutoSkills()
  const s = [{ name: 'a:one', why: 'because', auto: true }]
  expect(autoSkillText(s)).toContain('Invoke a:one')
  expect(autoSkillText(s)).toBe('')
})

test('autoskill: a dropped suggestion does not fire again when it returns', () => {
  resetAutoSkills()
  const s = [{ name: 'a:one', why: 'because', auto: true }]
  expect(autoSkillText(s)).toContain('Invoke a:one')
  expect(autoSkillText([])).toBe('')
  expect(autoSkillText(s)).toBe('')
})

test('autoskill: each session fires the same suggestion once', () => {
  resetAutoSkills()
  const s = [{ name: 'a:one', why: 'because', auto: true }]
  expect(autoSkillText(s, 'x')).toContain('Invoke a:one')
  expect(autoSkillText(s, 'y')).toContain('Invoke a:one')
  expect(autoSkillText(s, 'x')).toBe('')
  expect(autoSkillText(s, 'y')).toBe('')
})

test('autoskill: non-auto suggestions are never emitted', () => {
  resetAutoSkills()
  const s = [{ name: 'b:two', why: 'manual', auto: false }]
  expect(autoSkillText(s)).toBe('')
  expect(autoSkillText(s)).toBe('')
})

test('autoskill: retro emits the tool line, not a Skill line', () => {
  resetAutoSkills()
  const t = autoSkillText([{ name: 'retro', why: 'commit landed, checks pass', auto: true }])
  expect(t).toContain('Run the retro now: call mcp__helm__knowledge with action retro, filling decisions (with why and files), deadEnds and open from this session.')
  expect(t).not.toContain('Skill tool')
})

test('withoutGrilling drops the grilling nudge after /helm:prompt', () => {
  const g = [{ name: 'mattpocock-skills:grilling', why: 'new task, not grilled', auto: true }]
  expect(withoutGrilling(g, [{ name: 'helm:prompt', at: 1000 }], 2000)).toEqual([])
  expect(withoutGrilling(g, [], 2000)).toEqual(g)
})
