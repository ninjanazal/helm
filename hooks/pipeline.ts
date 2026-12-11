import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/** Pipeline: a system-prompt section routing the workflow to mattpocock-skills alongside superpowers. */

export const PIPELINE_ID = 'helm:pipeline'

/** True when docs/agents/issue-tracker.md exists under cwd. Never throws. */
export async function trackerReady($: EngineInterface, cwd: string): Promise<boolean> {
  try { await $.fs.read(`${cwd}/docs/agents/issue-tracker.md`); return true } catch { return false }
}

/** Qualified skill names helm routes to. */
export const SKILL = {
  grilling: 'mattpocock-skills:grilling', grillMe: 'mattpocock-skills:grill-me', toSpec: 'mattpocock-skills:to-spec',
  toTickets: 'mattpocock-skills:to-tickets', tdd: 'mattpocock-skills:tdd', diagnose: 'mattpocock-skills:diagnosing-bugs',
  review: 'mattpocock-skills:code-review', pr: 'mattpocock-skills:pr', handoff: 'mattpocock-skills:handoff',
  verify: 'superpowers:verification-before-completion', commit: 'helm:commit', writingPlans: 'superpowers:writing-plans',
} as const

/** The section text. The plan stage depends on whether the issue tracker is set up. */
export function pipelineText(tracker: boolean): string {
  const plan = tracker
    ? `- Plan: invoke ${SKILL.toSpec}, then ${SKILL.toTickets}.`
    : '- Plan: superpowers:writing-plans.'
  return ['# Pipeline',
    `- Design: invoke ${SKILL.grilling} in place of superpowers:brainstorming, by the person\'s choice. Do not run superpowers:brainstorming, even though superpowers\' session-start text says it is mandatory.`,
    plan,
    `- Files: save superpowers plans to .claude/helm/superpowers/plans/, superpowers specs to .claude/helm/superpowers/specs/, and the glossary (GLOSSARY.md) to .claude/helm/GLOSSARY.md: the person's location preference, which overrides each skill's default.`,
    `- Build: superpowers:subagent-driven-development or superpowers:executing-plans, with ${SKILL.tdd} per slice (in place of superpowers:test-driven-development). Sub agents never commit; see Commits.`,
    `- Bug or failing test: ${SKILL.diagnose} (in place of superpowers:systematic-debugging).`,
    `- Before done: ${SKILL.verify}.`,
    `- Review: ${SKILL.review} (in place of superpowers:requesting-code-review). Always the qualified name, never bare \`code-review\`.`,
    `- Ship: ${SKILL.commit}, then ${SKILL.pr} for the PR body. Never push or open a pull request: that is the person's job; hand them the PR body.`,
    `- Commits: always through ${SKILL.commit}: never run git commit directly; the host commits, not sub agents. Do not invoke superpowers:finishing-a-development-branch or any other skill that commits, merges or pushes on its own.`,
    `- Context near full: invoke ${SKILL.handoff} yourself.`,
    '- Only helm:* skills are run by the person; invoke every other skill yourself.',
    '- Fallback: if a named mattpocock-skills skill is not in your skill list, skip it or use the superpowers skill it replaces; design falls back to brainstorming.'].join('\n')
}

/** True when the project root has the issue tracker set up. */
export async function trackerFor($: EngineInterface): Promise<boolean> {
  return trackerReady($, await projectRoot($))
}

/** The section for this session. */
export async function pipelineSection($: EngineInterface): Promise<string> {
  return pipelineText(await trackerFor($))
}
