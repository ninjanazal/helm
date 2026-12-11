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
    ? 'Delegate per unit only if work is multi-file or ≥3 independent steps; single-file or one-check edits, explanations, reads stay inline. A unit failing twice returns to you; else edit nothing yourself.'
    : 'Delegate a unit only if a lighter model or lower effort is clearly cheaper and it can be briefed exactly; else inline.'
  const model = 'Set `model`, `effort` per Agent (haiku<sonnet<opus; low<medium<high<xhigh<max): never above the host, at least one strictly lower. Exact-spec edits: haiku/sonnet, low.'
  const bulk = 'Bulk reads/searches/logs: haiku, low, ≤5 lines with path:lines; you grep singly.'
  const brief = `Brief: goal, files, exact change, check command, pass/fail${lean ? `; start with "${LEAN_LINE}"` : ''}.`
  const rules = [
    when,
    ...(mode === 'always' ? [bulk] : []),
    model,
    brief,
    'Plan lists model/effort per unit; person approves. Units never share a file; independents run parallel. Review diff and check output, not transcript. Advisor: on plan and before done, never per unit.',
  ]
  return ['# Workload', ...rules.map(r => `- ${r}`), '"stop delegating" turns this off.'].join('\n')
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
