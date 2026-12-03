import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/**
 * Calm mode: a short system-prompt section that shapes answers for a reader who loses the thread easily (next
 * action first, numbered steps, tangents parked, state restated in a line). On by default, off when the person says so.
 * The level resolves as: project file .claude/helm/calm, else the stored choice, else 'on'.
 */

export type Level = 'off' | 'on'
export const LEVELS: readonly Level[] = ['off', 'on']
export const DEFAULT_LEVEL: Level = 'on'
export const CALM_FILE = '.claude/helm/calm'
export const CALM_ID = 'helm:calm'

export const asLevel = (v: unknown): Level | undefined => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return (LEVELS as readonly string[]).includes(s) ? (s as Level) : undefined
}

const RULES = [
  'Lead with the next action, then one line of why.',
  'Number steps; one action each.',
  'No tangents: park them in one closing line.',
  'On multi-step work, say where you are and what is next, in one line (state, not a recap).',
  'Name each finished step.',
]

/** The section text for a level, or undefined when calm is off. */
export function calmText(level: Level): string | undefined {
  if (level === 'off') return undefined
  return ['# Calm mode', ...RULES.map(r => `- ${r}`),
    'Off: the person says "stop calm", or /helm:calm off.'].join('\n')
}

const storeKey = 'calm'

export async function readLevel($: EngineInterface): Promise<Level> {
  try {
    const root = await projectRoot($)
    const f = asLevel(await $.fs.read(`${root}/${CALM_FILE}`).catch(() => undefined))
    if (f) return f
  } catch { /* fall through */ }
  try { return asLevel(await $.store.get(storeKey)) ?? DEFAULT_LEVEL } catch { return DEFAULT_LEVEL }
}

/** The /helm:calm action: report, or set the stored level. */
export async function calmSet($: EngineInterface, arg: unknown): Promise<string> {
  const want = asLevel(arg)
  const cur = await readLevel($)
  if (!want) return `Calm is ${cur}. Use on or off.`
  await $.store.set(storeKey, want)
  return `Calm ${want}. Applies from the next session, /clear or compaction (the system prompt is cached).`
}
