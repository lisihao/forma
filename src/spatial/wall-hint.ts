import { calibrate, type Calibration } from './interior'
import { floorLines } from './room-lines'

/**
 * Estimate a front-facing back-wall/floor junction from long, nearly axis-aligned
 * contrast boundaries. Coordinates are normalized. Focal length, horizon and
 * physical scale are guesses, not measurements; users must be able to edit them.
 * Textured, occluded, tilted or non-front-facing rooms can fail or mislead this heuristic.
 */
export function wallHint(
  img: Pick<ImageData, 'width' | 'height' | 'data'>,
  widthMetres: number,
  depthMetres: number,
): { lens: Calibration; detected: boolean; note: string } {
  if (
    !img ||
    !Number.isInteger(img.width) ||
    !Number.isInteger(img.height) ||
    img.width < 1 ||
    img.height < 1 ||
    img.width * img.height > 100_000_000 ||
    !img.data ||
    img.data.length !== img.width * img.height * 4
  ) {
    throw new Error('图片像素数据或尺寸无效')
  }
  if (
    !Number.isFinite(widthMetres) ||
    widthMetres <= 0 ||
    !Number.isFinite(depthMetres) ||
    depthMetres <= 0
  ) {
    throw new Error('房间宽度和深度必须是正的有限数值')
  }
  const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
  const imageAspect = img.width / img.height
  const aspect = clamp(imageAspect, 0.27, 4.5)
  const aspectNote = aspect !== imageAspect ? ' 图片长宽比超出支持范围，已使用近似比例。' : ''
  const initial = (left: number, right: number, floor: number): Calibration => {
    const span = right - left
    // Assume approximately 1.45 m eye height. Keep the nearest usable floor in front of the lens.
    const horizon = clamp(floor - (1.45 / widthMetres) * span * aspect, 0.03, floor - 0.06)
    const focal = clamp(Math.max(0.84, ((depthMetres + 1.1) / widthMetres) * span), 0.35, 2.95)
    return { left, right, floor, horizon, center: (left + right) / 2, focal, aspect }
  }
  const fallback = () => ({
    lens: initial(0.18, 0.82, 0.68),
    detected: false,
    note:
      '未能可靠找到后墙边缘；已给出初值。请手动校准后墙、地面、地平线和焦距，物理尺度仅为估计。' +
      aspectNote,
  })
  const scale = Math.max(1, Math.ceil(Math.max(img.width, img.height) / 256))
  const w = Math.floor(img.width / scale),
    h = Math.floor(img.height / scale)
  if (w < 32 || h < 32) return fallback()
  const gray = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * scale * img.width + x * scale) * 4
      const alpha = img.data[i + 3] / 255
      gray[y * w + x] =
        (img.data[i] * 0.299 + img.data[i + 1] * 0.587 + img.data[i + 2] * 0.114) * alpha +
        255 * (1 - alpha)
    }
  const { corner, flat } = floorLines(gray, w, h)
  if (corner) {
    const { x, y, a, b } = corner
    // Each line belongs to one of two orthogonal walls. Estimate their
    // horizontal vanishing points for different trial horizons, and select
    // the lens consistent with a standing observer at about 1.45 metres.
    const useLeft = x >= 0.5
    const left = useLeft ? 0.048 : x,
      right = useLeft ? x : 0.952
    const k = useLeft ? a.k : b.k
    const floor = y + (left - x) * k
    const rise = (right - left) * k
    let pick: Calibration | undefined,
      score = Infinity
    for (let i = 3; i < Math.min(a.y, b.y, floor, floor + rise) * 100 - 5; i++) {
      const horizon = i / 100
      const f = Math.sqrt(((a.y - horizon) * (b.y - horizon)) / -a.k / b.k)
      if (f < 0.29 || f > 2.35 || floor > 0.96 || floor + rise > 0.96) continue
      const lens = { left, right, center: 0.5, floor, rise, horizon, focal: f, aspect }
      try {
        const c = calibrate(
          { w: widthMetres, d: depthMetres, obstacles: [], route: [], clearance: 0.9 },
          lens,
        )
        if (c.z > -0.55 || c.y < 0.66 || c.y > 2.85) continue
        const s = Math.abs(c.y - 1.45) + Math.abs(horizon - 0.46) * 0.18
        if (s < score) {
          pick = lens
          score = s
        }
      } catch {
        continue
      }
    }
    if (pick)
      return {
        lens: pick,
        detected: true,
        note:
          '检测到两段相交的墙脚线，暂以较长一面为后墙。假设两面墙垂直、视高约 1.45 米，请按实测宽度与墙角校正。' +
          aspectNote,
      }
  }
  const row = new Float32Array(h)
  for (let y = Math.ceil(h * 0.38); y < Math.floor(h * 0.9); y++) {
    let sum = 0,
      n = 0
    for (let x = Math.ceil(w * 0.15); x < w * 0.85; x++) {
      sum += Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x])
      n++
    }
    row[y] = sum / n
  }
  // Test prominent horizontal candidates against the two vertical side edges.
  const rows: number[] = []
  for (let y = Math.ceil(h * 0.38) + 1; y < Math.floor(h * 0.9) - 1; y++) {
    if (row[y] >= 8 && row[y] >= row[y - 1] && row[y] > row[y + 1]) rows.push(y)
  }
  rows.sort((a, b) => row[b] - row[a])
  let best: { left: number; right: number; y: number; score: number } | undefined
  for (const y of rows.slice(0, 16)) {
    const top = Math.max(1, Math.floor(y - h * 0.52))
    const bottom = Math.max(top + 1, Math.floor(y - h * 0.035))
    const col = new Float32Array(w)
    for (let x = Math.ceil(w * 0.03); x < Math.floor(w * 0.97); x++) {
      let sum = 0
      for (let yy = top; yy < bottom; yy++) sum += Math.abs(gray[yy * w + x + 1] - gray[yy * w + x - 1])
      col[x] = sum / (bottom - top)
    }
    let left = -1,
      right = -1
    for (let x = Math.ceil(w * 0.03); x < Math.floor(w * 0.48); x++)
      if (left < 0 || col[x] > col[left]) left = x
    for (let x = Math.ceil(w * 0.52); x < Math.floor(w * 0.97); x++)
      if (right < 0 || col[x] > col[right]) right = x
    if (left < 0 || right < 0 || right - left < w * 0.15 || col[left] < 8 || col[right] < 8) continue
    // A wall-floor edge should span much of the proposed wall, not just a distant object.
    let junction = 0
    for (let x = left; x <= right; x++)
      junction += Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x])
    junction /= right - left + 1
    if (junction < 10) continue
    const prior =
      flat && flat.support > 0.58
        ? Math.exp(-Math.abs(y / h - flat.y) * 19)
        : Math.exp(-Math.abs(y / h - 0.64) * 5)
    const score = (Math.min(col[left], col[right]) + junction) * (0.24 + 0.76 * prior)
    if (!best || score > best.score) best = { left, right, y, score }
  }
  if (!best) return fallback()
  return {
    lens: initial(best.left / w, best.right / w, best.y / h),
    detected: true,
    note:
      '已按近似正对后墙、竖线竖直的假设估计边界；地平线、焦距和物理尺度仅为初值，请手动校准。' +
      aspectNote,
  }
}
