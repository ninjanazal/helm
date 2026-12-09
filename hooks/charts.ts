import type { Line } from './deck-core'

/** A bar of `▰` cells on a `▱` track: coloured when filled, dim for the track, the threshold mark in the warning colour. */
export function bar(p: number, w: number, c: string, mark?: number): Line {
  const full = Math.round(Math.max(0, Math.min(1, p)) * w)
  const m = mark === undefined ? -1 : Math.min(w - 1, Math.round(mark * w))
  const out: Line = []
  for (let i = 0; i < w; i++) {
    if (i === m && i >= full) out.push({ t: '▰', c: 'warning' })
    else if (i < full) out.push({ t: '▰', c })
    else out.push({ t: '▱', c: 'subtle' })
  }
  return merge(out)
}

/** Joins adjacent segments that share a style into one. */
export function merge(l: Line): Line {
  const out: Line = []
  for (const s of l) {
    const p = out[out.length - 1]
    if (p && p.c === s.c && p.d === s.d && p.b === s.b && p.bg === s.bg) p.t += s.t
    else out.push({ ...s })
  }
  return out
}

/** A light sweeping along a rule while running; a plain thin rule in the subtle colour when idle. */
export function rule(w: number, phase: number | undefined): Line {
  const pos = phase === undefined ? -9 : phase % (w + 6)
  const out: Line = []
  for (let i = 0; i < w; i++) out.push(Math.abs(i - pos) < 3 ? { t: '━', c: 'claude', b: true } : { t: '─', c: 'subtle' })
  return merge(out)
}
