export interface Projector {
  pose: [number, number, number, number, number, number, number]
  style: number
  cut: boolean
  exposure: number
  light: number
  assembly?: readonly number[]
}
import type { Room, Point } from './floor'
import type { Pose } from './footprint'
import { packAssembly, type Assembly } from './upholstery'

export type Calibration = {
  /** Normalized image coordinates. Wall anchors are the visible back-wall floor junction. */
  left: number
  right: number
  floor: number
  rise?: number
  horizon: number
  center: number
  focal: number
  aspect: number
}
export const sampleLens: Calibration = {
  left: 218 / 1672,
  right: 1480 / 1672,
  floor: 559 / 941,
  horizon: 222 / 941,
  center: 801 / 1672,
  focal: 1440 / 1672,
  aspect: 1672 / 941,
}
export type SourceLens = {
  x: number
  y: number
  z: number
  u: number
  v: number
  f: number
  aspect: number
  yaw?: number
}
export function calibrate(room: Room, l: Calibration): SourceLens {
  if (
    ![room.w, room.d, ...Object.values(l)].every(Number.isFinite) ||
    l.left < 0 ||
    l.right > 1 ||
    l.right - l.left < 0.15 ||
    l.horizon < 0.02 ||
    l.floor > 0.97 ||
    l.floor - l.horizon < 0.05 ||
    l.floor + (l.rise ?? 0) - l.horizon < 0.05 ||
    l.floor + (l.rise ?? 0) > 0.97 ||
    l.center < 0 ||
    l.center > 1 ||
    l.focal < 0.18 ||
    l.focal > 3 ||
    l.aspect < 0.27 ||
    l.aspect > 4.5
  )
    throw new Error('请检查后墙边界、地平线和镜头焦距')
  // Intersect the two endpoint rays with a plane one metre beneath
  // the camera. The known wall width sets scale; its direction sets yaw.
  const ra = l.aspect / (l.floor - l.horizon),
    rb = l.aspect / (l.floor + (l.rise ?? 0) - l.horizon)
  const a = (l.left - l.center) * ra,
    b = (l.right - l.center) * rb
  const dx = b - a,
    dz = (rb - ra) * l.focal
  const y = room.w / Math.hypot(dx, dz),
    yaw = Math.atan2(-dz, dx)
  const cs = Math.cos(yaw),
    sn = Math.sin(yaw)
  if (!Number.isFinite(y) || Math.abs(yaw) > 1.38)
    throw new Error('墙线与镜头角度不匹配，请校准两个端点')
  return {
    x: y * (sn * ra * l.focal - cs * a),
    y,
    z: room.d - y * (sn * a + cs * ra * l.focal),
    u: l.center,
    v: l.horizon,
    f: l.focal,
    aspect: l.aspect,
    yaw,
  }
}
export type Mode = 'room' | 'plan' | 'inspect'
export type Orbit = {
  mode: Mode
  zoom: number
  slide: number
  panX: number
  panY: number
  angle: number
  pitch: number
}
export const defaultOrbit = (mode: Mode = 'room'): Orbit => ({
  mode,
  zoom: 1,
  slide: 0,
  panX: 0,
  panY: 0,
  angle: -0.34,
  pitch: 0.19,
})
export type Actor = { pose: Pose; model: Assembly; alert: boolean; owner: number }
export type Camera = {
  x: number
  y: number
  z: number
  u: number
  v: number
  f: number
  aspect: number
  mode: Mode
  tilt: number
  yaw?: number
}
export type Point3 = Point & { y: number }
export type XY = { x: number; y: number }
export type FrameSpec = {
  room: Room
  source: SourceLens
  sample: boolean
  orbit: Orbit
  actors: Actor[]
  guides: boolean
  warn: boolean
  debug: boolean
  rightLight?: boolean
  /** Keep a visible conversational close-up alive after the room has settled. */
  attentive?: boolean
  focus?: number
  lockU?: number
  /** Frame a physical target without requiring a photograph-specific camera. */
  framing?: { target: Point3; span: number; height: number; at: XY; orbitDistance?: number }
}
export function lensFor(spec: FrameSpec, aspect: number): Camera {
  const { room, source: s, orbit: o, actors } = spec
  const { mode } = o
  if (mode === 'plan')
    return {
      x: room.w / 2,
      y: 7,
      z: room.d / 2,
      u: 0.5 + o.panX,
      v: 0.49 + o.panY,
      f: Math.min(0.91 / room.w, 0.83 / (aspect * room.d)) * o.zoom,
      aspect,
      mode,
      tilt: 0,
    }
  if (mode === 'inspect') {
    const item = actors[0]?.model
    const width = item?.shape.w ?? 2,
      depth = item?.shape.d ?? 1,
      h = item?.height ?? 0.83
    const radius = Math.hypot(width, depth)
    const distance = radius * 1.72
    return {
      x: 0,
      y: h * 0.49 + distance * Math.sin(o.pitch),
      z: -distance * Math.cos(o.pitch),
      u: 0.5 + o.panX,
      v: 0.484 + o.panY,
      f: Math.min(0.77 / radius, 0.65 / ((h + depth * 0.26) * aspect)) * distance * o.zoom,
      mode,
      aspect,
      tilt: o.pitch,
    }
  }
  // Clamp the crop to the source frame. Moving the physical eye changes
  // parallax at every depth, rather than replacing the projection with a pan.
  const span = Math.max(2.11, ...actors.map((a) => a.model.shape.w))
  // A tall phone must still show both ends of the furniture. The sample room
  // has a material for the floor outside the measured photograph.
  const fit = spec.sample ? Math.min(1.68, 4.09 / span) : 1.45
  const scale =
    Math.max(
      spec.sample ? 1 : Math.min(1, (1.68 * s.aspect) / aspect),
      Math.min(fit, s.aspect / aspect),
    ) * o.zoom
  const yZoom = (scale * aspect) / s.aspect
  const target = actors.find((a) => a.owner === spec.focus) ?? actors[0]
  const yaw = s.yaw ?? 0,
    cs = Math.cos(yaw),
    sn = Math.sin(yaw)
  const aim = target?.pose ?? { x: room.w * 0.5, z: room.d * 0.52 }
  const guideDepth = Math.max(0.4, (aim.z - s.z) * cs - (aim.x - s.x) * sn)
  const screenX = s.u + (s.f * ((aim.x - s.x) * cs + (aim.z - s.z) * sn)) / guideDepth
  const targetX = spec.sample ? Math.max(0.36, Math.min(0.75, screenX + 0.021)) : screenX
  const targetY = spec.sample
    ? 0.618
    : s.v + ((s.y - (target?.model.height ?? 0.8) * 0.39) / guideDepth) * s.f * s.aspect
  const xCenter = scale <= 1 ? 0.5 : Math.max(0.5 / scale, Math.min(1 - 0.5 / scale, targetX))
  const yCenter =
    yZoom < 1
      ? (0.5 - (1 - yZoom) * 0.34) / yZoom
      : Math.max(0.5 / yZoom, Math.min(1 - 0.5 / yZoom, targetY))
  const x = s.x + o.slide * cs
  if (spec.framing) {
    const { target, span, height, at } = spec.framing
    if (spec.framing.orbitDistance !== undefined) {
      // Orbit the subject in three dimensions. This is independent of the
      // actor's head track, which still looks at the original room observer.
      const distance = spec.framing.orbitDistance
      if (
        ![distance, span, height, target.x, target.y, target.z, at.x, at.y].every(Number.isFinite) ||
        distance < 0.2 ||
        distance > 12 ||
        span <= 0 ||
        height <= 0
      )
        throw Error('环绕取景参数无效')
      const azimuth = Math.atan2(s.x - target.x, target.z - s.z) + o.slide
      const f = (distance / Math.max(span, height * aspect)) * o.zoom
      return {
        x: target.x + distance * Math.sin(azimuth),
        y: target.y + 0.085,
        z: target.z - distance * Math.cos(azimuth),
        yaw: azimuth,
        u: at.x + o.panX,
        v: at.y - (0.085 * f * aspect) / distance + o.panY,
        f,
        mode,
        aspect,
        tilt: 0,
      }
    }
    const depth = Math.max(0.1, (target.z - s.z) * cs - (target.x - s.x) * sn)
    const base = depth / Math.max(span, height * aspect)
    const f = Math.max(base, Math.min(s.f * 1.012, depth / (2.055 * aspect))) * o.zoom
    let u = at.x - (((target.x - s.x) * cs + (target.z - s.z) * sn - o.slide) * f) / depth
    if (!o.slide && f >= s.f) u = Math.max(1 - ((1 - s.u) * f) / s.f, Math.min((s.u * f) / s.f, u))
    const v = at.y - ((s.y - target.y) * f * aspect) / depth
    return {
      x,
      y: s.y,
      z: s.z + o.slide * sn,
      yaw,
      u: u + o.panX,
      v: v + o.panY,
      f,
      mode,
      aspect,
      tilt: 0,
    }
  }
  return {
    x,
    y: s.y,
    z: s.z + o.slide * sn,
    yaw,
    u: spec.lockU ?? 0.5 + (s.u - xCenter) * scale + (o.slide * s.f * scale) / guideDepth + o.panX,
    v: 0.5 + (s.v - yCenter) * yZoom + o.panY,
    f: s.f * scale,
    mode,
    aspect,
    tilt: 0,
  }
}
export function project(c: Camera, p: Point3): XY {
  const dx = p.x - c.x,
    dy = p.y - c.y,
    dz = p.z - c.z
  if (c.mode === 'plan') return { x: c.u + dx * c.f, y: c.v - dz * c.f * c.aspect }
  const sy = Math.sin(c.yaw ?? 0),
    cy = Math.cos(c.yaw ?? 0),
    depth = dz * cy - dx * sy
  const sn = Math.sin(c.tilt),
    cs = Math.cos(c.tilt),
    z = depth * cs - dy * sn
  const f = c.f / Math.max(0.0001, z)
  return { x: c.u + (dx * cy + dz * sy) * f, y: c.v - (dy * cs + depth * sn) * f * c.aspect }
}
export function onPlane(c: Camera, q: XY, y = 0): Point {
  const x = (q.x - c.u) / c.f,
    h = (c.v - q.y) / (c.f * c.aspect)
  if (c.mode === 'plan') return { x: c.x + x, z: c.z + h }
  const sn = Math.sin(c.tilt),
    cs = Math.cos(c.tilt)
  const t = (y - c.y) / Math.min(-0.00001, cs * h - sn)
  const sy = Math.sin(c.yaw ?? 0),
    cy = Math.cos(c.yaw ?? 0),
    forward = cs + sn * h
  return { x: c.x + (x * cy - forward * sy) * t, z: c.z + (forward * cy + x * sy) * t }
}
export function heightAt(c: Camera, q: XY, depth: number) {
  if (c.mode === 'plan') return c.y - depth
  const h = (c.v - q.y) / (c.f * c.aspect)
  return c.y + (Math.cos(c.tilt) * h - Math.sin(c.tilt)) * depth
}
export const interiorHeader = () => new Float32Array([0, 0, 0, 0, 0, 0, 1, -2])
export function frame(
  spec: FrameSpec,
  aspect: number,
): { camera: Camera; view: Projector & { assembly: number[] } } {
  const { room, source: s, actors, orbit: o } = spec
  const c = lensFor(spec, aspect)
  const mode = c.mode === 'plan' ? 1 : c.mode === 'inspect' ? 2 : 0
  const parts = actors.flatMap((a) =>
    packAssembly(
      a.model,
      mode === 2 ? { x: 0, z: 0, yaw: o.angle } : a.pose,
      a.owner,
      mode !== 2 && a.alert,
    ),
  )
  if (parts.length / 18 > 220) throw new Error('当前摆放部件太多，请先移除一件家具')
  if (
    !Array.isArray(room.route) ||
    room.route.length > 512 ||
    room.route.some(
      (p) =>
        !p ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.z) ||
        Math.abs(p.x) > 1_000_000 ||
        Math.abs(p.z) > 1_000_000,
    )
  )
    throw new Error('无效的通道坐标')
  const assembly = [
    room.w,
    room.d,
    s.x,
    s.y,
    s.z,
    s.u,
    s.v,
    s.f,
    c.mode === 'room' ? (c.yaw ?? 0) : c.tilt,
    room.route.length,
    parts.length / 18,
    room.clearance,
    !spec.guides || !room.route.length || mode === 2 ? 0 : spec.warn ? 2 : 1,
    1,
    Number(spec.sample),
    ...parts,
    ...room.route.flatMap((p) => [p.x, p.z]),
  ]
  return {
    camera: c,
    view: {
      pose: [c.x, c.y, c.z, c.u, c.v, mode, c.f],
      style: spec.debug ? 1 : 0,
      cut: false,
      exposure: 0,
      light: spec.rightLight ? -1 : 1,
      assembly,
    },
  }
}

export async function pixelsOf(blob: Blob): Promise<ImageData> {
  if (blob.size > 32 * 1024 * 1024 || !/^image\/(?:jpeg|png|webp|avif)$/i.test(blob.type))
    throw new Error('支持 32 MB 以内的 JPG、PNG、WebP 或 AVIF 照片')
  const bitmap = await createImageBitmap(blob)
  try {
    const w = bitmap.width,
      h = bitmap.height
    if (w < 120 || h < 120 || w * h > 100_000_000 || w / h < 0.27 || w / h > 4.5)
      throw new Error('照片太小、像素过多或长宽比超出标定范围')
    const r = Math.min(1, 2600 / Math.max(w, h), Math.sqrt(3100000 / (w * h)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * r)
    canvas.height = Math.round(h * r)
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw new Error('无法解码照片')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
  }
}
