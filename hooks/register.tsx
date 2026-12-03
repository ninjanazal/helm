import { helmIsOn, deckCleared, deckData, deckMeasure, deckMigrated, deckOpen, deckPrompt, deckStart, deckStep, deckTool, deckToolStart, deckTurnDone, registerDeck } from './deck'
import type { Register } from 'claude-code'
import { leanText, readLevel, LEAN_ID } from './lean'
import { calmText, readLevel as readCalm, CALM_ID } from './calm'
import { WORKLOAD_ID, workloadSection } from './workload'
import { ADVISOR_ID, advisorSection } from './advisor'
import { PIPELINE_ID, pipelineSection } from './pipeline'
import { TESTING_ID, testingSection } from './testing'
import { KNOWLEDGE_ID, knowledgeSection, knowledgeSessionEnd, knowledgeSessionStart, refreshKnowledgeGraph } from './knowledge'
import { TABLES_ID, tablesSection } from './tables'
import { autoSkillText } from './autoskill'
import { suggestSkills } from './deck-core'
import { handleHelmTool, registerHelmTools, toolArgs } from './tools'
import { engineMigrateIo, migrateLegacy } from './migrate'
import { projectRoot } from './root'

const HELM_SECTIONS = new Set([LEAN_ID, CALM_ID, WORKLOAD_ID, TESTING_ID, ADVISOR_ID, PIPELINE_ID, KNOWLEDGE_ID, TABLES_ID])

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
/** One-shot nudge while the deck has a task but no title yet. */
export const nameTaskText = (d: { task?: string; title?: string }) =>
  d.task && !d.title ? 'Name this task: call mcp__helm__deck with {"action":"task","title":"<=5-word outcome title>"}, no text.' : ''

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
    if (e.reason === 'clear') deckCleared($)
    return r
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    // first: nothing may write to docs/helm before the legacy store has moved there
    const moved = await (async () => migrateLegacy(engineMigrateIo($), await projectRoot($)))().catch(() => undefined)
    await deckStart($)
    if (moved) await deckMigrated($, moved).catch(() => {})
    await registerHelmTools($).catch(() => {})
    await knowledgeSessionStart($).catch(() => {})
    const r = await next(e)
    deckOpen($)
    void refreshKnowledgeGraph($).catch(() => {})
    return r
  }).catch(($, e, next) => next(e))

  // Lean mode, calm mode, workload and testing: one session-scope section each appended to the system prompt. Falls through on any error.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    if (!helmIsOn()) return r
    const lean = await Promise.resolve(readLevel($)).then(leanText).catch(() => '')
    const calm = await Promise.resolve(readCalm($)).then(calmText).catch(() => '')
    const workload = await workloadSection($).catch(() => '')
    const testing = await testingSection($).catch(() => '')
    const advisor = await advisorSection($).catch(() => '')
    const pipeline = await pipelineSection($).catch(() => '')
    const knowledge = await knowledgeSection($).catch(() => '')
    const tables = await tablesSection($).catch(() => '')
    const sections = r.sections.filter(s => !HELM_SECTIONS.has(s.id))
    if (lean) sections.push({ id: LEAN_ID, text: lean, scope: 'session' as const })
    if (calm) sections.push({ id: CALM_ID, text: calm, scope: 'session' as const })
    if (workload) sections.push({ id: WORKLOAD_ID, text: workload, scope: 'session' as const })
    if (testing) sections.push({ id: TESTING_ID, text: testing, scope: 'session' as const })
    if (advisor) sections.push({ id: ADVISOR_ID, text: advisor, scope: 'session' as const })
    if (pipeline) sections.push({ id: PIPELINE_ID, text: pipeline, scope: 'session' as const })
    if (knowledge) sections.push({ id: KNOWLEDGE_ID, text: knowledge, scope: 'session' as const })
    if (tables) sections.push({ id: TABLES_ID, text: tables, scope: 'session' as const })
    return { sections }
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    await deckPrompt($, e)
    let text = ''
    try {
      const session = (e as { sessionId?: string }).sessionId ?? (await $.session.cwd().catch(() => 'default')) ?? 'default'
      text = helmIsOn() ? autoSkillText(suggestSkills(await deckData($), Date.now()), session) : ''
      if (helmIsOn()) {
        const name = nameTaskText(await deckData($))
        if (name) text = text ? `${text}\n${name}` : name
      }
    } catch { /* display only */ }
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
      if (know) try { deckToolStart(e) } catch { /* display only */ }
      const mine = await handleHelmTool($, e.tool, toolArgs(e))
      if (mine !== undefined) {
        if (know) try { await deckTool($, e, mine as never) } catch { /* display only */ }
        return mine as never
      }
    }
    deckToolStart(e)
    const res = await next(e)
    await deckTool($, e, res)
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') scheduleRefresh($)
    return res
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    await deckTurnDone($, e as { agentId?: string })
    return res
  }).catch(($, e, next) => next(e))
}
