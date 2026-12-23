import { sampleSurface, type Cloud } from '../fields/surface'
import { createSplats } from '../fields/splats'
import { lookAt, project, type Eye } from '../places/camera'
import type { Vec } from '../places/solid'
import type { Backend, Stats } from './space'
import type { Viewpoint } from './scenes'

const tau = 2 * Math.PI,
  clamp = (v: number) => Math.max(0, Math.min(1, v))
function hash(x: number, z: number) {
  let i = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801)
  i = Math.imul(i ^ (i >>> 15), 2246822519)
  return ((i ^ (i >>> 13)) >>> 0) / 4294967296
}
function noise(x: number, z: number) {
  const ix = Math.floor(x),
    iz = Math.floor(z)
  let tx = x - ix,
    tz = z - iz
  tx = tx * tx * (3 - 2 * tx)
  tz = tz * tz * (3 - 2 * tz)
  return (
    (hash(ix, iz) * (1 - tx) + hash(ix + 1, iz) * tx) * (1 - tz) +
    (hash(ix, iz + 1) * (1 - tx) + hash(ix + 1, iz + 1) * tx) * tz
  )
}
const sq = (x: number) => x * x
function elevation(x: number, z: number) {
  const peak = (u: number, v: number, w: number) => Math.exp(-w * (sq(x - u) + sq(z - v)))
  const ridge =
    1.6 * peak(-1.22, -1.82, 1.22) +
    1.15 * peak(1.65, -2.25, 1.38) +
    0.8 * peak(-2.5, 0.53, 1.2) +
    0.42 * peak(2.6, 1.34, 2)
  const basin = 0.48 * peak(0.05, 0.31, 0.75)
  const rough =
    0.55 * noise(x * 1.28, z * 1.61) +
    0.27 * noise(x * 3 - 18, z * 3) +
    0.12 * noise(x * 7, z * 7) +
    0.06 * noise(x * 22, z * 22)
  let h = 0.13 + ridge * (0.6 + rough) + 0.52 * (rough - 0.5) - basin
  h += 0.085 * Math.sin(x * 2.5 + z * 2) * Math.cos(z * 1.6)
  // A raised gravel shore under the loop keeps the trail out of the lake.
  const a = Math.atan2((z - 0.24) / 0.79, x)
  const distance = Math.hypot(x, (z - 0.24) / 0.79) - routeRadius(a)
  return Math.max(h, 0.076 - 0.83 * Math.abs(distance) + 0.018 * rough)
}
function color(x: number, y: number, z: number, [nx, ny, nz]: Vec) {
  const variation = noise(x * 3, z * 3),
    grain = hash(Math.round(x * 773), Math.round(z * 773)) - 0.5
  const light = 0.52 + 0.7 * Math.max(0, -0.65 * nx + 0.69 * ny + 0.32 * nz)
  const rock = clamp((0.94 - ny) * 3.1 + (y - 0.69) * 1.36 + 0.17 * grain)
  const snow = clamp((y - 1.1) * 4.4 + 0.5 * ny + 0.7 * grain)
  const shore = clamp(1 - y * 13)
  const forest = clamp(0.87 * variation + grain * 0.1)
  const rgb =
    y === 0
      ? [36 + grain * 10, 110 + 34 * variation + 6 * grain, 127 + 30 * variation + 10 * grain]
      : [139, 156, 89].map((base, i) => {
          let c = base * (1 - forest) + [37, 91, 65][i] * forest
          c += ([192, 174, 137][i] - c) * shore
          c += ([125, 119, 113][i] - c) * rock
          c += ([232, 238, 240][i] - c) * snow
          return (c + grain * (18 + 20 * rock)) * light + (1 - light) * [12, 24, 41][i]
        })
  return rgb.reduce((c, v) => (c << 8) | Math.round(255 * clamp(v / 255)), 0)
}
const routeRadius = (a: number) => 1.58 + 0.18 * Math.sin(a * 3 - 0.3) + 0.12 * Math.cos(a * 5)
function routePoint(t: number): Vec {
  const a = t * tau,
    r = routeRadius(a)
  const x = r * Math.cos(a),
    z = 0.24 + r * 0.79 * Math.sin(a)
  return [x, Math.max(0, elevation(x, z)) + 0.045, z]
}
const path = Array.from({ length: 241 }, (_, i) => routePoint(i / 240))
function landscape(size: number) {
  const base = sampleSurface({ height: (x, z) => Math.max(0, elevation(x, z)), color }, 3.85, size)
  const trees: number[] = []
  for (let i = 1; i < 2200; i++) {
    const x = 7.5 * (hash(i, 77) - 0.5),
      z = 7.5 * (hash(i, 78) - 0.5),
      y = elevation(x, z)
    if (
      y < 0.06 ||
      y > 0.68 ||
      noise(2 * x - 5, 2 * z) < 0.38 ||
      path.some((p) => sq(p[0] - x) + sq(p[2] - z) < 0.006)
    )
      continue
    const h = 0.054 + 0.175 * hash(i, 80),
      light = 0.65 + hash(i, 81) * 0.42
    for (let j = 0; j < 7; j++) {
      const f = j / 7,
        shift = h * (1 - f) * 0.2
      trees.push(
        x + shift * (hash(i, j) - 0.5),
        y + f * h,
        z + shift * (hash(i, j + 8) - 0.5),
        h * (0.235 - 0.159 * f),
        (23 + f * 40) * light,
        (47 + f * 58) * light,
        (31 + f * 37) * light,
      )
    }
  }
  const n = base.radii.length + trees.length / 7
  const cloud: Cloud = {
    positions: new Float32Array(3 * n),
    colors: new Uint8Array(3 * n),
    radii: new Float32Array(n),
  }
  cloud.positions.set(base.positions)
  cloud.colors.set(base.colors)
  cloud.radii.set(base.radii)
  for (let i = 0; i < trees.length; i += 7) {
    const j = base.radii.length + i / 7
    cloud.positions.set(trees.slice(i, i + 3), 3 * j)
    cloud.radii[j] = trees[i + 3]
    cloud.colors.set(trees.slice(i + 4, i + 7), 3 * j)
  }
  return cloud
}

export function trailView(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  mode: Backend,
  frame: (s: Stats, eye: Eye, aspect: number) => void,
) {
  const api = createSplats(canvas, mode)
  canvas.dataset.backend = api.kind
  const context = overlay.getContext('2d')!
  let frames = 0,
    eye: Eye,
    aspect = 1,
    high: Cloud | undefined,
    timer = 0
  const low = landscape(139)
  function trace(fraction: number) {
    if (!eye) return
    const w = overlay.width,
      h = overlay.height,
      k = w / overlay.clientWidth
    context.clearRect(0, 0, w, h)
    const projected = path.map((p) => project(eye, p, aspect))
    const line = (amount: number) => {
      context.beginPath()
      for (const [i, p] of projected.entries()) {
        if (i > amount * (path.length - 1)) break
        if (!i) context.moveTo(p.x * w, p.y * h)
        else context.lineTo(p.x * w, p.y * h)
      }
      context.stroke()
    }
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.strokeStyle = '#332718aa'
    context.lineWidth = k * 7
    line(1)
    context.strokeStyle = '#fffdf3'
    context.lineWidth = k * 4.5
    line(1)
    context.strokeStyle = '#d75e24'
    context.lineWidth = k * 2.5
    line(fraction)
    const dot = project(eye, routePoint(fraction), aspect)
    context.beginPath()
    context.arc(dot.x * w, dot.y * h, 7 * k, 0, tau)
    context.fillStyle = '#dc531a'
    context.fill()
    context.lineWidth = 2 * k
    context.strokeStyle = '#fff'
    context.stroke()
  }
  function draw(v: Viewpoint, motion: boolean, fraction: number) {
    clearTimeout(timer)
    const t = performance.now(),
      w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h || document.hidden) return
    const d = 7.22 / v.zoom,
      a = v.yaw + 0.41,
      p = Math.min(1.25, Math.max(0.44, 0.734 + v.tilt))
    aspect = w / h
    eye = lookAt(
      [d * Math.sin(a) * Math.cos(p), d * Math.sin(p) + 0.25, d * Math.cos(a) * Math.cos(p)],
      [0, 0.23, 0],
      Math.min(87, Math.max(43, 39 / aspect)),
    )
    const scale = Math.min(
      1.45,
      (motion ? 0.75 : 1.25) * Math.min(1.4, devicePixelRatio),
      Math.sqrt((motion ? 420000 : 1536000) / (w * h)),
    )
    const width = Math.max(2, Math.min(4096, Math.round(w * scale)))
    const height = Math.max(2, Math.min(4096, Math.round(h * scale)))
    const cloud = motion ? low : (high ??= landscape(380))
    api.draw(cloud, eye, width, height)
    overlay.width = width
    overlay.height = height
    trace(fraction)
    frame(
      {
        kind: api.kind,
        w: width,
        h: height,
        count: cloud.radii.length,
        workers: 0,
        phase: motion ? 'motion' : 'clear',
        frames: ++frames,
        ms: performance.now() - t,
      },
      eye,
      aspect,
    )
    if (motion) timer = window.setTimeout(() => draw(v, false, fraction), 145)
  }
  return {
    draw,
    trace,
    dispose() {
      clearTimeout(timer)
      api.dispose()
      overlay.hidden = true
    },
  }
}
