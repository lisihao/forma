import type { Vec } from '../places/solid'

/** Samples the graph F(x,y,z) = y - height(x,z); F is not a distance field. */
export type HeightField = {
  height: (x: number, z: number) => number
  color: (x: number, y: number, z: number, normal: Vec) => number
}
export type Cloud = { positions: Float32Array; colors: Uint8Array; radii: Float32Array }

export function sampleSurface(field: HeightField, extent: number, count: number): Cloud {
  if (
    !field ||
    typeof field.height !== 'function' ||
    typeof field.color !== 'function' ||
    !Number.isFinite(extent) ||
    extent < 1e-12 ||
    extent > 10000 ||
    !Number.isInteger(count) ||
    count < 2 ||
    count > 512
  )
    throw Error('Invalid surface sampling parameters')
  const n = count * count,
    step = (2 * extent) / (count - 1)
  const heights = new Float64Array(n)
  const positions = new Float32Array(n * 3),
    colors = new Uint8Array(n * 3),
    radii = new Float32Array(n)
  for (let iz = 0; iz < count; iz++)
    for (let ix = 0; ix < count; ix++) {
      const y = field.height(-extent + ix * step, -extent + iz * step)
      if (!Number.isFinite(y) || Math.abs(y) > 1000000) throw Error('Invalid surface height')
      heights[iz * count + ix] = y
    }
  for (let iz = 0; iz < count; iz++)
    for (let ix = 0; ix < count; ix++) {
      const i = iz * count + ix,
        x = -extent + ix * step,
        z = -extent + iz * step,
        y = heights[i]
      const x0 = Math.max(0, ix - 1),
        x1 = Math.min(count - 1, ix + 1)
      const z0 = Math.max(0, iz - 1),
        z1 = Math.min(count - 1, iz + 1)
      const dx = (heights[iz * count + x1] - heights[iz * count + x0]) / ((x1 - x0) * step)
      const dz = (heights[z1 * count + ix] - heights[z0 * count + ix]) / ((z1 - z0) * step)
      const length = Math.hypot(dx, 1, dz)
      const normal: Vec = [-dx / length, 1 / length, -dz / length]
      const color = field.color(x, y, z, normal)
      if (!Number.isFinite(length) || !Number.isInteger(color) || color < 0 || color > 0xffffff)
        throw Error('Invalid surface color or normal')
      positions.set([x, y, z], i * 3)
      colors.set([(color >> 16) & 255, (color >> 8) & 255, color & 255], i * 3)
      // Cover the diagonal of a grid cell, including its height variation.
      radii[i] = step * 0.8 * length
    }
  return { positions, colors, radii }
}

/** Exact cross-section of the implicit plane y = m x at sample P=(0,1).
 * The field scale changes independently of the geometry. */
export function planeReading(slope: number, gain: number) {
  if (![slope, gain].every(Number.isFinite) || Math.abs(slope) > 3 || gain <= 0 || gain > 10)
    throw RangeError('坡度或倍率超出范围')
  return {
    field: gain,
    distance: 1 / Math.hypot(1, slope),
    foot: [slope / (1 + slope * slope), (slope * slope) / (1 + slope * slope)],
  }
}
