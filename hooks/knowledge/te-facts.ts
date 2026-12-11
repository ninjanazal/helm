/** TokenEconomizer repo facts: pure matching helpers, no I/O. */

/** A git remote URL in any common form as `host/owner/repo`. */
export function normRemote(url: string): string {
  return url.trim().replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+):(?!\d+\/)/, '$1/').replace(/\.git$/, '').replace(/\/+$/, '')
}

/** Index of the repo.json whose `remote` matches this git remote, or -1. */
export function matchRepo(remote: string, repoJsons: string[]): number {
  const want = normRemote(remote)
  return repoJsons.findIndex(j => {
    try { return (JSON.parse(j) as { remote?: unknown }).remote === want } catch { return false }
  })
}

/** True when `s` appears in the claim as a whole path token. */
const has = (claim: string, s: string): boolean =>
  new RegExp(`(^|[\\s/\`"'])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\w-]|\\.(?!\\w))`).test(claim)

/** Claims from an injection.json, keyed by each file their text names. */
export function factsFor(injectionJson: string, files: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  try {
    const facts = (JSON.parse(injectionJson) as { facts?: unknown }).facts
    if (!facts || typeof facts !== 'object') return out
    for (const v of Object.values(facts)) {
      const claim = v && typeof v === 'object' ? (v as { claim?: unknown }).claim : undefined
      if (typeof claim !== 'string') continue
      for (const f of files) if (has(claim, f) || has(claim, f.split('/').pop()!)) out.set(f, [...(out.get(f) ?? []), claim])
    }
  } catch { return new Map() }
  return out
}
