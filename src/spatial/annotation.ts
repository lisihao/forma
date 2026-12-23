/** Project scene labels to the nearest free rectangle. This is a screen-space
 * problem: no move can change the referenced object's physical coordinates. */
export type Box2 = { x: number; y: number; w: number; h: number }
export function placeAnnotation(bounds: Box2, aim: Box2, occupied: readonly Box2[], gap = 8) {
  if (
    occupied.length > 64 ||
    ![bounds, aim, ...occupied].every(
      (r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w >= 0 && r.h >= 0,
    ) ||
    !Number.isFinite(gap) ||
    gap < 0
  )
    throw Error('标注布局参数无效')
  const right = bounds.x + bounds.w - aim.w,
    bottom = bounds.y + bounds.h - aim.h
  if (right < bounds.x || bottom < bounds.y) return
  const xs = [aim.x, bounds.x, right],
    ys = [aim.y, bounds.y, bottom]
  for (const b of occupied) {
    xs.push(b.x - aim.w - gap, b.x + b.w + gap)
    ys.push(b.y - aim.h - gap, b.y + b.h + gap)
  }
  const unique = (values: number[], low: number, high: number) =>
    new Set(values.map((n) => Math.max(low, Math.min(high, n))))
  const vx = unique(xs, bounds.x, right),
    vy = unique(ys, bounds.y, bottom)
  let best = Infinity,
    result: Box2 | undefined
  for (const x of vx)
    for (const y of vy) {
      const cost = (x - aim.x) ** 2 + (y - aim.y) ** 2
      if (cost >= best) continue
      if (
        occupied.some(
          (b) =>
            x < b.x + b.w + gap &&
            x + aim.w + gap > b.x &&
            y < b.y + b.h + gap &&
            y + aim.h + gap > b.y,
        )
      )
        continue
      result = { ...aim, x, y }
      best = cost
    }
  return result
}
