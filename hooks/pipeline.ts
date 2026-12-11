import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/** Pipeline: a system-prompt section routing the workflow to mattpocock-skills. */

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

/** The section text. */
export function pipelineText(): string {
  return ['# Pipeline',
    `- Design: ${SKILL.grilling}.`,
    '- Plan: the /helm:prompt contract (plus Claude Code plan mode).',
    `- Build: Workload units, ${SKILL.tdd} per slice.`,
    `- Bug or failing test: ${SKILL.diagnose}.`,
    '- Before done: run the <acceptance> checks and the repo checks (make check or similar); evidence before claims.',
    `- Review: ${SKILL.review}; always the qualified name, never bare \`code-review\`.`,
    `- Ship: ${SKILL.commit}, then ${SKILL.pr} for the PR body. Never push or open a PR; hand over the body.`,
    `- Commits: host only, via ${SKILL.commit}; never git commit directly, never sub agents.`,
    '- Only helm:* skills are run by the person; invoke every other skill yourself.',
    '- Fallback: a named skill missing from your list is skipped.'].join('\n')
}

/** True when the project root has the issue tracker set up. */
export async function trackerFor($: EngineInterface): Promise<boolean> {
  return trackerReady($, await projectRoot($))
}

/** The section for this session. */
export async function pipelineSection($: EngineInterface): Promise<string> {
  return pipelineText()
}
