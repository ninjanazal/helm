import type { EngineInterface } from 'claude-code'
import { titleOf } from './deck-core'
import { JUDGE_ARGV } from './judge'

/** The prompt asking for a summarizing task title: the request is capped at 500 characters. */
export function titlePrompt(text: string): string {
  return [
    'Summarize this coding request as a task title of at most 5 words that says what the work achieves.',
    'Reply with only the title: no quotes, no punctuation at the end, no explanation.',
    'Example: "fix the login bug where users get logged out after a minute" -> Fix login session expiry',
    '',
    `Request: ${text.trim().slice(0, 500)}`,
  ].join('\n')
}

/** A title from the model's reply: first line only, quotes, fences and trailing punctuation removed; undefined when nothing usable is left. */
export function cleanTitle(out: string): string | undefined {
  const line = out.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('```'))
  if (!line) return undefined
  const t = line.replace(/^["'`*#\s-]+|["'`*\s]+$/g, '').replace(/[.:;,!\s]+$/, '')
  return /[\p{L}\p{N}]/u.test(t) ? titleOf(t) : undefined
}

/** One nested haiku call for a summarizing title; undefined on any failure. */
export async function runTitle($: EngineInterface, text: string): Promise<string | undefined> {
  try {
    const r = await $.process.run([...JUDGE_ARGV, titlePrompt(text)], { cwd: '/tmp', timeoutMs: 20000 } as never)
    return r.exitCode === 0 ? cleanTitle(String(r.stdout)) : undefined
  } catch {
    return undefined
  }
}
