import type { EngineInterface } from 'claude-code'

/** Herdr: helm only notices it runs inside a herdr pane (HERDR_ENV=1, the same check herdr's own skill makes), tells the model where the skill is and shows it on the band. */

export const HERDR_ID = 'helm:herdr'

/** True only for the exact value herdr sets inside its panes. */
export const isHerdrEnv = (v: unknown): boolean => String(v ?? '').trim() === '1'

/** Whether this session runs inside herdr. Never throws. */
export async function inHerdr($: EngineInterface): Promise<boolean> {
  try { return isHerdrEnv((await $.process.run(['printenv', 'HERDR_ENV'], { timeoutMs: 3000 }))?.stdout) } catch { return false }
}

export function herdrText(): string {
  return '# Herdr\n- Running inside herdr: to inspect or control other panes, agents or workspaces, run `herdr --skill` and follow it. Do not report this pane\'s status; herdr\'s own Claude hook does.'
}

/** The section for this session: empty outside herdr. */
export async function herdrSection($: EngineInterface): Promise<string> {
  return (await inHerdr($)) ? herdrText() : ''
}

const ROBOT = '🤖'

/** Renames this pane's herdr tab to the task title. Does nothing outside herdr, with an empty title or tab id; never throws. */
export async function herdrTabName($: EngineInterface, title: string | undefined): Promise<void> {
  try {
    const t = title?.trim()
    const label = t && (t.startsWith(ROBOT) ? t : `${ROBOT} ${t}`)
    if (!label || !(await inHerdr($))) return
    const id = ((await $.process.run(['printenv', 'HERDR_TAB_ID'], { timeoutMs: 3000 }))?.stdout ?? '').trim()
    if (!id) return
    await $.process.run(['herdr', 'tab', 'rename', id, label], { timeoutMs: 3000 })
  } catch { /* the tab name is a courtesy */ }
}
