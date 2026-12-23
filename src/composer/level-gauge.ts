import * as THREE from 'three'
import type { GlbPrimitive } from '../spatial/glb'

type Bucket = { color: number; positions: number[]; normals: number[]; indices: number[] }
/** Reusable opaque laboratory-style gauge. Coordinates and dimensions are metres. */
export function levelGauge(
  level: number,
  color: number,
  seed: number,
  detail: 'low' | 'high' = 'high',
): GlbPrimitive[] {
  if (!Number.isFinite(level) || level < 0 || level > 1) throw Error('Level must be between 0 and 1')
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff) throw Error('Invalid color')
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('Invalid seed')
  if (detail !== 'low' && detail !== 'high') throw Error('Invalid detail')
  const high = detail === 'high',
    segments = high ? 32 : 12,
    buckets = new Map<string, Bucket>()
  const silver = 0xc9d1d0,
    light = 0xe8e9e3,
    dark = 0x626f72,
    back = 0x9aadae
  const accent = [0x9aa9a9, 0xb8a88e, 0x8c9fa9][seed % 3]
  function add(role: string, colorValue: number, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0) {
    geometry.translate(x, y, z)
    const p = geometry.getAttribute('position'),
      n = geometry.getAttribute('normal'),
      index = geometry.getIndex()
    let b = buckets.get(role)
    if (!b) {
      b = { color: colorValue, positions: [], normals: [], indices: [] }
      buckets.set(role, b)
    }
    if (b.color !== colorValue) throw Error('Inconsistent gauge material')
    const offset = b.positions.length / 3
    for (let i = 0; i < p.count; i++) {
      b.positions.push(p.getX(i), p.getY(i), p.getZ(i))
      b.normals.push(n.getX(i), n.getY(i), n.getZ(i))
    }
    if (index) for (let i = 0; i < index.count; i++) b.indices.push(offset + index.getX(i))
    else for (let i = 0; i < p.count; i++) b.indices.push(offset + i)
    geometry.dispose()
  }
  function cylinder(
    role: string,
    c: number,
    x: number,
    y: number,
    z: number,
    rTop: number,
    rBottom: number,
    h: number,
    n = segments,
  ) {
    add(role, c, new THREE.CylinderGeometry(rTop, rBottom, h, n), x, y, z)
  }
  function box(
    role: string,
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    add(role, c, new THREE.BoxGeometry(w, h, d), x, y, z)
  }
  function lathe(role: string, c: number, profile: number[][]) {
    add(
      role,
      c,
      new THREE.LatheGeometry(
        profile.map(([x, y]) => new THREE.Vector2(x, y)),
        segments,
      ),
    )
  }
  // Layered, chamfered spun-metal foot; the bottom touches the ground.
  lathe('base', silver, [
    [0, 0],
    [0.31, 0],
    [0.36, 0.018],
    [0.38, 0.038],
    [0.38, 0.095],
    [0.35, 0.125],
    [0.3, 0.14],
    [0, 0.14],
  ])
  cylinder('dark', dark, 0, 0.145, 0, 0.3, 0.3, 0.015)
  cylinder('trim', light, 0, 0.161, 0, 0.29, 0.3, 0.018)
  cylinder('accent', accent, 0, 0.184, 0, 0.245, 0.27, 0.028)
  cylinder('trim', light, 0, 0.211, 0, 0.23, 0.245, 0.026)
  // A matte rear panel and freestanding rods suggest a transparent vessel without alpha.
  box('back', back, 0, 1.04, -0.225, 0.38, 1.61, 0.018)
  for (const x of [-0.23, 0.23])
    for (const z of [-0.17, 0.17]) {
      cylinder('frame', silver, x, 1.065, z, 0.014, 0.014, 1.77, high ? 12 : 8)
      if (high) cylinder('highlight', light, x - 0.004, 1.065, z + 0.007, 0.003, 0.003, 1.72, 6)
    }
  // 0..1 liquid occupies a 1.60 m range, independent of the fixed frame.
  if (level > 0) {
    const h = 1.6 * level
    cylinder('liquid', color, 0, 0.235 + h / 2, 0, 0.175, 0.175, h)
  }
  cylinder('accent', accent, 0, 0.225, 0, 0.215, 0.215, 0.02)
  // Solid back rail carries calibrated ticks and stays readable at any fill.
  box('scale', dark, -0.325, 1.035, 0.2, 0.034, 1.62, 0.025)
  const steps = high ? 20 : 10
  for (let i = 0; i <= steps; i++) {
    const major = i % (high ? 5 : 2) === 0,
      w = major ? 0.105 : 0.065
    box('marks', light, -0.307 + w / 2, 0.235 + (i * 1.6) / steps, 0.218, w, 0.008, 0.012)
  }
  // Raised, visibly open mouth assembly. Its top is always exactly 2.10 m.
  lathe('crown', silver, [
    [0.18, 1.95],
    [0.23, 1.95],
    [0.25, 1.97],
    [0.25, 2.005],
    [0.23, 2.025],
    [0.19, 2.025],
    [0.19, 2.005],
    [0.22, 2.005],
    [0.225, 1.99],
    [0.18, 1.99],
  ])
  lathe('accent', accent, [
    [0.18, 2.025],
    [0.245, 2.025],
    [0.245, 2.045],
    [0.18, 2.045],
    [0.18, 2.025],
  ])
  // Thin top framing stays hollow across the center.
  box('trim', light, 0, 2.075, -0.22, 0.44, 0.05, 0.022)
  for (const x of [-0.225, 0.225]) box('trim', light, x, 2.075, 0, 0.022, 0.05, 0.44)
  const out: GlbPrimitive[] = []
  for (const [role, b] of buckets)
    out.push({
      positions: new Float32Array(b.positions),
      normals: new Float32Array(b.normals),
      indices: new Uint32Array(b.indices),
      color: b.color,
      geometryKey: `gauge:${role}:${level}:${color}:${seed}:${detail}`,
    })
  return out
}
