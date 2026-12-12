import type { EngineInterface } from 'claude-code'
import { GLOSSARY_FILE, HELM_DIR, KNOWLEDGE_DIR, LOCAL_DIR, TASK_FILE } from './root'

export type MigrateIo = {
  list(path: string): Promise<string[] | undefined>
  read(path: string): Promise<string | undefined>
  write(path: string, text: string): Promise<boolean>
  run(argv: string[]): Promise<{ ok: boolean; out: string }>
}

export type Migrated = { moved: boolean; reason?: string; kept: string[]; ignored: boolean; strays: string[] }

export const HELM_GITIGNORE = ['graph.json', 'lean', 'calm', 'testing', 'workload', 'advisor', 'sdd/', 'tokeneconomizer/'].map((l) => `${l}\n`).join('')

const GRAPH = 'graph.json'
const OLD_DOCS = 'docs/helm'
const HELM_GLOSSARY = /^# .+\n\n## Language\n/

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

/** Moves everything helm owns under `.claude/helm`: docs/helm, docs/superpowers, GLOSSARY.md and .superpowers/sdd. */
export async function migrateToHelm(io: MigrateIo, root: string): Promise<Migrated> {
  const helm = `${root}/${HELM_DIR}`
  const knowledge = `${root}/${KNOWLEDGE_DIR}`
  const docs = `${root}/${OLD_DOCS}`
  const kept: string[] = []
  let moved = false
  let reason: string | undefined
  const done = async (ignored = false): Promise<Migrated> => {
    const strays = await findStrays(io, root)
    return reason === undefined ? { moved, kept, ignored, strays } : { moved, reason, kept, ignored, strays }
  }
  // runs one step; a failure records the reason and returns false
  const step = async (what: string, argv: string[]): Promise<boolean> => {
    const r = await io.run(argv)
    if (!r.ok) { reason = what; return false }
    if (argv[0] === 'mv') moved = true
    return true
  }
  const probe = async (argv: string[]) => (await io.run(argv)).ok

  const docsNames = (await io.list(docs)) ?? []
  const knowledgeList = await io.list(knowledge)
  const knowledgeNames = knowledgeList ?? []
  const helmNames = (await io.list(helm)) ?? []
  let knowledgeExists = knowledgeList !== undefined

  // 1. knowledge
  if (docsNames.length > 0) {
    if (!(await step('mkdir', ['mkdir', '-p', knowledge]))) return done()
    knowledgeExists = true
    for (const name of docsNames) {
      if (name === 'task.md') continue
      if (knowledgeNames.includes(name)) {
        // a folder on both sides (sessions/) is merged one level down: only the colliding files stay behind
        const both = (await probe(['test', '-d', `${docs}/${name}`])) && (await probe(['test', '-d', `${knowledge}/${name}`]))
        if (!both) { kept.push(`knowledge/${name}`); continue } // never overwrite
        const have = (await io.list(`${knowledge}/${name}`)) ?? []
        let left = 0
        for (const f of (await io.list(`${docs}/${name}`)) ?? []) {
          if (have.includes(f)) { kept.push(`knowledge/${name}/${f}`); left++; continue }
          if (!(await step(`${name}/${f}`, ['mv', `${docs}/${name}/${f}`, `${knowledge}/${name}/`]))) return done()
        }
        if (left === 0) await io.run(['rmdir', `${docs}/${name}`]) // a kept leftover keeps it non-empty: failure is fine
        continue
      }
      if (!(await step(name, ['mv', `${docs}/${name}`, `${knowledge}/`]))) return done()
    }
    if (docsNames.includes('task.md')) {
      if (helmNames.includes('task.md')) kept.push('task.md')
      else if (!(await step('task.md', ['mv', `${docs}/task.md`, `${root}/${TASK_FILE}`]))) return done()
    }
    await io.run(['rmdir', docs]) // a kept leftover keeps it non-empty: failure is fine
  }
  if (helmNames.includes('tables') && !knowledgeNames.includes('tables') && !docsNames.includes('tables')) {
    if (!(await step('mkdir', ['mkdir', '-p', knowledge]))) return done()
    knowledgeExists = true
    if (!(await step('tables', ['mv', `${helm}/tables`, `${knowledge}/tables`]))) return done()
  }

  // 2. docs/superpowers
  const sp = `${root}/docs/superpowers`
  let emptied = true
  for (const kind of ['plans', 'specs']) {
    const src = `${sp}/${kind}`
    const files = await io.list(src)
    if (files === undefined) continue
    const dest = `${helm}/superpowers/${kind}`
    const destNames = (await io.list(dest)) ?? []
    let made = false
    let left = 0
    for (const f of files) {
      if (destNames.includes(f)) { kept.push(`superpowers/${kind}/${f}`); left++; continue }
      if (!made) {
        if (!(await step('mkdir', ['mkdir', '-p', dest]))) return done()
        made = true
      }
      if (!(await step(`superpowers/${kind}/${f}`, ['mv', `${src}/${f}`, `${dest}/${f}`]))) return done()
    }
    if (left === 0) {
      if (!(await step('rmdir', ['rmdir', src]))) return done()
    } else emptied = false
  }
  if (emptied && (await io.list(sp)) !== undefined) await io.run(['rmdir', sp]) // may hold other files: failure is fine

  // 3. root GLOSSARY.md
  const glossary = await io.read(`${root}/GLOSSARY.md`)
  if (glossary !== undefined) {
    const dest = `${root}/${GLOSSARY_FILE}`
    if (HELM_GLOSSARY.test(glossary) && (await io.read(dest)) === undefined) {
      if (!(await step('mkdir', ['mkdir', '-p', helm]))) return done()
      if (!(await step('GLOSSARY.md', ['mv', `${root}/GLOSSARY.md`, dest]))) return done()
    } else kept.push('GLOSSARY.md')
  }

  // 4. .superpowers/sdd
  const sup = `${root}/.superpowers`
  if ((await io.list(sup)) !== undefined) {
    const sdd = `${sup}/sdd`
    const sddHelm = `${helm}/sdd`
    let isLink = await probe(['test', '-L', sdd])
    if (!isLink && (await probe(['test', '-d', sdd]))) {
      if (!(await step('mkdir', ['mkdir', '-p', sddHelm]))) return done()
      const have = (await io.list(sddHelm)) ?? []
      let left = 0
      const ls = await io.run(['ls', '-A', sdd]) // $.fs.list may hide dotfiles
      const entries = ls.ok ? ls.out.split('\n').filter((l) => l !== '') : ((await io.list(sdd)) ?? [])
      for (const name of entries) {
        if (have.includes(name)) { kept.push(`sdd/${name}`); left++; continue }
        if (!(await step(`sdd/${name}`, ['mv', `${sdd}/${name}`, `${sddHelm}/`]))) return done()
      }
      if (left > 0) isLink = true // the real dir still holds entries: no rmdir, no link this run
      else if (!(await io.run(['rmdir', sdd])).ok) isLink = true // not empty after all: skip the link this run
    }
    if (!isLink) {
      if (!(await step('mkdir', ['mkdir', '-p', sddHelm]))) return done()
      if (!(await step('ln', ['ln', '-s', '../.claude/helm/sdd', sdd]))) return done()
    }
  }

  // 5. .gitignore
  const gi = `${helm}/.gitignore`
  if ((await io.read(gi)) === undefined) {
    if (!(await step('mkdir', ['mkdir', '-p', helm]))) return done()
    if (!(await io.write(gi, HELM_GITIGNORE))) { reason = '.gitignore'; return done() }
  }

  // 6. is the knowledge dir git-ignored?
  const ignored = knowledgeExists ? await probe(['git', '-C', root, 'check-ignore', '-q', `${KNOWLEDGE_DIR}/index.md`]) : false
  return done(ignored)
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
    async read(path: string) {
      try {
        return String(await $.fs.read(path))
      } catch {
        return undefined
      }
    },
    async write(path: string, text: string) {
      try {
        await $.fs.write(path, text)
        return true
      } catch {
        return false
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
