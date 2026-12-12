import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/** Pipeline: helm's short rules section, plus the skill names the deck's suggestions use. */

export const PIPELINE_ID = 'helm:pipeline'

/** True when docs/agents/issue-tracker.md exists under cwd. Never throws. */
export async function trackerReady($: EngineInterface, cwd: string): Promise<boolean> {
  try { await $.fs.read(`${cwd}/docs/agents/issue-tracker.md`); return true } catch { return false }
}

/** Qualified skill names helm routes to. */
export const SKILL = {
  grilling: 'mattpocock-skills:grilling', grillMe: 'mattpocock-skills:grill-me', toSpec: 'mattpocock-skills:to-spec',
  toTickets: 'mattpocock-skills:to-tickets', tdd: 'mattpocock-skills:tdd', diagnose: 'mattpocock-skills:diagnosing-bugs',
  review: 'mattpocock-skills:code-review', pr: 'mattpocock-skills:pr',
  commit: 'helm:commit',
} as const

/** The section text: only the rules a skill description can not carry. Skills route themselves. */
export function pipelineText(): string {
  return ['# Rules',
    '- Before saying done, run the task\'s check (make check or similar) and show its output.',
    `- Commits go through ${SKILL.commit}, which the person runs; sub agents do not commit.`,
    '- Do not push or open a PR; hand over the PR body.'].join('\n')
}

/** True when the project root has the issue tracker set up. */
export async function trackerFor($: EngineInterface): Promise<boolean> {
  return trackerReady($, await projectRoot($))
}

/** The section for this session. */
export async function pipelineSection($: EngineInterface): Promise<string> {
  return pipelineText()
}
