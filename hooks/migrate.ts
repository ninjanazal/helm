import type { EngineInterface } from 'claude-code'
import { DOCS_DIR, LOCAL_DIR } from './root'

export type MigrateIo = {
  list(path: string): Promise<string[] | undefined>
  run(argv: string[]): Promise<{ ok: boolean; out: string }>
}

export type Migrated = { moved: boolean; reason?: string; strays: string[] }

const GRAPH = 'graph.json'

async function findStrays(io: MigrateIo, root: string): Promise<string[]> {
  try {
    const r = await io.run([
      'find', root, '-maxdepth', '4', '(', '-name', 'node_modules', '-o', '-name', '.git', '-o', '-name', '.worktrees', ')', '-prune', '-o', '-type', 'd', '-path', '*/.claude/helm', '-print',
    ])
    if (!r.ok) return []
    const own = `${root}/${LOCAL_DIR}`
    return r.out
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && l !== own)
  } catch {
    return []
  }
}

/** Moves the legacy `.claude/helm/knowledge` store (plus tables and task.md) into `docs/helm`. */
export async function migrateLegacy(io: MigrateIo, root: string): Promise<Migrated> {
  const legacy = `${root}/${LOCAL_DIR}/knowledge`
  const localDir = `${root}/${LOCAL_DIR}`
  const docs = `${root}/${DOCS_DIR}`
  const knowledge = (await io.list(legacy)) ?? []
  const localNames = (await io.list(localDir)) ?? []
  const tablesHere = localNames.includes('tables')
  const taskHere = localNames.includes('task.md')
  const strays = async (moved: boolean, reason?: string): Promise<Migrated> => {
    const s = await findStrays(io, root)
    return reason === undefined ? { moved, strays: s } : { moved, reason, strays: s }
  }

  if (knowledge.length === 0 && !tablesHere && !taskHere) return strays(false)

  const docsNames = (await io.list(docs)) ?? []
  if (docsNames.length > 0 && knowledge.length > 0) return strays(false, 'both exist')

  const steps: { what: string; argv: string[] }[] = [{ what: 'mkdir', argv: ['mkdir', '-p', docs] }]
  for (const name of knowledge) {
    if (name === GRAPH) continue
    steps.push({ what: name, argv: ['mv', `${legacy}/${name}`, `${docs}/`] })
  }
  if (knowledge.includes(GRAPH)) {
    steps.push({ what: GRAPH, argv: ['mv', `${legacy}/${GRAPH}`, `${localDir}/${GRAPH}`] })
  }
  if (tablesHere && !docsNames.includes('tables')) {
    steps.push({ what: 'tables', argv: ['mv', `${localDir}/tables`, `${docs}/tables`] })
  }
  if (taskHere && !docsNames.includes('task.md')) {
    steps.push({ what: 'task.md', argv: ['mv', `${localDir}/task.md`, `${docs}/task.md`] })
  }
  if (knowledge.length > 0) steps.push({ what: 'rmdir', argv: ['rmdir', legacy] })

  for (const step of steps) {
    const r = await io.run(step.argv)
    if (!r.ok) return strays(false, step.what)
  }
  return strays(true)
}

/** Real `MigrateIo` backed by the engine's fs and process APIs (direct calls: the plugin validator rejects `$.process` as a value). */
export function engineMigrateIo($: EngineInterface): MigrateIo {
  return {
    async list(path: string) {
      try {
        const entries = ((await Promise.resolve($.fs.list(path))) as unknown[]) ?? []
        return entries.map((e) => (typeof e === 'string' ? e : String((e as { name: string }).name)))
      } catch {
        return undefined
      }
    },
    async run(argv: string[]) {
      try {
        const r = await $.process.run(argv, { timeoutMs: 5000 } as never)
        return { ok: r.exitCode === 0, out: String(r.stdout ?? '') }
      } catch {
        return { ok: false, out: '' }  // a rejected or missing process counts as a failed step: the move stops there
      }
    },
  }
}
