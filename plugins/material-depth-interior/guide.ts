// The capture convention and visibility test follow Janek Mann's MIT
// depth-interior-mapping. This is a browser implementation. No Python,
// training, native libraries or service are required to bake a guide.
export const offsetsX = [-1.5, -0.5, 0, 0.5, 1.5]
export const offsetsY = [-2.5, -0.5, 0, 0.5, 2.5]
const side = 96
export type Volume = [number, number, number]
/** Separable lower envelope of squared-distance parabolas in metres. */
function distance(mask: Uint8Array, inside: number, size: Volume) {
  const n = side,
    field = new Float32Array(mask.length)
  for (let i = 0; i < mask.length; i++) field[i] = mask[i] === inside ? 0 : 1e6
  const rows = new Float64Array(n),
    sites = new Int32Array(n),
    splits = new Float64Array(n + 1)
  function pass(base: number, stride: number, w: number) {
    let end = 0
    sites[0] = 0
    splits[0] = -Infinity
    splits[1] = Infinity
    for (let i = 0; i < n; i++) rows[i] = field[base + i * stride]
    for (let q = 1; q < n; q++) {
      let border = 0
      for (;;) {
        const p = sites[end]
        border = ((rows[q] - rows[p]) / (w * (q - p)) + q + p) / 2
        if (border > splits[end]) break
        end--
      }
      sites[++end] = q
      splits[end] = border
      splits[end + 1] = Infinity
    }
    let k = 0
    for (let q = 0; q < n; q++) {
      while (splits[k + 1] < q) k++
      const p = sites[k]
      field[base + q * stride] = w * (q - p) * (q - p) + rows[p]
    }
  }
  for (let d = 0; d < 3; d++)
    for (let a = 0; a < n; a++)
      for (let b = 0; b < n; b++) {
        pass(
          d === 0 ? a * n * n + b * n : d === 1 ? a * n * n + b : a * n + b,
          n ** d,
          (size[d] / n) ** 2,
        )
      }
  return field
}
export function distanceGuide(depth: Uint16Array, w: number, h: number, size: Volume) {
  if (depth.length !== 25 * w * h) throw Error('需要 25 张轴向深度图。')
  const n = side,
    mask = new Uint8Array(n ** 3),
    pixel = new Int32Array(n)
  const furthest = new Float32Array(n ** 3)
  for (let tile = 0; tile < 25; tile++)
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n,
        z = t * 65535
      const x0 = offsetsX[tile % 5] * t,
        y0 = offsetsY[Math.floor(tile / 5)] * t
      for (let x = 0; x < n; x++)
        pixel[x] = Math.floor(w * (0.5 + ((x + 0.5) / n - 0.5 - x0) / (1 + t)))
      for (let y = 0; y < n; y++) {
        const row = Math.floor(h * (0.5 + ((y + 0.5) / n - 0.5 - y0) / (1 + t)))
        if (row < 0 || row >= h) continue
        const start = (tile * h + row) * w,
          base = (k * n + y) * n
        for (let x = 0; x < n; x++) {
          if (pixel[x] < 0 || pixel[x] >= w) continue
          const d = depth[start + pixel[x]],
            i = base + x
          if (d > furthest[i]) furthest[i] = d
          if (Math.abs(d - z) * size[2] < 0.074 * 65535) mask[i] = 1
        }
      }
    }
  for (let i = 0; i < mask.length; i++)
    if (furthest[i] > ((Math.floor(i / (n * n)) + 0.5) / n) * 65535) mask[i] = 0
  const positive = distance(mask, 1, size),
    negative = distance(mask, 0, size)
  const guide = new Uint8Array(mask.length)
  for (let i = 0; i < mask.length; i++) {
    const z = Math.floor(i / (n * n)),
      y = Math.floor(i / n) % n,
      x = i % n
    const sdf = Math.min(
      Math.sqrt(positive[i]) - Math.sqrt(negative[i]),
      (Math.min(x + 0.5, n - x - 0.5) * size[0]) / n,
      (Math.min(y + 0.5, n - y - 0.5) * size[1]) / n,
      ((n - z - 0.5) * size[2]) / n,
    )
    guide[i] = Math.max(0, Math.min(255, Math.round(sdf / 0.005) + 48))
  }
  return guide
}
