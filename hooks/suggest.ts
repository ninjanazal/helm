import { SKILL } from './pipeline'
import type { DeckData, FeedItem } from './deck-core'
import type { SkillSuggestion } from './autoskill'

/** Only helm:* skills are run by the person; every other suggested skill is invoked by the model (auto). */
const isAuto = (name: string) => !name.startsWith('helm:')

/** Skills that fit what the session is doing now, in priority order, at most 3. Used skills are skipped. */
export function suggestSkills(d: DeckData, now: number): SkillSuggestion[] {
  const t0 = d.taskAt ?? -Infinity
  const latest = (k: FeedItem['kind']) => d.feed.filter(f => f.kind === k && f.at >= t0).reduce<FeedItem | undefined>((a, f) => (!a || f.at >= a.at ? f : a), undefined)
  const test = latest('test'), edit = latest('edit')
  const since = d.cur?.at ?? now - 600_000
  const used = new Set((d.skills ?? []).filter(s => now - s.at < 600_000).map(s => s.name))
  const run = d.skills?.at(-1)
  if (run && d.running && run.at >= (d.skillsSince ?? Infinity)) used.add(run.name)
  const reviewed = d.skills?.some(s => s.name === SKILL.review && s.at > (edit?.at ?? t0))
  const checksPass = test?.tone === 'good' && (d.changes?.files ?? 0) > 0
  const committed = d.feed.some(f => f.kind === 'run' && f.at >= t0 && f.note === 'commit')
  const ctxPct = d.ctx ? (d.ctx.percent ?? (d.ctx.tokens ? (100 * d.ctx.tokens) / d.ctx.window : 0)) : 0
  const cands: [boolean, string, string][] = [
    [test?.tone === 'bad', SKILL.diagnose, 'tests failing'],
    [d.feed.filter(f => f.kind === 'run' && f.note === 'exit≠0' && f.at >= since && f.at >= t0).length >= 2, SKILL.diagnose, 'commands failing'],
    [ctxPct >= 80, SKILL.handoff, 'context near full'],
    [!!edit && (!test || edit.at > test.at), SKILL.verify, 'edited, not verified'],
    [checksPass && !reviewed, SKILL.review, 'checks pass, unreviewed'],
    [checksPass && !!reviewed, SKILL.commit, 'checks pass, uncommitted'],
    [!!d.task && !edit && !(d.skills ?? []).some(s => s.at >= t0), SKILL.grilling, 'new task, not grilled'],
    [d.testing !== 'off' && !!edit && !test, SKILL.tdd, 'building, no test yet'],
    [committed, SKILL.pr, 'committed, no PR body'],
    [ctxPct >= 80, 'retro', 'context near full'],
    [committed && test?.tone === 'good', 'retro', 'commit landed, checks pass'],
  ]
  const out: SkillSuggestion[] = []
  const anchor = Math.max(edit?.at ?? -Infinity, test?.at ?? -Infinity, t0)
  for (const [ok, name, why] of cands) {
    const ranSince = isAuto(name) && (d.skills ?? []).some(s => s.name === name && s.at >= anchor)
    if (ok && !used.has(name) && !ranSince && !out.some(o => o.name === name)) out.push({ name, why, auto: isAuto(name) })
    if (out.length === 3) break
  }
  return out
}
