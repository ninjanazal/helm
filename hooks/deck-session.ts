import { driftGauge, flow, fmtDur, fmtTok, len, level, meter, resetMs, tokenSplit } from './deck-core'
import type { DeckData, Line, Seg } from './deck-core'

/** The session's numbers: the drift bar, the context, 5h and week meters, then cost, tokens and sub agents. */
/** Context percent at which the deck offers a ready /compact line. */
export const COMPACT_AT = 60

/** A ready `/compact keep: …` line from the task, the last edited files and the check; '' without a task. */
export function compactHint(d: Pick<DeckData, 'title' | 'task' | 'check' | 'touched'>): string {
  const goal = d.title ?? d.task
  if (!goal) return ''
  const files = [...new Set((d.touched ?? []).filter(t => t.edited).map(t => t.path.split('/').pop()!))].slice(-3)
  return ['/compact keep: ' + goal, ...(files.length ? ['files ' + files.join(', ')] : []), ...(d.check ? ['check ' + d.check] : [])].join('; ')
}

export function sessionRows(d: Pick<DeckData, 'drift' | 'ctx' | 'compactions' | 'limits' | 'cost' | 'tokens' | 'delegated'> & Partial<Pick<DeckData, 'title' | 'task' | 'check' | 'touched'>>, w: number, now: number): Line[] {
  const narrow = w < 40
  const body: Line[] = [...driftGauge(d.drift.score, w)]
  if (d.ctx) {
    const p = d.ctx.percent ?? (d.ctx.tokens ? (100 * d.ctx.tokens) / d.ctx.window : 0)
    body.push(meter('context', p / 100, w, level(p), [{ t: `${Math.round(p)}%`, c: level(p), b: true }, ...(d.compactions ? [{ t: ' ' + '⟲'.repeat(Math.min(3, d.compactions)), c: 'suggestion' as const }] : [])]))
    const hint = p >= COMPACT_AT ? compactHint(d) : ''
    if (hint) body.push([{ t: hint, c: 'suggestion' }])
  }
  const limit = (label: string, l: { percentUsed: number; resetsAt?: string | number }) => {
    const r = resetMs(l.resetsAt)
    body.push(meter(label, l.percentUsed / 100, w, level(l.percentUsed), [{ t: `${Math.round(l.percentUsed)}%`, c: level(l.percentUsed), b: true }, { t: r && r > now ? ` ↻${fmtDur(r - now)}` : '', d: true }]))
  }
  const five = d.limits.find(l => /five|5h/i.test(l.kind))
  if (five) limit('5h', five)
  const week = d.limits.find(l => /seven|week|7d/i.test(l.kind))
  if (week) limit('week', week)

  const tk = tokenSplit(d.tokens)
  const sep: Seg = { t: narrow ? ' ' : '  ·  ', d: true }
  const tail: Line[] = []
  if (d.cost !== undefined) tail.push([{ t: `$${d.cost.toFixed(2)}`, b: true }])
  if (tk.total > 0) tail.push(narrow
    ? [{ t: '↓', c: 'suggestion' }, { t: fmtTok(tk.in) }, { t: ' ' }, { t: '↑', c: 'suggestion' }, { t: fmtTok(tk.out) }]
    : [{ t: '↓ ', c: 'suggestion' }, { t: fmtTok(tk.in) }, { t: ' in', d: true }, sep, { t: '↑ ', c: 'suggestion' }, { t: fmtTok(tk.out) }, { t: ' out', d: true }])
  if ((d.delegated ?? 0) > 0) tail.push(narrow
    ? [{ t: '⌁', c: 'claude' }, { t: fmtTok(d.delegated!) }]
    : [{ t: '⌁ ', c: 'claude' }, { t: fmtTok(d.delegated!) }, { t: ' agents', d: true }])
  if (tail.length) {
    const line: Line = tail.flatMap((l, i) => (i ? [sep, ...l] : l))
    // one centred row; when it is wider than the pane, the items wrap onto centred rows instead
    const rows = len(line) <= w - 1 ? [line] : flow(tail, w - 1)
    for (const r of rows) body.push([{ t: ' '.repeat(Math.max(0, ((w - 1) - len(r)) >> 1)) }, ...r])
  }
  return body
}
