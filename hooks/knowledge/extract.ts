export type Sym = { name: string; kind: 'function' | 'class' | 'type' | 'const' | 'heading' | 'other'; line: number }
export type Extract = { symbols: Sym[]; imports: string[] }
export type Family = 'c-like' | 'py-like' | 'lisp' | 'shell' | 'markup'

const EXT: Record<Family, string[]> = {
  'c-like': 'ts tsx js jsx mjs java kt cs go rs c h cpp hpp swift scala dart php'.split(' '),
  'py-like': ['py', 'rb'],
  lisp: ['clj', 'el', 'lisp', 'scm'],
  shell: ['sh', 'bash', 'zsh', 'fish'],
  markup: ['md', 'mdx', 'rst'],
}

type Def = [Sym['kind'], RegExp]
const MOD = String.raw`^\s*(?:(?:export|default|public|private|protected|internal|static|abstract|final|open|sealed|data|declare|async|pub(?:\([^)]*\))?)\s+)*`
const d = (body: string) => new RegExp(MOD + body)

const DEFS: Record<Exclude<Family, 'markup'>, Def[]> = {
  'c-like': [
    ['function', d(String.raw`(?:function\*?|fn|fun|func|def)\s+(?:\([^)]*\)\s*)?(\w+)`)],
    ['class', d(String.raw`(?:class|struct|enum|interface|trait|object|record)\s+(\w+)`)],
    ['type', d(String.raw`(?:type|typealias)\s+(\w+)`)],
    ['const', d(String.raw`(?:const|val|let|var)\s+(\w+)`)],
  ],
  'py-like': [
    ['function', /^\s*(?:async\s+)?def\s+([\w?!]+)/],
    ['class', /^\s*(?:class|module)\s+(\w+)/],
  ],
  lisp: [['function', /^\s*\((?:defn-?|defun|defmacro|define)\s+\(?([^\s()]+)/]],
  shell: [['function', /^\s*(?:function\s+([\w:.-]+)|([\w:.-]+)\s*\(\s*\)\s*\{?)/]],
}

const IMPORTS: Record<Exclude<Family, 'markup'>, RegExp[]> = {
  'c-like': [
    /^\s*(?:import|export)\b[^'"`]*?\bfrom\s*['"]([^'"]+)['"]/,
    /^\s*import\s*(?:\w+\s+)?['"]([^'"]+)['"]/,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/,
    /^\s*(?:pub\s+)?use\s+([\w:]+)/,
    /^\s*#\s*include\s*[<"]([^>"]+)[>"]/,
    /^\s*import\s+(?:static\s+)?([\w.]+)\s*;?\s*$/,
  ],
  'py-like': [/^\s*from\s+([.\w]+)\s+import\b/, /^\s*import\s+([.\w]+)/, /^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/],
  lisp: [/^\s*\(\s*(?:require|use|import|load)\s+'?\[?([^\s()\]]+)/],
  shell: [/^\s*(?:source|\.)\s+["']?([^\s"';]+)/],
}

/** Language family of a path by extension, or undefined when unknown. */
export function family(path: string): Family | undefined {
  const ext = path.split('/').pop()!.split('.').slice(1).pop()?.toLowerCase()
  if (!ext) return undefined
  return (Object.keys(EXT) as Family[]).find(f => EXT[f].includes(ext))
}

/** Pull top-level symbols and import specifiers out of source text, line by line (1-based lines). */
export function extract(path: string, text: string): Extract {
  const fam = family(path)
  const out: Extract = { symbols: [], imports: [] }
  if (!fam) return out
  const lines = text.split(/\r?\n/)
  let goBlock = false
  lines.forEach((ln, i) => {
    const line = i + 1
    if (fam === 'markup') {
      const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(ln)
      if (m) out.symbols.push({ name: m[2], kind: 'heading', line })
      return
    }
    if (fam === 'c-like') {
      if (goBlock) {
        if (/^\s*\)/.test(ln)) goBlock = false
        else {
          const g = /"([^"]+)"/.exec(ln)
          if (g) out.imports.push(g[1])
        }
        return
      }
      if (/^\s*import\s*\(\s*$/.test(ln)) {
        goBlock = true
        return
      }
    }
    for (const re of IMPORTS[fam]) {
      const m = re.exec(ln)
      if (m) {
        out.imports.push(m[1])
        return
      }
    }
    for (const [kind, re] of DEFS[fam]) {
      const m = re.exec(ln)
      const name = m && (m[1] ?? m[2])
      if (name) {
        out.symbols.push({ name, kind, line })
        return
      }
    }
  })
  return out
}
