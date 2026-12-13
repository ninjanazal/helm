import type { EngineInterface } from 'claude-code'
import { detectCheck, engineIo, setTask } from './task'
import { projectRoot } from './root'
import { leanSet } from './lean'
import { calmSet } from './calm'
import { testingSet } from './testing'
import { KNOW_READ, KNOW_WRITE, knowledgeSet } from './knowledge'
import { deckData, deckOpenNow, deckReset, deckSet, deckTask } from './deck'
import { titleOf } from './deck-core'
import { tableTool } from './tables'
import { syncTool } from './live'

/**
 * helm's tools. Each helm skill that needs one calls these and shows its text as is: the tool does the work,
 * so the outcome never depends on how the model reads the request.
 */

/** A plugin tool's answer is { result: string }; an error is a deny. */
export function toolText(text: string, isError = false) {
  return (isError ? { deny: text } : { result: text }) as never
}

export function toolArgs(e: object): Record<string, unknown> {
  const { tool: _tool, tool_use_id: _id, agentId: _agent, ...args } = e as Record<string, unknown>
  return args
}

const MODES: Record<string, string[]> = {
  lean: ['on', 'off', 'lite', 'full', 'status'],
  calm: ['on', 'off', 'status'],
  testing: ['off', 'light', 'thorough', 'status'],
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

export async function registerHelmTools($: EngineInterface): Promise<void> {
  await $.tool.register({
    name: 'deck',
    description:
      'Deck pane. action: open, on, off (persists), task (set task to text/title), reset.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['open', 'on', 'off', 'task', 'reset'] },
        text: { type: 'string' },
        title: { type: 'string' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'mode',
    description: 'Helm mode. lean: on|off|lite|full|status; calm: on|off|status; testing: off|light|thorough|status.',
    inputSchema: {
      type: 'object',
      required: ['mode', 'action'],
      properties: {
        mode: { type: 'string', enum: Object.keys(MODES) },
        action: { type: 'string' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'knowledge',
    description:
      'Knowledge. Args per action: add topic,paths,note; remove topic; vision text; term term,text; graph node,depth; path from,to; ' +
      'find text; why node; refs symbol; retro decisions[{text,why,files}],deadEnds,open,proposals; approve vision|direction (user ok first); ' +
      'spec text,name,body; unspec n|name|text; specs name; agent name,body; agent-decline paths.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: [...KNOW_WRITE, ...KNOW_READ] },
        topic: {},
        paths: { type: 'array' },
        note: {},
        text: {},
        name: {},
        body: {},
        n: { type: 'number' },
        term: {},
        node: {},
        depth: { type: 'number' },
        from: {},
        to: {},
        symbol: {},
        decisions: { type: 'array' },
        deadEnds: { type: 'array' },
        open: { type: 'array' },
        proposals: { type: 'object' },
        vision: {},
        direction: {},
        session: {},
        tracked: { type: 'array' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'table',
    description: 'Read-only CSV tables. action: list, schema (table), query (table, where, contains, columns, limit)',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'schema', 'query'] },
        table: { type: 'string' },
        where: { type: 'object' },
        contains: { type: 'object' },
        columns: { type: 'array', items: { type: 'string' } },
        limit: { type: 'number' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'sync',
    description:
      'Coordinate with other sessions in this folder. action: peers (who is here), signal name (say work is ready), wait [name] (block up to 60 s until peers are done or name is signalled; returns go or still waiting).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['peers', 'signal', 'wait'] },
        name: { type: 'string' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'set_task',
    description:
      'Save the approved prompt as the task and set deck task to goal. Only after user approval.',
    inputSchema: {
      type: 'object',
      required: ['prompt', 'goal'],
      properties: {
        prompt: { type: 'string' },
        goal: { type: 'string' },
        title: { type: 'string' },
      },
    },
    isDeferred: false,
  })
}

/** The display title: trimmed, at most 40 chars; undefined when empty. */
export const cutTitle = (v: unknown): string | undefined => titleOf(str(v))

/** Runs a helm tool; undefined when `tool` is not one of helm's. */
export async function handleHelmTool($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<unknown | undefined> {
  if (tool === 'mcp__helm__deck') {
    const action = str(args.action)
    if (action === 'on') return toolText(await deckSet($, true))
    if (action === 'off') return toolText(await deckSet($, false))
    if (action === 'open') return toolText(await deckOpenNow($))
    if (action === 'reset') return toolText(await deckReset($))
    if (action === 'task') {
      const text = str(args.text)?.trim()
      const title = cutTitle(args.title)
      return text || title ? toolText(await deckTask($, text ?? '', title)) : toolText('Error: task needs text or title.', true)
    }
    return toolText('Error: action is one of open, on, off, task, reset.', true)
  }
  if (tool === 'mcp__helm__mode') {
    const mode = str(args.mode) ?? ''
    const actions = MODES[mode]
    if (!actions) return toolText(`Error: mode is one of ${Object.keys(MODES).join(', ')}.`, true)
    const a = str(args.action) ?? ''
    if (!actions.includes(a)) return toolText(`Error: ${mode} action is one of ${actions.join(', ')}.`, true)
    if (mode === 'lean') return toolText(await leanSet($, a === 'on' ? 'full' : a))
    if (mode === 'calm') return toolText(await calmSet($, a))
    return toolText(await testingSet($, a))
  }
  if (tool === 'mcp__helm__knowledge') {
    const d = str(args.action) === 'retro' ? await deckData($).catch(() => undefined) : undefined
    return toolText(await knowledgeSet($, d ? { ...args, feed: d.feed ?? [], touched: d.touched ?? [] } : args))
  }
  if (tool === 'mcp__helm__sync') {
    const r = await syncTool($, args)
    return toolText(r.text, r.error)
  }
  if (tool === 'mcp__helm__table') return toolText(await tableTool($, args))
  if (tool === 'mcp__helm__set_task') {
    const prompt = str(args.prompt)?.trim()
    const goal = str(args.goal)?.trim()
    if (!prompt || !goal) return toolText('Error: set_task needs prompt and goal.', true)
    const root = await projectRoot($)
    const check = await detectCheck(engineIo($), root).catch(() => undefined)
    await setTask(engineIo($), root, prompt, goal, check)
    await deckTask($, goal, cutTitle(args.title), check)
    return toolText(`Task saved: ${goal}. Say "go" to work on it here.`)
  }
  return undefined
}
