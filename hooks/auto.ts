// Two per-project switches, each a one-line file in .claude/helm/:
//   auto       a token count: at or over it, write a handoff, clear the session and continue from the file
//   subagents  "off": Claude may not start sub agents
// With neither set this module submits nothing and adds nothing to the model's context.
import type { EngineInterface, Register } from 'claude-code'

const DIR = '.claude/helm'
const ON_LIMIT = 'Sub agents are switched off for this project (/helm-subagents on allows them). Do this work yourself, in this session.'

/** Tokens in "150k" or "150000"; undefined for anything else, 0 included. */
export function parseTarget(text: string): number | undefined {
  const m = /^(\d{1,9})(k?)$/i.exec(text.trim())
  const n = m ? Number(m[1]) * (m[2] ? 1000 : 1) : 0
  return n > 0 ? n : undefined
}

export const short = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

export const handoffPrompt = (path: string) =>
  `The context reached the size this project hands off at. Call the Skill tool with skill \`helm:fresh-start\` and args \`auto ${path}\`, follow it, and do no other work.`

export const freshPrompt = (path: string) =>
  `Read ${path} and continue from it. Open it with the Read tool, not a shell command. helm cleared the last session at its context target; that file is the handoff. ` +
  'If it holds unfinished work that is not waiting on the person, go on with the next step. ' +
  'Otherwise say in a few lines where things stand, and wait.'

let live = false // a person at a terminal: elsewhere a session cannot be cleared
let armed = false // this session was seen below the target, or the target was set in it
let warned = false
let job: { path: string; turnId?: string } | undefined // the handoff being written
let handoff: string | undefined // the last handoff's path: the one file the permission hook lets through

/** The git top level above the session's directory, else that directory. scripts/statusline.sh looks the same way. */
async function root($: EngineInterface): Promise<string> {
  const cwd = await $.session.cwd()
  for (let d = cwd; d; d = d.slice(0, d.lastIndexOf('/'))) if (await $.fs.exists(`${d}/.git`)) return d
  return cwd
}

async function setting($: EngineInterface, name: string): Promise<string> {
  try {
    return String(await $.fs.read(`${await root($)}/${DIR}/${name}`)).trim()
  } catch {
    return '' // not set
  }
}

async function save($: EngineInterface, name: string, value: string): Promise<void> {
  await $.fs.write(`${await root($)}/${DIR}/${name}`, `${value}\n`)
}

async function tokens($: EngineInterface): Promise<number | undefined> {
  return (await $.session.usage()).context.tokens
}

/** Why the session should not be cleared now, if so: typed text or an agent's report would be lost. */
async function hold($: EngineInterface): Promise<string | undefined> {
  if ((await $.prompt.read()).text.trim()) return 'there is a draft in the prompt box'
  if ((await $.agent.list()).some(a => a.status === 'running')) return 'a sub agent is still running'
  return undefined
}

/** After a main turn: start a handoff when the context is at the target. */
async function consider($: EngineInterface): Promise<void> {
  const target = parseTarget(await setting($, 'auto'))
  const now = target && (await tokens($))
  if (!target || !now) return
  if (now < target) {
    armed = true
    return
  }
  if (!armed) {
    // Handing off again would loop: a fresh session would start over the target too.
    if (!warned) $.ui.toast(`This session started at ${short(now)}, over the ${short(target)} target, so there is no automatic handoff. Raise it with /helm-auto.`, { timeoutMs: 15000 })
    warned = true
    return
  }
  const why = await hold($)
  if (why) {
    $.ui.toast(`Context is at the ${short(target)} target, but ${why}. The handoff waits for the next turn.`)
    return
  }
  // Under the folder the session started in: people can block reads outside it, and the next session has to read this.
  const path = `${await $.session.root()}/${DIR}/handoff.md`
  if (await $.fs.exists(path)) await $.fs.remove(path) // an old handoff must not pass for the new one
  job = { path }
  handoff = path
  // From a timer, since a prompt submitted inside this hook would wait for the turn that waits for the hook.
  $.clock.after(100, () => write($, path))
}

async function write($: EngineInterface, path: string): Promise<void> {
  const sent = await $.prompt.submit({ text: handoffPrompt(path) }).catch(() => ({ drop: 'refused' }))
  if (sent.drop !== undefined && job?.path === path) {
    job = undefined
    $.ui.toast('The automatic handoff could not start; it is tried again after the next turn.')
  }
}

/** The handoff turn ended well: clear the session and continue, or keep it and say why. */
export async function restart($: EngineInterface, path: string): Promise<void> {
  try {
    const text = String(await $.fs.read(path).catch(() => ''))
    const why = text.trim() ? await hold($) : 'the handoff file is missing or empty'
    if (why) {
      $.ui.toast(`The session was not cleared: ${why}.`, { timeoutMs: 10000 })
      return
    }
    const done = await $.session.load({ messages: [] }) // rejects when a queued prompt already started a turn
    if (done.skip !== undefined) {
      $.ui.toast(`The session was not cleared: ${done.skip}`, { timeoutMs: 10000 })
      return
    }
    void $.prompt.submit({ text: freshPrompt(path) })
  } catch {
    $.ui.toast('The session was not cleared: it was busy. The handoff is tried again after the next turn.')
  } finally {
    job = undefined
  }
}

async function setAuto($: EngineInterface, args: string): Promise<string> {
  const want = args.trim().toLowerCase()
  if (!want) {
    const now = parseTarget(await setting($, 'auto'))
    return now ? `Automatic handoff at ${short(now)} tokens (${now}).` : 'Automatic handoff is off. Set a target with /helm-auto 150k.'
  }
  if (want === 'off') {
    await save($, 'auto', 'off')
    return 'Automatic handoff is off for this project.'
  }
  const n = parseTarget(want)
  if (!n) return `"${args.trim()}" is not a target. Use a token count such as 150k or 150000, or off.`
  await save($, 'auto', `${n}`)
  armed = true // asked for in this session, so it counts even if the context is already past it
  warned = false
  return `Automatic handoff at ${short(n)} tokens for this project, checked when a turn ends.`
}

async function setSubagents($: EngineInterface, args: string): Promise<string> {
  const want = args.trim().toLowerCase()
  if (!want) return `Sub agents are ${(await setting($, 'subagents')) === 'off' ? 'off' : 'on'} for this project.`
  if (want !== 'on' && want !== 'off') return `"${args.trim()}" is not a setting. Use on or off.`
  await save($, 'subagents', want)
  return `Sub agents are ${want} for this project${want === 'off' ? '; any already running will finish' : ''}.`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    live = e.isInteractive && e.surface === 'terminal'
    // Names may hold only letters, digits, _ and -, so these cannot be /helm:auto like the skills.
    await $.command.register({ name: 'helm-auto', argumentHint: '[150k|off]', description: 'Hand off and start fresh when the context reaches this size' })
    await $.command.register({ name: 'helm-subagents', argumentHint: '[on|off]', description: 'Allow or block sub agents in this project', immediate: true })
    return next(e)
  })
  on('command.run', { command: 'helm-auto' }, async ($, e) => ({ text: await setAuto($, e.args) }))
  on('command.run', { command: 'helm-subagents' }, async ($, e) => ({ text: await setSubagents($, e.args) }))

  // /clear, /resume and our own clear all pass here, and the module stays loaded across them.
  on('session.end', ($, e, next) => {
    armed = warned = false
    job = undefined
    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => ((await setting($, 'subagents')) === 'off' ? { deny: ON_LIMIT } : next(e)))

  // A long first turn can end over the target; seeing it start below shows a fresh session would not loop.
  on('tool.call', async ($, e, next) => {
    if (live && !armed && !warned) {
      const target = parseTarget(await setting($, 'auto'))
      const now = target && (await tokens($))
      if (target && now && now < target) armed = true
    }
    return next(e)
  })

  // Writing the handoff would stop to ask in the default permission mode. Allow that one path; a deny stands.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const own = handoff !== undefined && (e.tool === 'Write' || e.tool === 'Read') && (e.input as { file_path?: string } | undefined)?.file_path === handoff
    return own && verdict.decision === 'ask' ? { decision: 'allow', reason: "helm's own handoff file" } : verdict
  })

  on('turn.start', ($, e, next) => {
    if (job && e.agentId === undefined && e.text.includes(job.path)) job.turnId = e.turnId
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!live || e.agentId !== undefined) return result
    if (!job) {
      if (e.reason === 'answer') await consider($)
    } else if (job.turnId === e.turnId) {
      const { path } = job
      if (e.reason === 'answer') $.clock.after(300, () => restart($, path)) // the wait lets a queued prompt go first
      else {
        job = undefined
        $.ui.toast('The handoff was not finished, so the session stays. /helm-auto off stops this.')
      }
    }
    return result
  })
}
