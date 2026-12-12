/** A spec: plain text, or a named doc with a summary line. */
export type Spec = { text: string; name?: string }

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Filesystem-safe lowercase name. */
export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
}

/** Parse '- text' and '- name: text [doc]' lines. */
export function parseSpecs(md: string): Spec[] {
  const out: Spec[] = []
  for (const line of md.split('\n')) {
    if (!line.startsWith('- ')) continue
    const body = line.slice(2).trim()
    if (body.endsWith(' [doc]')) {
      const m = body.slice(0, -6).match(/^([^:]+): (.*)$/)
      if (m) { out.push({ name: m[1].trim(), text: m[2].trim() }); continue }
    }
    if (body) out.push({ text: body })
  }
  return out
}

/** Render specs as specs.md lines. */
export function formatSpecs(s: Spec[]): string {
  if (!s.length) return ''
  return s.map(x => (x.name ? `- ${x.name}: ${x.text} [doc]` : `- ${x.text}`)).join('\n') + '\n'
}

const MAX_TEXT = 200

/** Normalize to one line, clamp, drop a trailing ' [doc]', and make names colon-free. */
const clean = (x: Spec): Spec => {
  const text = oneLine(x.text).slice(0, MAX_TEXT).replace(/ \[doc\]$/, '').trim()
  if (x.name === undefined) return { text }
  return { name: oneLine(x.name.replace(/:/g, ' -')), text }
}

/** Add a spec; named ones replace by slug, plain ones dedupe case-insensitively. */
export function addSpec(s: Spec[], x: Spec): Spec[] {
  const c = clean(x)
  if (c.name !== undefined) {
    const k = slug(c.name)
    const i = s.findIndex(y => y.name !== undefined && slug(y.name) === k)
    return i < 0 ? [...s, c] : s.map((y, j) => (j === i ? c : y))
  }
  return s.some(y => y.name === undefined && y.text.toLowerCase() === c.text.toLowerCase()) ? s : [...s, c]
}

/** Remove by 1-based number, doc name or exact text. */
export function removeSpec(s: Spec[], ref: string): { specs: Spec[]; removed?: Spec } {
  const r = ref.trim()
  let i = /^\d+$/.test(r) ? Number(r) - 1 : -1
  if (i < 0 && !/^\d+$/.test(r)) {
    const k = slug(r)
    i = k ? s.findIndex(y => y.name !== undefined && slug(y.name) === k) : -1
    if (i < 0) i = s.findIndex(y => y.text.toLowerCase() === r.toLowerCase())
  }
  if (i < 0 || i >= s.length) return { specs: s }
  return { specs: s.filter((_, j) => j !== i), removed: s[i] }
}

/** Status board: one numbered line per spec (numbers match `remove <n>`). */
export function formatChecklist(specs: Spec[]): string {
  if (!specs.length) return 'no specs · add with the knowledge spec action'
  return specs.map((x, i) => {
    const t = oneLine(x.text)
    return `○ ${i + 1}. ${x.name ? `${x.name} [doc]` : t.length > 60 ? `${t.slice(0, 59)}…` : t}`
  }).join('\n')
}
