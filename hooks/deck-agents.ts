import type { Line, Seg } from './deck-core'
import type { DeckAgent } from '../types'
import { DEFAULT_ICON, type AgentCard } from './knowledge/agents'

const cells = (l: Line) => l.reduce((a, s) => a + [...s.t].length, 0)

/** Cut a line to w cells; the last kept cell becomes '…' when something was cut. */
function clipTo(l: Line, w: number): Line {
  const out: Line = []
  let left = Math.max(0, w)
  for (const s of l) {
    if (left <= 0) break
    const ch = [...s.t]
    if (ch.length <= left) { out.push(s); left -= ch.length } else { out.push({ ...s, t: ch.slice(0, Math.max(0, left - 1)).join('') + '…' }); left = 0 }
  }
  return out
}

/** One card on one row: mark, name, then model·effort and the first owned file; the name clips last. */
function cardRow(c: AgentCard, workers: DeckAgent[], w: number): Line {
  const mine = workers.filter(x => x.type === c.name)
  const mark: Seg = mine.some(x => x.endedAt === undefined) ? { t: '▸', c: 'claude' } : mine.length ? { t: '✔', c: 'success' } : { t: '○', c: 'subtle' }
  const ic: Seg = { t: c.icon ?? DEFAULT_ICON }
  const model = c.model ? c.model + (c.effort ? '·' + c.effort : '') : ''
  const owned = c.owns.length ? c.owns[0]! + (c.owns.length > 1 ? ` +${c.owns.length - 1}` : '') : ''
  const parts = [model, owned].filter(Boolean)
  for (let n = parts.length; n >= 0; n--) {
    const line: Line = [mark, { t: ' ' }, ic, { t: ' ' }, { t: c.name, b: true }, ...parts.slice(0, n).flatMap(p => [{ t: ' · ', d: true }, { t: p, d: true }])]
    if (cells(line) <= w) return line
  }
  return clipTo([mark, { t: ' ' }, ic, { t: ' ' }, { t: c.name, b: true }], w)
}

/** Created agents as rows: one per card, with the status mark from the workers of the same type. At most `max` rows; the last becomes '+N more' when cards overflow. */
export function createdRows(cards: AgentCard[], workers: DeckAgent[], w: number, max: number): Line[] {
  if (max <= 0 || cards.length === 0) return []
  const capped = cards.length > max
  const rows = (capped ? cards.slice(0, max - 1) : cards).map(c => cardRow(c, workers, w))
  if (capped) rows.push(clipTo([{ t: `+${cards.length - (max - 1)} more`, d: true }], w))
  return rows
}
