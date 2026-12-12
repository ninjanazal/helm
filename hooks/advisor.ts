import type { EngineInterface } from 'claude-code'
import { projectRoot } from './root'

/** Advisor: helm only reads which model the built-in advisor runs on, for the deck's task box. */

/** The advisor's model: Claude Code's `advisorModel` setting, project local, then project, then user. */
export async function readAdvisorModel($: EngineInterface): Promise<string | undefined> {
  const root = await projectRoot($)
  const home = String((await $.process.run(['printenv', 'HOME'], { timeoutMs: 3000 }).catch(() => undefined))?.stdout ?? '').trim()
  for (const p of [`${root}/.claude/settings.local.json`, `${root}/.claude/settings.json`, ...(home ? [`${home}/.claude/settings.json`] : [])]) {
    try {
      const m = JSON.parse(String(await $.fs.read(p))).advisorModel
      if (typeof m === 'string' && m.trim()) return m.trim()
    } catch { /* next */ }
  }
  return undefined
}
