import { helmIsOn, liveSync, deckData, deckMeasure, deckMigrated, deckPrompt, deckStart, deckStep, deckTool, deckTurnDone, registerDeck } from './deck'
import type { Register } from 'claude-code'
import { leanText, readLevel, LEAN_ID } from './lean'
import { calmText, readLevel as readCalm, CALM_ID } from './calm'
import { PIPELINE_ID, pipelineSection } from './pipeline'
import { TESTING_ID, testingSection } from './testing'
import { KNOWLEDGE_ID, knowledgeSection, knowledgeSessionEnd, knowledgeSessionStart, refreshKnowledgeGraph } from './knowledge'
import { TABLES_ID, tablesSection } from './tables'
import { autoSkillText } from './autoskill'
import { suggestSkills, type DeckData } from './deck-core'
import { handleHelmTool, registerHelmTools, toolArgs } from './tools'
import { engineMigrateIo, migrateToHelm } from './migrate'
import { liveAfterBash, liveContext, liveEnd, liveGuard } from './live'
import { projectRoot } from './root'
import { HERDR_ID, herdrSection } from './herdr'

const HELM_SECTIONS = new Set([LEAN_ID, CALM_ID, TESTING_ID, PIPELINE_ID, KNOWLEDGE_ID, TABLES_ID, HERDR_ID])

export const FALLBACK_HEADER = 'helm standing instructions (prompt.compose was skipped):'

/** composeSeen: prompt.compose ran this session. sentAtCompactions: the compaction count when the fallback was last sent. composeSeen is never cleared in-process: compose may run only once, so a reset could resend on a working setup. */
let fallback: { composeSeen?: boolean; sentAtCompactions?: number } = {}
export function resetPromptFallback() { fallback = {} }

type Ctx = Parameters<typeof pipelineSection>[0]

const safe = (run: () => Promise<string | undefined>) => Promise.resolve().then(run).catch(() => '')

/** helm's standing sections in compose order; empty or failing ones are omitted. One row per section. */
export async function helmSections($: Ctx): Promise<{ id: string; text: string }[]> {
  const table: [string, () => Promise<string | undefined>][] = [
    [LEAN_ID, async () => leanText(await readLevel($))],
    [CALM_ID, async () => calmText(await readCalm($))],
    [TESTING_ID, () => testingSection($)],
    [PIPELINE_ID, () => pipelineSection($)],
    [KNOWLEDGE_ID, () => knowledgeSection($)],
    [TABLES_ID, () => tablesSection($)],
    [HERDR_ID, () => herdrSection($)],
  ]
  const texts = await Promise.all(table.map(([, run]) => safe(run)))
  return table.map(([id], i) => ({ id, text: texts[i] ?? '' })).filter(s => s.text)
}

/**
 * The sections as submit context, when prompt.compose never ran and a turn has finished; '' otherwise.
 * If compose starts working after a fallback was sent, the sections already in the transcript can not be removed: accepted (rare).
 */
async function fallbackText($: Ctx, d: Pick<DeckData, 'turns' | 'compactions'>): Promise<string> {
  if (fallback.composeSeen) return ''
  // only after a finished turn: compose vs submit order is unverified, so turn 1 never risks a duplicate when compose works
  if (d.turns < 1 || (fallback.sentAtCompactions !== undefined && d.compactions === fallback.sentAtCompactions)) return ''
  const sections = await helmSections($)
  fallback.sentAtCompactions = d.compactions
  return sections.length ? FALLBACK_HEADER + '\n\n' + sections.map(s => s.text).join('\n\n') : ''
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined

/** Rebuild the graph 5 s after the last edit; errors swallowed. */
function scheduleRefresh($: Parameters<typeof refreshKnowledgeGraph>[0]) {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => { refreshTimer = undefined; void refreshKnowledgeGraph($).catch(() => {}) }, 5000)
  ;(refreshTimer as { unref?: () => void }).unref?.()
}

/**
 * helm's event wiring. The engine allows one unmatched hook per event per plugin, so the deck's handlers are
 * called from here rather than registered on their own. Every hook falls through to next(e) on error: helm is
 * display and tooling only and must never break a turn.
 */
export const register: Register = (on, options) => {
  registerDeck(on, options)

  on('session.measure', async ($, e, next) => {
    await deckMeasure($, e as never)
    return next(e)
  }).catch(($, e, next) => next(e))

  // /clear fires session.end (reason 'clear') and no session.start after it: the deck is reopened from here.
  on('session.end', async ($, e, next) => {
    const r = await next(e)
    await knowledgeSessionEnd($).catch(() => {})
    await liveEnd($)
    if (e.reason === 'clear') fallback.sentAtCompactions = undefined
    return r
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    fallback.sentAtCompactions = undefined
    // first: nothing may write to .claude/helm before the old docs/helm store has moved there
    const moved = await (async () => migrateToHelm(engineMigrateIo($), await projectRoot($)))().catch(() => undefined)
    await deckStart($)
    if (moved) await deckMigrated($, moved).catch(() => {})
    await registerHelmTools($).catch(() => {})
    await knowledgeSessionStart($).catch(() => {})
    const r = await next(e)
    void refreshKnowledgeGraph($).catch(() => {})
    return r
  }).catch(($, e, next) => next(e))

  // Lean mode, calm mode and testing: one session-scope section each appended to the system prompt. Falls through on any error.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    fallback.composeSeen = true
    if (!helmIsOn()) return r
    const sections = r.sections.filter(s => !HELM_SECTIONS.has(s.id))
    for (const s of await helmSections($)) sections.push({ ...s, scope: 'session' as const })
    return { sections }
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    await deckPrompt($, e)
    const parts: string[] = []
    try {
      const session = (e as { sessionId?: string }).sessionId ?? (await $.session.cwd().catch(() => 'default')) ?? 'default'
      if (helmIsOn()) {
        await liveSync($)
        const d = await deckData($)
        const text = await fallbackText($, d)
        if (text) parts.push(text)
        const peers = await liveContext($)
        if (peers) parts.push(peers)
        const hint = autoSkillText(suggestSkills(d, Date.now()), session)
        if (hint) parts.push(hint)
      }
    } catch { /* display only */ }
    const text = parts.join('\n')
    return next(text ? { ...e, context: [...(e.context ?? []), text] } : e)
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    const res = yield* next(e)
    try { await deckStep($, e, res?.usage ?? undefined) } catch { /* display only */ }
    return res
  })

  on('tool.call', async ($, e, next) => {
    if (e.tool.startsWith('mcp__helm__')) {
      const know = e.tool === 'mcp__helm__knowledge'
      // A throw here would fall to the engine, which says "no hook answered": name the tool and the error instead.
      const mine = await handleHelmTool($, e.tool, toolArgs(e)).catch(err => ({ deny: `helm ${e.tool} failed: ${(err as Error)?.message ?? err}` }))
      if (mine !== undefined) {
        if (know) try { await deckTool($, e, mine as never) } catch { /* display only */ }
        return mine as never
      }
    }
    if (helmIsOn()) {
      const a = e as unknown as Record<string, unknown>
      const denied = await liveGuard($, e.tool, (a.input ?? a) as Record<string, unknown>)
      if (denied) return { deny: denied } as never
    }
    const res = await next(e)
    await deckTool($, e, res)
    if (e.tool === 'Bash' && helmIsOn()) await liveAfterBash($)
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') scheduleRefresh($)
    return res
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    await deckTurnDone($, e as { agentId?: string })
    return res
  }).catch(($, e, next) => next(e))
}
