import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'
import { readLevel as readLean } from './lean'

/**
 * Workload: a short system-prompt section that tells the host when to hand work to cheaper-model sub agents.
 * off: the host does everything. sometimes: only mechanical or independent units. always: the host plans and
 * reviews, sub agents implement. The mode resolves as: project file .claude/helm/workload, else the stored
 * choice, else 'always'.
 */

export type Mode = 'off' | 'sometimes' | 'always'
export const MODES: readonly Mode[] = ['off', 'sometimes', 'always']
export const DEFAULT_MODE: Mode = 'always'
export const WORKLOAD_FILE = '.claude/helm/workload'
export const WORKLOAD_ID = 'helm:workload'

export const asMode = (v: unknown): Mode | undefined => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return (MODES as readonly string[]).includes(s) ? (s as Mode) : undefined
}

const LEAN_LINE = 'Lean: answer first, no recap, smallest complete change, keep checks and exact code, one line on anything skipped.'

/** The section text for a mode, or undefined when workload is off. `lean` adds the lean line to the unit brief. */
export function workloadText(mode: Mode, lean = true): string | undefined {
  if (mode === 'off') return undefined
  const when = mode === 'always'
    ? 'Delegate every implementation, exploration, test and doc unit: one Agent-tool agent per unit; edit no files yourself except to fix a unit that failed its check twice. Keep planning, decisions, review, final verification.'
    : 'Delegate a unit only when a lighter model or lower effort is clearly cheaper and it can be briefed exactly; otherwise do it inline.'
  const model = 'Set `model` and `effort` on each Agent call, relative to you: models haiku < sonnet < opus, effort low < medium < high < xhigh < max. Never above the host on either; at least one strictly lower. Edits from an exact spec: haiku or sonnet, low; only judgement units go higher, under the host. If nothing is cheaper (haiku, low), do it inline.'
  const bulk = 'Bulk reads, searches and log digging go to a haiku, low agent that returns ≤5 lines with path:lines; you do only single greps and narrow reads.'
  const brief = `Brief each unit with ONLY its goal, files, the exact change and a check command it runs itself, reporting pass/fail${lean ? `; start with "${LEAN_LINE}"` : ''}.`
  const rules = [
    when,
    ...(mode === 'always' ? [bulk] : []),
    'The plan lists model and effort per unit; the person approves it before dispatch.',
    model,
    brief,
    'No runnable check: tighten the brief first.',
    'Units never share a file; independent units run in parallel.',
    'Review each result by its diff and check output, not its transcript. A unit failing twice comes back to you. Advisor: on the plan and before done, never per unit.',
  ]
  return ['# Workload', ...rules.map(r => `- ${r}`), 'The person can say "stop delegating" to turn this off.'].join('\n')
}

const storeKey = 'workload'

export async function readMode($: EngineInterface): Promise<Mode> {
  try {
    const root = await projectRoot($)
    const f = asMode(await $.fs.read(`${root}/${WORKLOAD_FILE}`).catch(() => undefined))
    if (f) return f
  } catch { /* fall through */ }
  try { return asMode(await $.store.get(storeKey)) ?? DEFAULT_MODE } catch { return DEFAULT_MODE }
}

/** The section for this session: mode and lean level resolved, or undefined. */
export async function workloadSection($: EngineInterface): Promise<string | undefined> {
  return workloadText(await readMode($), (await readLean($)) !== 'off')
}

/** The /helm:workload action: report, or set the stored mode. */
export async function workloadSet($: EngineInterface, arg: unknown): Promise<string> {
  const want = asMode(arg)
  const cur = await readMode($)
  if (!want) return `Workload is ${cur}. Use off, sometimes or always.`
  await $.store.set(storeKey, want)
  return `Workload ${want}. Applies from the next session, /clear or compaction (the system prompt is cached).`
}
