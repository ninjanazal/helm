import type { EngineInterface } from 'claude-code'
import { engineIo, setTask } from './task'
import { projectRoot } from './root'
import { leanSet } from './lean'
import { calmSet } from './calm'
import { workloadSet } from './workload'
import { advisorSet } from './advisor'
import { testingSet } from './testing'
import { KNOW_READ, KNOW_WRITE, knowledgeSet } from './knowledge'
import { deckData, deckOpenNow, deckReset, deckSet, deckTask } from './deck'
import { titleOf } from './deck-core'
import { tableTool } from './tables'

/**
 * helm's tools. Each /helm:<verb> skill calls one of these and shows its text as is: the tool does the work,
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

const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

export async function registerHelmTools($: EngineInterface): Promise<void> {
  await $.tool.register({
    name: 'deck',
    description:
      'Controls the helm deck pane. action: open (show it; turns it on), on (turn on for this project and open), ' +
      'off (turn off for this project and close; stays off across /clear and new sessions), task (re-anchor the task to text), reset.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['open', 'on', 'off', 'task', 'reset'] },
        text: { type: 'string', description: 'For task: the task in one line' },
        title: { type: 'string', description: 'For task: short outcome title, at most 5 words' },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'calm',
    description: 'Calm mode (ADHD-friendly output, on by default). action: on, off, or status.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['on', 'off', 'status'] } },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'lean',
    description: 'Lean mode (fewer output tokens, on by default). action: on, off, lite, full, or status.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['on', 'off', 'lite', 'full', 'status'] } },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'workload',
    description: 'Workload: how much work goes to cheaper sub agents. action: off, sometimes, always, or status.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['off', 'sometimes', 'always', 'status'] } },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'advisor',
    description: 'Sets how often helm asks you to consult the built-in advisor tool while planning. It only sets a level and does not reach the reviewer. action: low, mid, high, or status.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['low', 'mid', 'high', 'status'] } },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'testing',
    description: 'Testing: how much testing helm writes and runs. action: off, light, thorough, or status.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: { action: { type: 'string', enum: ['off', 'light', 'thorough', 'status'] } },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'knowledge',
    description:
      'Project knowledge graph and memory (.claude/helm/knowledge). action: add (topic, paths, note), remove (topic), stale, status, ' +
      'vision (text), term (term, text; writes GLOSSARY.md), graph (node, depth?), path (from, to), find (text), why (node), refs (symbol), ' +
      'retro (decisions [{text, why, files}], deadEnds, open, proposals {vision, direction}), approve (vision or direction, only after the person approved), ' +
      'spec (text, name?, body?), unspec (n | name | text), specs (name?), ' +
      'agents (list files that recur across decisions), agent (name, body: save a proposed agent after a yes), agent-decline (paths).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: [...KNOW_WRITE, ...KNOW_READ] },
        topic: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
        note: { type: 'string' },
        text: { type: 'string' },
        name: { type: 'string' },
        body: { type: 'string' },
        n: { type: 'number' },
        term: { type: 'string' },
        node: { type: 'string' },
        depth: { type: 'number' },
        from: { type: 'string' },
        to: { type: 'string' },
        symbol: { type: 'string' },
        decisions: { type: 'array', items: { type: 'object' } },
        deadEnds: { type: 'array', items: { type: 'string' } },
        open: { type: 'array', items: { type: 'string' } },
        proposals: { type: 'object' },
        vision: { type: 'string' },
        direction: { type: 'string' },
        session: { type: 'string' },
        tracked: { type: 'array', items: { type: 'string' } },
      },
    },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'table',
    description: 'Read CSV tables in .claude/helm/knowledge/tables (read-only). action: list, schema (table), query (table, where, contains, columns, limit)',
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
    name: 'set_task',
    description:
      'Saves the approved prompt as the current task (.claude/helm/task.md) and sets the deck task to its goal. ' +
      'Call it only after the person approved the prompt.',
    inputSchema: {
      type: 'object',
      required: ['prompt', 'goal'],
      properties: {
        prompt: { type: 'string', description: 'The full approved prompt' },
        goal: { type: 'string', description: 'The prompt\'s goal in one line' },
        title: { type: 'string', description: 'short outcome title, at most 5 words' },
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
  if (tool === 'mcp__helm__lean') {
    const a = str(args.action)
    return toolText(await leanSet($, a === 'on' ? 'full' : a))
  }
  if (tool === 'mcp__helm__calm') return toolText(await calmSet($, str(args.action)))
  if (tool === 'mcp__helm__workload') return toolText(await workloadSet($, str(args.action)))
  if (tool === 'mcp__helm__advisor') return toolText(await advisorSet($, str(args.action)))
  if (tool === 'mcp__helm__testing') return toolText(await testingSet($, str(args.action)))
  if (tool === 'mcp__helm__knowledge') {
    const d = str(args.action) === 'retro' ? await deckData($).catch(() => undefined) : undefined
    return toolText(await knowledgeSet($, d ? { ...args, feed: d.feed ?? [], touched: d.touched ?? [] } : args))
  }
  if (tool === 'mcp__helm__table') return toolText(await tableTool($, args))
  if (tool === 'mcp__helm__set_task') {
    const prompt = str(args.prompt)?.trim()
    const goal = str(args.goal)?.trim()
    if (!prompt || !goal) return toolText('Error: set_task needs prompt and goal.', true)
    const root = await projectRoot($)
    await setTask(engineIo($), root, prompt, goal)
    await deckTask($, goal, cutTitle(args.title))
    return toolText(`Task saved: ${goal}. Say "go" to work on it here.`)
  }
  return undefined
}
