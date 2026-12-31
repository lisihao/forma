import type { Finish } from './worker'

// The author supplies the finish colour, not a second layer of dark pigment.
// Recover variations around the neutral value of the Matsynth scan. Retain the
// untouched master so an architectural tile never mutates another widget.
const cache = new WeakMap<Finish, Finish>()
const byte = (x: number) => Math.min(255, Math.max(0, Math.round(x)))
function hash(x: number, y: number) {
  let n = Math.imul(x + 271, 0x1f123bb5) ^ Math.imul(y + 17, 0x5f356495)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296 - 0.5
}

/** Resolve grain, tooling and pores together into the three leased maps. All
 * frequencies wrap. No per-fragment noise, extra textures or shader variants. */
export function surfaceDetail(tile: Finish): Finish {
  const cached = cache.get(tile)
  if (cached) return cached
  const { size: n, material, seed } = tile
  const wood = material === 'oak',
    steel = material === 'brushed_steel'
  const cast = material === 'concrete',
    plaster = material === 'drywall'
  const stone = material === 'stone'
  if (!wood && !steel && !cast && !plaster && !stone) return tile
  const result = {
    ...tile,
    albedo: tile.albedo.slice(),
    normal: tile.normal.slice(),
    surface: tile.surface.slice(),
  }
  const { albedo, normal, surface } = result
  const height = new Float32Array(n * n)
  let mean = 0
  for (let i = 0; i < albedo.length; i += 4) mean += albedo[i + 1]
  mean /= n * n
  const tau = 2 * Math.PI
  for (let y = 0; y < n; y++) {
    const v = (tau * y) / n
    const stripe = hash(seed, y)
    for (let x = 0; x < n; x++) {
      const k = y * n + x,
        i = 4 * k,
        u = (tau * x) / n
      const fine = hash(x + seed, y)
      const cloudy =
        0.48 * Math.sin(u * 3 + Math.sin(v * 2)) +
        0.32 * Math.cos(v * 5 - u) +
        0.2 * Math.sin(11 * u + v * 7)
      const source = (albedo[i + 1] - mean) / 255
      let shade: number, rough: number, h: number
      if (wood) {
        const ring =
          v * 29 +
          1.9 * Math.sin(u + 3 * v) +
          0.62 * Math.sin(2 * u - 8 * v) +
          0.31 * Math.sin(4 * u + 2 * v)
        const fibre = Math.sin(3 * ring + 0.53 * Math.cos(3 * u - v))
        const pore = Math.max(0, Math.sin(ring)) ** 6
        h = 0.024 * fibre - 0.045 * pore + 0.035 * stripe + 0.015 * fine + source * 0.7
        shade = 0.841 + source * 1.84 + 0.035 * cloudy + 0.033 * fibre - 0.104 * pore + stripe * 0.044
        rough = 0.405 + 0.09 * pore + 0.08 * stripe - 0.64 * source + 0.03 * cloudy
      } else if (steel) {
        const brush = stripe + 0.26 * Math.sin(u * 3 + 7 * stripe) + fine * 0.22
        h = brush * 0.021
        shade = 0.946 + brush * 0.059 + source
        rough = 0.296 + brush * 0.108 + 0.031 * cloudy
      } else {
        const pit = fine > (cast ? 0.465 : 0.489) ? 1 : 0
        h = fine * (plaster ? 0.026 : 0.066) - pit * (plaster ? 0.045 : 0.16)
        shade =
          (plaster ? 0.958 : 0.916) +
          source * 1.16 +
          (plaster ? 0.019 : 0.049) * cloudy +
          (plaster ? 0.05 : 0.078) * fine -
          pit * (plaster ? 0.045 : 0.146)
        rough = (stone ? 0.64 : cast ? 0.8 : 0.78) + 0.1 * cloudy - 0.57 * source + 0.12 * fine
      }
      height[k] = h
      albedo[i] = byte(255 * shade)
      albedo[i + 1] = byte(255 * shade - (wood ? 3 : 0))
      albedo[i + 2] = byte(255 * shade - (wood ? 8 : 0))
      surface[k * 2 + 1] = byte(255 * rough)
    }
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = y * n + x,
        i = 4 * k
      const strength = stone ? 0.009 : 0.005
      const dx =
        (normal[i] - 127.5) * strength +
        height[y * n + ((x + n - 1) % n)] -
        height[y * n + ((x + 1) % n)]
      const dy =
        (normal[i + 1] - 127.5) * strength +
        height[((y + 1) % n) * n + x] -
        height[((y + n - 1) % n) * n + x]
      const gain = 127.5 / Math.sqrt(1 + dx * dx + dy * dy)
      normal[i] = byte(127.5 + dx * gain)
      normal[i + 1] = byte(127.5 + dy * gain)
      normal[i + 2] = byte(127.5 + gain)
    }
  cache.set(tile, result)
  return result
}
