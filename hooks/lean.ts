import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/**
 * Lean mode: a short system-prompt section that makes the model write less (answer first, no recap, the smallest
 * complete change) without cutting checks, security or exact payloads. On by default, off when the person says so.
 * The level resolves as: project file .claude/helm/lean, else the stored choice, else 'full'.
 */

export type Level = 'off' | 'lite' | 'full'
export const LEVELS: readonly Level[] = ['off', 'lite', 'full']
export const DEFAULT_LEVEL: Level = 'full'
export const LEAN_FILE = '.claude/helm/lean'
export const LEAN_ID = 'helm:lean'

export const asLevel = (v: unknown): Level | undefined => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return (LEVELS as readonly string[]).includes(s) ? (s as Level) : undefined
}

const RULES = [
  'Answer first, ≤1 line of why. No greeting, "let me", recap.',
  'Smallest change: reuse repo code, no unasked feature, option, dependency.',
  'Keep validation, error handling, security, risky-logic tests; negations and numbers exact.',
  'Code, commands, paths, errors verbatim.',
  'Read narrowly: grep or line range, whole file only if it is the task.',
  'Batch independent tool calls in one turn.',
  'Final report: result, files path:line, check result; no restating the diff or plan, no unrequested summaries.',
  'One closing line only if something skipped, unchecked, risky.',
]

/** The section text for a level, or undefined when lean is off. */
export function leanText(level: Level): string | undefined {
  if (level === 'off') return undefined
  const rules = level === 'lite' ? RULES.slice(0, 3) : RULES
  return ['# Lean mode', ...rules.map(r => `- ${r}`),
    'Off: "stop lean", "normal mode" or /helm:lean off.'].join('\n')
}

const storeKey = 'lean'

export async function readLevel($: EngineInterface): Promise<Level> {
  try {
    const root = await projectRoot($)
    const f = asLevel(await $.fs.read(`${root}/${LEAN_FILE}`).catch(() => undefined))
    if (f) return f
  } catch { /* fall through */ }
  try { return asLevel(await $.store.get(storeKey)) ?? DEFAULT_LEVEL } catch { return DEFAULT_LEVEL }
}

/** The /helm:lean action: report, or set the stored level. */
export async function leanSet($: EngineInterface, arg: unknown): Promise<string> {
  const want = asLevel(arg)
  const cur = await readLevel($)
  if (!want) return `Lean is ${cur}. Use on, off, lite or full.`
  await $.store.set(storeKey, want)
  return `Lean ${want === 'off' ? 'off' : `on (${want})`}. Applies from the next session, /clear or compaction (the system prompt is cached).`
}
