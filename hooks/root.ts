import type { EngineInterface } from 'claude-code'

export const DOCS_DIR = 'docs/helm'
export const LOCAL_DIR = '.claude/helm'

const cache = new Map<string, string>()

export function pickRoot(cwd: string, gitRoot: string | undefined): string {
  const root = gitRoot?.trim()
  return root ? root : cwd
}

export async function projectRoot($: EngineInterface): Promise<string> {
  let cwd: string
  try {
    cwd = (await $.session.cwd()) ?? '.'
  } catch {
    return '.'
  }
  const hit = cache.get(cwd)
  if (hit !== undefined) return hit
  let gitRoot: string | undefined
  try {
    // a missing `process` (test fakes) throws here and falls back to cwd; the validator only allows a direct `$.process.run(...)` call
    const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd, timeoutMs: 3000 } as never)
    if (r.exitCode === 0) gitRoot = String(r.stdout ?? '')
  } catch {
    gitRoot = undefined
  }
  const root = pickRoot(cwd, gitRoot)
  cache.set(cwd, root)
  return root
}
