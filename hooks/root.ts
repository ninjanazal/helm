import type { EngineInterface } from 'claude-code'

export const HELM_DIR = '.claude/helm'
export const LOCAL_DIR = HELM_DIR
export const KNOWLEDGE_DIR = `${HELM_DIR}/knowledge`
export const TASK_FILE = `${HELM_DIR}/task.md`
export const GLOSSARY_FILE = `${HELM_DIR}/GLOSSARY.md`

let pinned: Promise<string> | undefined

export function resetRoot(): void { pinned = undefined }

export function pickRoot(cwd: string, gitRoot: string | undefined): string {
  const root = gitRoot?.trim()
  return root ? root : cwd
}

export function projectRoot($: EngineInterface): Promise<string> {
  if (pinned) return pinned
  pinned = resolve($).then(r => {
    if (r === undefined) { pinned = undefined; return '.' }
    return r
  })
  return pinned
}

async function resolve($: EngineInterface): Promise<string | undefined> {
  let cwd: string
  try {
    cwd = (await $.session.cwd()) ?? '.'
  } catch {
    return undefined
  }
  let gitRoot: string | undefined
  try {
    // a missing `process` (test fakes) throws here and falls back to cwd; the validator only allows a direct `$.process.run(...)` call
    const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd, timeoutMs: 3000 } as never)
    if (r.exitCode === 0) gitRoot = String(r.stdout ?? '')
  } catch {
    gitRoot = undefined
  }
  return pickRoot(cwd, gitRoot)
}
