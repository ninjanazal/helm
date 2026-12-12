/** Auto skills: the deck's "auto" suggestions (only retro), as a per-turn note telling the model to run them. */

export type SkillSuggestion = { name: string; why: string; auto: boolean }

/** Per session: keys (name|why) of auto suggestions already noted; never re-sent. */
const fired = new Map<string, Set<string>>()

/** Test helper: forget every fired suggestion in every session. */
export function resetAutoSkills(): void {
  fired.clear()
}

/** One line per new auto suggestion; '' when there are none. A suggestion is noted once per session (unless its reason changes). */
export function autoSkillText(s: SkillSuggestion[], session = 'default'): string {
  const seen = fired.get(session) ?? new Set<string>()
  fired.set(session, seen)
  const auto = s.filter(x => x.auto)
  const fresh = auto.filter(x => !seen.has(`${x.name}|${x.why}`))
  for (const x of fresh) seen.add(`${x.name}|${x.why}`)
  if (!fresh.length) return ''
  return ['# Helm auto skills', ...fresh.map(x => (x.name === 'retro' ? 'Run the retro now: call mcp__helm__knowledge with action retro, filling decisions (with why and files), deadEnds and open from this session.' : `Invoke ${x.name} now via the Skill tool: ${x.why}.`))].join('\n')
}
