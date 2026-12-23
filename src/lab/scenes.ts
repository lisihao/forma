import { solid, type Material, type Solid, type Vec } from '../places/solid'
import { lookAt, type Eye, type Lens, type Spot } from '../places/camera'
import type { Pair } from '../modeling'
import type { Rig } from './gallery'
export type Viewpoint = { yaw: number; zoom: number; focus: number; tilt: number }
export const home = (): Viewpoint => ({ yaw: 0.136, zoom: 1, focus: 0, tilt: 0 })
export const paintings: Pair = [-1.25, 1.25]
const pi = Math.PI
export function galleryEye(v: Viewpoint, aspect: number): Eye {
  const d = 6.25 / v.zoom
  const fov = (2 * Math.atan(Math.max(0.357, 0.424 / aspect)) * 180) / pi
  return lookAt(
    [v.focus + d * Math.sin(v.yaw), 1.54 + v.tilt, d * Math.cos(v.yaw)],
    [v.focus, 1.59 + v.tilt * 0.45, 0.05],
    Math.min(fov, 86),
  )
}
export function fixtures(rig: Rig): Vec[] {
  return paintings.map((x, i) => [x + 0.79 * rig.offsets[i], 2.905, 1.26])
}
export function galleryLens(eye: Eye, rig: Rig, readings: Pair): Lens {
  const spots: Spot[] = fixtures(rig).map((at, i) => ({
    at,
    aim: [paintings[i], 1.64, 0.107],
    angle: 41,
    lux: Math.max(0, readings[i] - 20),
  }))
  return { ...eye, sky: 'grove', studio: true, lights: { ambient: 20, spots } }
}
// The same metre-scale parts, names, texture keys and spot poses feed both backends.
function assembly() {
  const parts: Solid[] = []
  function add(p: Solid, owner?: string, casts = false) {
    parts.push({ ...p, owner, noShadow: !casts })
    return parts[parts.length - 1]
  }
  function box(
    at: Vec,
    size: Vec,
    color: number,
    mat: Material = 'matte',
    r = 0,
    owner?: string,
    casts = false,
  ) {
    return add(solid('box', at, size, color, mat, undefined, r), owner, casts)
  }
  function between(
    a: Vec,
    b: Vec,
    width: number,
    color: number,
    mat: Material,
    owner: string,
    shape: 'tube' | 'capsule' = 'tube',
  ) {
    const [x, y, z] = b.map((v, i) => v - a[i])
    const len = Math.hypot(x, y, z)
    const rot: Vec = [Math.acos(y / len), Math.atan2(x, z), 0]
    return add(
      solid(
        shape,
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
        [width, len, width],
        color,
        mat,
        rot,
        0.001,
      ),
      owner,
    )
  }
  return { parts, add, box, between }
}
export function galleryParts(rig: Rig): Solid[] {
  const { parts, box, between } = assembly()
  const zinc = 0x383735,
    iron = 0x232220,
    oak = 0xaf8c61,
    shadow = 0x241b11
  box([0, 1.78, -0.08], [7.5, 3.86, 0.16], 0xb2a997, 'plaster')
  box([0, -0.075, 3.3], [10, 0.15, 8], 0xcfab7c, 'floor')
  box([0, 3.52, 3.2], [10, 0.16, 7.4], 0x9e998e, 'plaster')
  box([0, 0.038, 0.017], [7.39, 0.076, 0.038], 0x534334, 'wood', 0.003)
  box([0, 0.095, 0.003], [7.39, 0.011, 0.009], 0x51463a)
  for (const side of [-1, 1]) {
    box([3.76 * side, 1.72, 3.45], [0.18, 3.6, 7.2], 0x907960, 'plaster')
    box([3.67 * side, 0.045, 3.4], [0.04, 0.09, 7], 0x765538, 'wood')
    // Recessed slatted oak return walls and brass reveals.
    box([3.51 * side, 1.73, 0.072], [0.36, 3.46, 0.145], 0x513b29, 'wood')
    for (let i = 0; i < 6; i++)
      box([(3.36 + i * 0.055) * side, 1.74, 0.155], [0.037, 3.46, 0.053], 0xceab80, 'wood', 0.002)
    box([3.314 * side, 1.74, 0.068], [0.009, 3.46, 0.141], 0xad8957, 'brass')
  }
  box([0, 3.37, 0.047], [7.4, 0.145, 0.1], 0x635b4b, 'steel')
  box([0, 3.403, 0.108], [7.4, 0.022, 0.05], 0xbeab88, 'brass')
  box([0, 3.239, 1.45], [7.68, 0.053, 0.057], iron, 'steel', 0.003)
  box([0, 3.218, 1.45], [7.68, 0.008, 0.066], zinc, 'steel')
  for (const x of [-2.95, 0, 2.95]) box([x, 3.32, 1.45], [0.022, 0.205, 0.022], iron, 'steel')
  for (const [i, x] of paintings.entries()) {
    const owner = 'art' + i
    const w = 1.56,
      h = 1.225,
      y = 1.64
    // Backing casts a single shadow. Thin moulding layers provide real parallax on inspection.
    box([x, y, 0.056], [w + 0.165, h + 0.165, 0.095], 0x342619, 'wood', 0.006, owner, true)
    box([x, y, 0.105], [w + 0.145, h + 0.145, 0.025], 0x83582c, 'wood', 0.006, owner)
    box([x, y, 0.119], [w + 0.137, h + 0.137, 0.019], 0xb78a4c, 'brass', 0.005, owner)
    box([x, y, 0.13], [w + 0.121, h + 0.121, 0.013], shadow, 'matte', 0.001, owner)
    box([x, y, 0.136], [w + 0.113, h + 0.113, 0.014], 0x996434, 'wood', 0.003, owner)
    box([x, y, 0.145], [w + 0.063, h + 0.063, 0.016], 0xebc286, 'brass', 0.003, owner)
    box([x, y, 0.155], [w + 0.047, h + 0.047, 0.011], 0x3d2b19, 'wood', 0.001, owner)
    box([x, y, 0.16], [w + 0.033, h + 0.033, 0.009], 0xb99b63, 'brass', 0.002, owner)
    const face = box([x, y, 0.168], [w, h, 0.009], 0xf1e4cc, 'matte', 0.001, owner)
    face.print = i === 0 ? 'wheat' : 'irises'
    // Wall label with engraved lines.
    const tx = x + (i === 0 ? -1 : 1) * 1.085
    box([tx, 1.166, 0.012], [0.21, 0.145, 0.021], 0xf8f5e9, 'paper', 0.002, owner, true)
    for (let k = 0; k < 5; k++) {
      const line = [0.116, 0.15, 0.087, 0.14, 0.105][k]
      box(
        [tx - 0.084 + line / 2, 1.204 - 0.017 * k, 0.023],
        [line, k === 0 ? 0.006 : 0.002, 0.0014],
        0x4e4c43,
        'ink',
        0,
        owner,
      )
    }
    const head = fixtures(rig)[i],
      name = 'lamp' + i
    const hz: Vec = [head[0], 3.127, 1.45],
      aim: Vec = [x, 1.64, 0.17]
    box([head[0], 3.193, 1.45], [0.185, 0.069, 0.078], iron, 'steel', 0.007, name)
    between([hz[0], 3.2, 1.45], hz, 0.04, zinc, 'steel', name)
    const point = (t: number) => head.map((a, j) => a + (aim[j] - a) * t) as Vec
    between(hz, point(-0.116), 0.068, zinc, 'steel', name)
    between(point(-0.15), point(-0.001), 0.163, iron, 'steel', name)
    between(point(-0.155), point(-0.141), 0.157, 0x59574f, 'steel', name)
    between(point(-0.032), point(-0.024), 0.165, 0xa88756, 'brass', name)
    between(point(-0.003), point(0.001), 0.14, 0xd6bd8b, 'brass', name)
    between(point(0.001), point(0.004), 0.12, 0xfff9e9, 'light', name)
  }
  // A low museum seat gives the user parallax and a familiar scale.
  box([0.07, 0.357, 2.055], [2.12, 0.092, 0.59], oak, 'wood', 0.014, 'bench', true)
  box([0.07, 0.427, 2.055], [2.04, 0.089, 0.548], 0xa9754b, 'leather', 0.033, 'bench', true)
  for (const x of [-0.735, 0.875]) {
    box([x, 0.16, 2.055], [0.074, 0.322, 0.5], 0x58402e, 'wood', 0.003, 'bench', true)
    box([x, 0.022, 2.055], [0.099, 0.043, 0.508], zinc, 'steel', 0.003, 'bench')
  }
  return parts
}
export const pivot: Vec = [0, 1.12, 0.12]
export function pendulumEnd(length: number, theta: number): Vec {
  return [length * Math.sin(theta), pivot[1] - length * Math.cos(theta), pivot[2]]
}
export function clockParts(length: number, theta: number) {
  const { parts, box, between, add } = assembly()
  const oak = 0x875633,
    gold = 0xc99a50,
    ink = 0x332e26
  box([0, 0.46, -0.72], [16, 6, 0.15], 0x85816d, 'plaster')
  box([0, -0.186, 1.2], [16, 0.2, 7.4], 0x9f7851, 'wood')
  box([0, -0.041, 0.09], [1.04, 0.09, 0.52], oak, 'wood', 0.018, 'base', true)
  box([0, 0.012, 0.09], [0.981, 0.033, 0.461], 0x302b22, 'steel', 0.008, 'base')
  box([0, 0.035, 0.09], [0.96, 0.016, 0.444], gold, 'brass', 0.005, 'base')
  for (const x of [-0.415, 0.415]) {
    box([x, 0.595, -0.071], [0.054, 1.12, 0.055], ink, 'steel', 0.008, 'rack', true)
    box([x, 0.57, -0.038], [0.012, 1.04, 0.008], gold, 'brass', 0.002, 'rack')
    for (const h of [0.076, 1.116])
      between([x, h - 0.03, -0.07], [x, h + 0.03, -0.07], 0.088, gold, 'brass', 'rack')
  }
  box([0, 1.168, -0.021], [1.05, 0.074, 0.213], oak, 'wood', 0.012, 'rack', true)
  box([0, 1.208, -0.021], [0.98, 0.009, 0.195], gold, 'brass', 0.003, 'rack')
  box([0, 0.941, -0.076], [0.79, 0.426, 0.062], oak, 'wood', 0.008, 'rack', true)
  box([0, 0.941, -0.042], [0.773, 0.41, 0.016], gold, 'brass', 0.003, 'rack')
  box([0, 0.941, -0.026], [0.756, 0.393, 0.018], ink, 'matte', 0.002, 'rack').print = 'dial'
  between([0, 1.12, -0.02], pivot, 0.059, ink, 'steel', 'rack')
  between([0, 1.12, 0.108], [0, 1.12, 0.145], 0.039, gold, 'brass', 'rack')
  for (const x of [-0.45, 0.45])
    for (const z of [-0.08, 0.268]) between([x, -0.102, z], [x, -0.072, z], 0.06, ink, 'steel', 'base')
  const end = pendulumEnd(length, theta)
  between(pivot, end, 0.008, gold, 'brass', 'bob')
  add(solid('oval', end, [0.076, 0.076, 0.076], 0xd9ac60, 'brass'), 'bob', true)
  return parts
}
export function clockLens(v: Viewpoint, aspect: number): Lens {
  const d = 2.18 / v.zoom
  return {
    ...lookAt(
      [d * Math.sin(v.yaw + 0.18), 0.73 + v.tilt, d * Math.cos(v.yaw + 0.18)],
      [0, 0.57, 0.055],
      Math.min(91, Math.max(43, 42 / aspect)),
    ),
    sky: 'grove',
    studio: true,
    lights: {
      ambient: 44,
      spots: [
        { at: [-0.65, 1.64, 1.2], aim: [0, 0.53, 0], angle: 37, lux: 210 },
        { at: [0.78, 0.98, 0.88], aim: [0, 0.67, 0], angle: 36, lux: 95 },
      ],
    },
  }
}
