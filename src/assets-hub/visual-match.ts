import { createLibrary, samples } from '../../plugins/forge-sculta/artifact'
import { embeddedAssets, githubStore } from './store'

/** A deliberately small, local-only visual comparison. This is not recognition or 3D reconstruction. */
export type Raster = { width: number; height: number; data: Uint8ClampedArray }
export type VisualSignature = { shape: Uint8Array; aspect: number; colors: Float32Array }
export type VisualCandidate = { uri: string; title: string; view: string; signature: VisualSignature }
export type VisualMatch = { uri: string; title: string; score: number; view: string }
const side = 24
const maxImageBytes = 8 * 1024 * 1024

/** Segment a simple foreground using its border background and its largest connected component. */
export function visualSignature(image: Raster): VisualSignature | undefined {
  const { width: w, height: h, data } = image
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 8 ||
    h < 8 ||
    w * h > 262144 ||
    data.length !== w * h * 4
  )
    return
  const edges: number[][] = [[], [], []]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (x !== 0 && y !== 0 && x !== w - 1 && y !== h - 1) continue
      const p = (y * w + x) * 4
      if (data[p + 3] < 16) continue
      for (let c = 0; c < 3; c++) edges[c].push(data[p + c])
    }
  const bg = edges.map((a) => {
    a.sort((x, y) => x - y)
    return a.length ? a[Math.floor(a.length / 2)] : 255
  })
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const p = i * 4,
      alpha = data[p + 3]
    if (alpha < 32) continue
    const d = Math.hypot(data[p] - bg[0], data[p + 1] - bg[1], data[p + 2] - bg[2])
    if (edges[0].length === 0 || d > 36) mask[i] = 1
  }
  const seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h)
  let best: number[] = []
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue
    let head = 0,
      tail = 0
    queue[tail++] = i
    seen[i] = 1
    const group: number[] = []
    while (head < tail) {
      const n = queue[head++]
      group.push(n)
      const x = n % w,
        y = Math.floor(n / w)
      for (const k of [
        x > 0 ? n - 1 : -1,
        x + 1 < w ? n + 1 : -1,
        y > 0 ? n - w : -1,
        y + 1 < h ? n + w : -1,
      ]) {
        if (k >= 0 && mask[k] && !seen[k]) {
          seen[k] = 1
          queue[tail++] = k
        }
      }
    }
    if (group.length > best.length) best = group
  }
  if (best.length < Math.max(25, w * h * 0.008) || best.length > w * h * 0.85) return
  let x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0
  for (const p of best) {
    const x = p % w,
      y = Math.floor(p / w)
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const bw = x1 - x0 + 1,
    bh = y1 - y0 + 1
  if (bw < 5 || bh < 5) return
  const bins = new Uint16Array(side * side),
    counts = new Uint16Array(side * side)
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++)
      counts[
        Math.min(side - 1, Math.floor((y * side) / bh)) * side +
          Math.min(side - 1, Math.floor((x * side) / bw))
      ]++
  const colors = new Float32Array(12)
  for (const p of best) {
    const x = (p % w) - x0,
      y = Math.floor(p / w) - y0
    bins[
      Math.min(side - 1, Math.floor((y * side) / bh)) * side +
        Math.min(side - 1, Math.floor((x * side) / bw))
    ]++
    const r = data[p * 4] / 255,
      g = data[p * 4 + 1] / 255,
      b = data[p * 4 + 2] / 255
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      d = max - min
    if (d < 0.12 || max < 0.15) colors[10 + (max >= 0.5 ? 1 : 0)]++
    else {
      const hue = ((max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 6) % 6
      colors[Math.min(9, Math.floor((hue * 10) / 6))]++
    }
  }
  for (let i = 0; i < colors.length; i++) colors[i] /= best.length
  return {
    shape: Uint8Array.from(bins, (n, i) => (n && n / counts[i] >= 0.2 ? 1 : 0)),
    aspect: bw / bh,
    colors,
  }
}

export function compareVisual(a: VisualSignature, b: VisualSignature): number {
  let intersection = 0,
    union = 0,
    color = 0
  for (let i = 0; i < a.shape.length; i++) {
    if (a.shape[i] || b.shape[i]) union++
    if (a.shape[i] && b.shape[i]) intersection++
  }
  for (let i = 0; i < a.colors.length; i++) color += Math.min(a.colors[i], b.colors[i])
  return (
    0.58 * (union ? intersection / union : 0) +
    0.22 * Math.exp(-Math.abs(Math.log(a.aspect / b.aspect))) +
    0.2 * color
  )
}

/** Multiple views of one URI are merged; tied or near-tied assets are ambiguous. */
export function selectVisualMatch(
  query: VisualSignature,
  candidates: VisualCandidate[],
): VisualMatch | undefined {
  const ranked = new Map<string, VisualMatch>()
  for (const c of candidates) {
    const score = compareVisual(query, c.signature)
    if (!ranked.has(c.uri) || score > ranked.get(c.uri)!.score)
      ranked.set(c.uri, { uri: c.uri, title: c.title, score, view: c.view })
  }
  const best = [...ranked.values()].sort((a, b) => b.score - a.score)
  if (!best[0] || best[0].score < 0.76 || (best[1] && best[0].score - best[1].score < 0.06)) return
  return best[0]
}

async function pixels(source: Blob, signal: AbortSignal): Promise<Raster> {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(source)
  try {
    signal.throwIfAborted()
    if (bitmap.width < 8 || bitmap.height < 8 || bitmap.width * bitmap.height > 40_000_000)
      throw Error('图片尺寸不适合匹配')
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(8, Math.round(bitmap.width * scale)),
      height = Math.max(8, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw Error('浏览器无法读取图片')
    ctx.drawImage(bitmap, 0, 0, width, height)
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  } finally {
    bitmap.close()
  }
}
function quadrant(r: Raster, index: number): Raster {
  const width = Math.floor(r.width / 2),
    height = Math.floor(r.height / 2)
  const data = new Uint8ClampedArray(width * height * 4)
  const ox = (index % 2) * width,
    oy = Math.floor(index / 2) * height
  for (let y = 0; y < height; y++)
    data.set(
      r.data.subarray(((oy + y) * r.width + ox) * 4, ((oy + y) * r.width + ox + width) * 4),
      y * width * 4,
    )
  return { width, height, data }
}

/** Only the embedded or same-origin Forma catalog and validated Sculta reviews are read. */
export async function matchLocalAsset(
  image: { mime: string; data: string },
  signal: AbortSignal,
): Promise<VisualMatch | undefined> {
  signal.throwIfAborted()
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(image.mime) ||
    typeof image.data !== 'string' ||
    image.data.length > Math.ceil(maxImageBytes / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
  )
    return
  let raw: string
  try {
    raw = atob(image.data)
  } catch {
    return
  }
  if (!raw.length || raw.length > maxImageBytes) return
  let input: Raster
  try {
    input = await pixels(
      new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], { type: image.mime }),
      signal,
    )
  } catch (e) {
    if (signal.aborted) throw e
    return
  }
  const query = visualSignature(input)
  if (!query) return
  const store = githubStore(),
    embedded = embeddedAssets()
  const entries = embedded.length ? embedded : await store.search('')
  const library = createLibrary(),
    candidates: VisualCandidate[] = []
  for (const row of entries) {
    signal.throwIfAborted()
    if (row.widget?.type !== 'forge') continue
    const design = row.widget.config?.design
    if (typeof design !== 'string' || !samples.includes(design as (typeof samples)[number])) continue
    try {
      const review = await library.inspect(design)
      signal.throwIfAborted()
      const quad = await pixels(await (await fetch(review.image)).blob(), signal)
      for (const [index, view] of ['front', 'right', 'top', 'iso'].entries()) {
        const signature = visualSignature(quadrant(quad, index))
        if (signature) candidates.push({ uri: row.uri, title: row.title.zh, view, signature })
      }
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  return selectVisualMatch(query, candidates)
}
