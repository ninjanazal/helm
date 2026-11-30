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

const BRAILLE = [[0x01, 0x02, 0x04, 0x40], [0x08, 0x10, 0x20, 0x80]]

/** A braille line chart, `h` rows of `w` cells, top row first: the newest of `values` at the right edge, scaled min..max (0..100 by default). */
export function brailleLine(values: number[], w: number, h: number, max = 100, min = 0): string[] {
  const pw = w * 2, ph = h * 4
  const bits = new Array<number>(w * h).fill(0)
  const set = (x: number, y: number) => {
    x = Math.round(x)
    y = Math.round(y)
    if (x < 0 || y < 0 || x >= pw || y >= ph) return
    bits[(y >> 2) * w + (x >> 1)] |= BRAILLE[x & 1][y & 3]
  }
  const yOf = (p: number) => ph - 1 - Math.round(((Math.min(max, Math.max(min, p)) - min) / (max - min || 1)) * (ph - 1))
  const v = values.slice(-pw)
  const x0 = pw - v.length
  v.forEach((p, i) => {
    const y = yOf(p)
    if (!i) return set(x0, y)
    const px = x0 + i - 1, py = yOf(v[i - 1])
    const n = Math.max(1, Math.abs(y - py))
    for (let k = 0; k <= n; k++) set(px + k / n, py + ((y - py) * k) / n)
  })
  return Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, c) => (bits[r * w + c] ? String.fromCharCode(0x2800 + bits[r * w + c]) : ' ')).join(''))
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
