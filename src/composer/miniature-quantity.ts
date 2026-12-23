import * as THREE from 'three'
import type { GlbPrimitive } from '../spatial/glb'

type Bucket = { positions: number[]; normals: number[]; indices: number[] }
/** A grounded pallet with exactly count separate physical parcels, in metres. */
export function quantityModel(
  count: number,
  color: number,
  seed: number,
  variant: 'carton' | 'crate' | 'unit',
  detail: 'low' | 'high' = 'high',
): GlbPrimitive[] {
  if (!Number.isInteger(count) || count < 0 || count > 24)
    throw Error('Count must be an integer from 0 to 24')
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff) throw Error('Invalid color')
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('Invalid seed')
  if (!['carton', 'crate', 'unit'].includes(variant)) throw Error('Invalid variant')
  if (detail !== 'low' && detail !== 'high') throw Error('Invalid detail')
  const mix = (a: number, b: number, t: number) =>
    new THREE.Color(a).lerp(new THREE.Color(b), t).getHex()
  const buckets = new Map<number, Bucket>()
  function box(x: number, y: number, z: number, w: number, h: number, d: number, c: number) {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(x, y, z)
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal'),
      ix = g.getIndex()!
    let b = buckets.get(c)
    if (!b) {
      b = { positions: [], normals: [], indices: [] }
      buckets.set(c, b)
    }
    const offset = b.positions.length / 3
    for (let i = 0; i < p.count; i++) {
      b.positions.push(p.getX(i), Math.abs(p.getY(i)) < 1e-7 ? 0 : p.getY(i), p.getZ(i))
      b.normals.push(n.getX(i), n.getY(i), n.getZ(i))
    }
    for (let i = 0; i < ix.count; i++) b.indices.push(offset + ix.getX(i))
    g.dispose()
  }
  const wood = 0x9a754b,
    darkWood = 0x6d4f35
  // Two runners support three top planks. Every parcel starts exactly on the top.
  for (const x of [-0.38, 0.38]) box(x, 0.035, 0, 0.13, 0.07, 1.02, darkWood)
  for (const z of [-0.34, 0, 0.34]) box(0, 0.095, z, 1.08, 0.05, 0.3, wood)
  const body =
    variant === 'carton'
      ? mix(color, 0xc49a61, 0.75)
      : variant === 'crate'
        ? mix(color, 0x99734f, 0.8)
        : mix(color, 0xc1c0ac, 0.4)
  const bands =
    variant === 'carton' ? 0xe2c99b : variant === 'crate' ? 0x6d4f35 : mix(color, 0x394b50, 0.6)
  for (let i = 0; i < count; i++) {
    const layer = Math.floor(i / 4),
      slot = i % 4,
      x = slot % 2 === 0 ? -0.235 : 0.235,
      z = slot < 2 ? -0.235 : 0.235,
      y = 0.12 + 0.125 + layer * 0.25,
      strap = x + ((seed % 3) - 1) * 0.012
    box(x, y, z, 0.44, 0.25, 0.44, body)
    // Seams remain visible on a full stack while adjacent parcels stay in contact.
    box(x, y - 0.122, z + 0.222, 0.44, 0.006, 0.005, bands)
    if (variant === 'crate') {
      // Board braces on the visible front and top.
      box(x, y - 0.085, z + 0.222, 0.44, 0.023, 0.005, bands)
      box(x, y + 0.085, z + 0.222, 0.44, 0.023, 0.005, bands)
      box(x, y + 0.127, z, 0.035, 0.005, 0.44, bands)
    } else {
      // A continuous packing strap on the front and over the top.
      box(strap, y, z + 0.222, 0.035, 0.25, 0.005, bands)
      box(strap, y + 0.127, z, 0.035, 0.005, 0.44, bands)
      if (detail === 'high') box(x + 0.12, y + 0.025, z + 0.225, 0.11, 0.065, 0.002, 0xf0e6cd)
    }
  }
  return [...buckets].map(([material, b]) => ({
    positions: new Float32Array(b.positions),
    normals: new Float32Array(b.normals),
    indices: new Uint32Array(b.indices),
    color: material,
    geometryKey: `quantity:${count}:${color}:${seed}:${variant}:${detail}:${material}`,
  }))
}
