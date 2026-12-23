/** Scan coherent floor boundaries instead of treating the strongest horizontal
 * edge (often a rug, window sill or print) as a metric measurement. */
type Line = { y: number; k: number; score: number; support: number }
type Corner = { x: number; y: number; a: Line; b: Line }
type Estimate = { corner?: Corner; flat?: Line }
const clip = (n: number) => Math.max(0, Math.min(1, n))
export function floorLines(gray: Float32Array, w: number, h: number): Estimate {
  const map = new Float32Array(w * h)
  const band = Math.max(2, Math.round(h * 0.019))
  for (let y = band; y < h - band; y++)
    for (let x = 0; x < w; x++) {
      const at = y * w + x
      const near = gray[at - w] - gray[at + w]
      const far = gray[at - band * w] - gray[at + band * w]
      const amp = Math.abs(near) * 0.46 + Math.abs(far) * 0.54
      const brighter = far >= 0 ? 1 : 0.79
      map[at] = clip((amp - 5) / 63) * brighter
    }
  const at = (x: number, y: number) => {
    const k = y * w + x
    return y < band || y >= h - band ? 0 : Math.max(map[k], map[k - w] * 0.83, map[k + w] * 0.83)
  }
  const search = (side: number): Line[] => {
    const ranked: Line[] = []
    const x0 = Math.floor(w * (side < 0 ? 0.035 : side > 0 ? 0.56 : 0.09)),
      x1 = Math.floor(w * (side < 0 ? 0.44 : side > 0 ? 0.965 : 0.91))
    const n = x1 - x0
    for (let s = side === 0 ? -4 : 5; s <= (side === 0 ? 4 : 76); s++) {
      const k = s * 0.01 * (side || 1)
      for (let yc = Math.round(0.42 * h); yc <= 0.795 * h; yc++) {
        let total = 0,
          strong = 0,
          coverage = 0
        let y = yc + (k * (x0 - w * 0.5) * h) / w
        const step = (k * h) / w
        for (let x = x0; x < x1; x++, y += step) {
          const hit = at(x, Math.round(y))
          total += hit
          if (hit > 0.25) coverage++
          if (hit > 0.65) strong++
        }
        const support = coverage / n
        if (support < 0.14) continue
        const prior = 1 / (1 + 8 * (yc / h - 0.62) ** 2)
        const score = ((total + 0.29 * coverage + 0.13 * strong) / n) * prior
        ranked.push({ k, score, y: yc / h, support })
      }
    }
    ranked.sort((a, b) => b.score - a.score)
    return ranked.slice(0, 21)
  }
  const a = search(-1),
    b = search(1),
    flat = search(0)[0]
  let corner: Corner | undefined,
    best = 0
  for (const left of a)
    for (const right of b) {
      const x = 0.5 + (left.y - right.y) / (right.k - left.k)
      const y = left.y + (x - 0.5) * left.k
      if (
        x < 0.16 ||
        x > 0.84 ||
        y < 0.43 ||
        y > 0.76 ||
        left.k > -0.1 ||
        right.k < 0.1 ||
        left.support < 0.21 ||
        right.support < 0.21
      )
        continue
      const centrality = 1 - 0.47 * Math.abs(x - 0.5)
      const score = Math.sqrt(left.score * right.score) * centrality
      if (score > best) {
        best = score
        corner = { x, y, a: left, b: right }
      }
    }
  if (best < Math.max(0.27, (flat?.score ?? 0) * 1.16)) corner = undefined
  return { corner, flat }
}
