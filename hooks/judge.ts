import type { EngineInterface } from 'claude-code'
import type { DeckJudge } from '../types'

/**
 * Focus judge: a cheap nested `claude -p` call that says whether the work still matches the task.
 * It never blocks a hook: the caller fires it async, and any failure gives undefined (the local score stands).
 */

export type Verdict = DeckJudge['verdict']
const VERDICTS: readonly Verdict[] = ['on', 'drifting', 'fresh']

/** Run via sh so stdin is /dev/null (no 3 s "no stdin data" wait); the prompt is passed as $1, never interpolated. */
export const JUDGE_ARGV: readonly string[] = [
  'sh', '-c', 'exec claude -p --model haiku --setting-sources "" --disable-slash-commands --no-session-persistence "$1" </dev/null', 'judge',
]

/** The first `{...}` object in a reply, if it holds a valid verdict. Code fences and prose around it are fine. */
export function parseVerdict(out: string): { verdict: Verdict; why: string } | undefined {
  const m = /\{[\s\S]*?\}/.exec(out)
  if (!m) return undefined
  try {
    const o = JSON.parse(m[0]) as { verdict?: unknown; why?: unknown }
    if (!VERDICTS.includes(o.verdict as Verdict) || typeof o.why !== 'string') return undefined
    return { verdict: o.verdict as Verdict, why: o.why.slice(0, 100) }
  } catch {
    return undefined
  }
}

export function judgePrompt(i: { task: string; prompts: string[]; targets: string[] }): string {
  return [
    'You judge whether a coding session is still working on its task.',
    'Reply with only this JSON and nothing else: {"verdict":"on|drifting|fresh","why":"<=100 chars"}',
    'Verdicts, judged by what the work is about, not by tone:',
    '- on: the prompts and files fit the task. Chat, short replies, questions about the task and thinking out loud are on.',
    '- drifting: some prompts work on a related but different part, and the rest still fit the task.',
    '- fresh: the latest prompts work on something unrelated to the task, so a new session is better.',
    'Examples:',
    'Task: fix the login bug. Prompts: "ok thanks", "hmm lets see", "run the tests again" -> on',
    'Task: fix the login bug. Prompts: "now also restyle the settings page", "run the tests" -> drifting',
    'Task: fix the login bug. Prompts: "write the invoice email template", "add a refund policy" -> fresh',
    '',
    `Task: ${i.task}`,
    'Recent prompts:',
    ...i.prompts.map(p => `- ${p}`),
    'Files touched:',
    ...i.targets.map(t => `- ${t}`),
  ].join('\n')
}

/** At most one attempt per 3 turns, never two in flight, and none before the second turn. */
export function judgeDue(turns: number, lastTry: number | undefined, inflight: boolean): boolean {
  return !inflight && turns >= 2 && (lastTry === undefined || turns - lastTry >= 3)
}

export async function runJudge($: EngineInterface, i: Parameters<typeof judgePrompt>[0]): Promise<ReturnType<typeof parseVerdict>> {
  try {
    const r = await $.process.run([...JUDGE_ARGV, judgePrompt(i)], { cwd: '/tmp', timeoutMs: 20000 } as never)
    if (r.exitCode !== 0) return undefined
    return parseVerdict(String(r.stdout))
  } catch {
    return undefined
  }
}
