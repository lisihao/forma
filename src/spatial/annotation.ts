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

/** Position a projected label in a clipped viewport. Its attachment point must
 * be visible. The preferred side remains available when labels overlap; if it
 * is full, search the complete viewport. Sizes are supplied by the caller so
 * camera movement does not require repeated DOM measurements. */
export function placeProjectedAnnotation(
  viewport: Box2,
  anchor: { x: number; y: number; visible: boolean },
  attachment: { x: number; y: number; visible: boolean },
  size: { w: number; h: number },
  direction: -1 | 1,
  offset: number,
  occupied: readonly Box2[],
) {
  if (
    ![
      viewport.x,
      viewport.y,
      viewport.w,
      viewport.h,
      anchor.x,
      anchor.y,
      attachment.x,
      attachment.y,
      size.w,
      size.h,
      offset,
    ].every(Number.isFinite) ||
    viewport.w < 0 ||
    viewport.h < 0 ||
    size.w <= 0 ||
    size.h <= 0 ||
    offset < 0 ||
    (direction !== -1 && direction !== 1)
  )
    throw Error('投影标注参数无效')
  if (
    !anchor.visible ||
    !attachment.visible ||
    attachment.x < viewport.x ||
    attachment.x > viewport.x + viewport.w ||
    attachment.y < viewport.y ||
    attachment.y > viewport.y + viewport.h
  )
    return
  const w = Math.ceil(size.w),
    h = Math.ceil(size.h)
  if (w > viewport.w || h > viewport.h) return
  // Rounding before reservation makes actual integer CSS transforms respect
  // the same non-overlap test as the returned geometry.
  const minX = viewport.x,
    minY = viewport.y
  const maxX = viewport.x + viewport.w - w,
    maxY = viewport.y + viewport.h - h
  const x = Math.round(Math.max(minX, Math.min(maxX, anchor.x - w / 2)))
  const y = Math.round(Math.max(minY, Math.min(maxY, anchor.y + direction * offset - h / 2)))
  const aim = { x, y, w, h }
  const preferred =
    direction < 0
      ? { x: viewport.x, y: viewport.y, w: viewport.w, h: y + h - viewport.y }
      : { x: viewport.x, y, w: viewport.w, h: viewport.y + viewport.h - y }
  return placeAnnotation(preferred, aim, occupied, 0) ?? placeAnnotation(viewport, aim, occupied, 0)
}
