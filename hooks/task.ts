import type { EngineInterface } from 'claude-code'
import { TASK_FILE } from './root'

/**
 * The current task: the prompt approved with /helm:prompt, saved to .claude/helm/task.md. Its `# <goal>` line
 * anchors the deck. Everything goes through `Io`, so it is tested without an engine.
 */

export type Io = {
  read(path: string): Promise<string>
  write(path: string, text: string): Promise<void>
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim()

/** Writes the task; a detected check command is added as a `Check:` line unless the prompt already names it. */
export async function setTask(io: Io, root: string, prompt: string, goal: string, check?: string): Promise<void> {
  const p = prompt.trim()
  const tail = check && !p.includes(check) ? `\nCheck: ${check}\n` : ''
  await io.write(`${root}/${TASK_FILE}`, `# ${oneLine(goal)}\n\n${p}\n${tail}`)
}

/** The repo's pass/fail check: a Makefile check or test target, package.json test, cargo, go or pytest; undefined when none. */
export async function detectCheck(io: Io, root: string): Promise<string | undefined> {
  const read = (f: string) => io.read(`${root}/${f}`).catch(() => undefined)
  const make = await read('Makefile')
  if (make) {
    const targets = (make.match(/^[^\s#.][^:=\n]*:(?!=)/gm) ?? []).flatMap(l => l.slice(0, -1).trim().split(/\s+/))
    for (const t of ['check', 'test']) if (targets.includes(t)) return `make ${t}`
  }
  const pkg = await read('package.json')
  if (pkg) {
    try { if (JSON.parse(pkg)?.scripts?.test) return 'npm test' } catch { /* not json */ }
  }
  if (await read('Cargo.toml')) return 'cargo test'
  if (await read('go.mod')) return 'go test ./...'
  if (await read('pyproject.toml')) return 'pytest'
  return undefined
}

export async function getTask(io: Io, root: string): Promise<string | undefined> {
  const t = await io.read(`${root}/${TASK_FILE}`).catch(() => undefined)
  return t?.trim() ? t : undefined
}

export function engineIo($: EngineInterface): Io {
  return {
    read: p => $.fs.read(p),
    write: (p, t) => $.fs.write(p, t) as Promise<void>,
  }
}
