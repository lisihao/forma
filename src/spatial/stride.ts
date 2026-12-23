import type { Point } from './floor'
import type { Pose } from './footprint'

export type FootTarget = {
  x: number
  forward: number
  lift: number
  yaw: number
  pitch: number
  planted: boolean
}
export type Pair = [FootTarget, FootTarget]
export type Stride = {
  from: Pose
  to: Pose
  via: Point[]
  distance: number
  duration: number
  start: number
  end: number
  steps: number
}
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const ease = (v: number) => {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z)
const heading = (a: Point, b: Point) => Math.atan2(b.x - a.x, a.z - b.z)
const delta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))
const turn = (a: number, b: number, t: number) => a + delta(a, b) * t
const advance = (p: Pose, x: number, z: number) => ({
  x: p.x + x * Math.cos(p.yaw) + z * Math.sin(p.yaw),
  z: p.z + x * Math.sin(p.yaw) - z * Math.cos(p.yaw),
})
function sample(via: Point[], s: number): Point {
  for (let i = 1; i < via.length; i++) {
    const a = via[i - 1],
      b = via[i],
      length = distance(a, b)
    if (length > 0.0001 && s <= length)
      return { x: mix(a.x, b.x, clamp(s / length)), z: mix(a.z, b.z, clamp(s / length)) }
    s -= length
  }
  return via[via.length - 1]
}
function face(via: Point[], s: number) {
  return heading(sample(via, s - 0.13), sample(via, s + 0.13))
}
export function stride(from: Pose, to: Pose, via: Point[]): Stride {
  if (
    !via.length ||
    via.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.z)) ||
    ![from.x, from.z, from.yaw, to.x, to.z, to.yaw].every(Number.isFinite) ||
    distance(from, via[0]) > 0.0001 ||
    distance(to, via.at(-1)!) > 0.0001
  )
    throw Error('步行路径与起终点不一致')
  const d = via.slice(1).reduce((sum, v, k) => sum + distance(via[k], v), 0)
  const start = 0.28 + Math.abs(delta(from.yaw, face(via, 0))) * 0.109
  const finish = 0.3 + Math.abs(delta(face(via, d), to.yaw)) * 0.115
  const steps = Math.max(1, Math.ceil(d / 0.445))
  const end = start + Math.max(0.32, d / 1.055 + 0.17)
  return { from, to, via, distance: d, duration: end + finish, start, end, steps }
}
// All offsets use the same convention as the model. Lock the shoe in world
// coordinates while that leg bears weight, even when the pelvis is turning.
export function relaxedFoot(side: number): FootTarget {
  return {
    x: side * 0.093 + 0.018,
    forward: -0.038 - 0.073 * side,
    lift: 0,
    yaw: side * 0.03 + (side === -1 ? -0.21 : 0.025),
    pitch: 0,
    planted: true,
  }
}
function rest(p: Pose, side: number): Pose {
  const ankle = relaxedFoot(side)
  return { ...advance(p, ankle.x, ankle.forward), yaw: p.yaw + ankle.yaw }
}
function anchor(w: Stride, step: number, side: number): Pose {
  if (step < 0) return rest(w.from, side)
  if (step >= w.steps) return rest(w.to, side)
  const s = (w.distance * (step + 0.5)) / w.steps
  const p = { ...sample(w.via, s), yaw: face(w.via, s) }
  return { ...advance(p, 0.071 * side, -0.023), yaw: p.yaw + 0.044 * side }
}
function relative(p: Pose, a: Pose, b: Pose, phase: number): FootTarget {
  const t = ease(phase),
    lift = Math.sin(Math.PI * clamp(phase)),
    size = clamp((distance(a, b) + 0.09 * Math.abs(delta(a.yaw, b.yaw))) / 0.52)
  const dx = mix(a.x, b.x, t) - p.x,
    dz = mix(a.z, b.z, t) - p.z
  return {
    x: dx * Math.cos(p.yaw) + dz * Math.sin(p.yaw),
    forward: dx * Math.sin(p.yaw) - dz * Math.cos(p.yaw),
    yaw: delta(p.yaw, turn(a.yaw, b.yaw, t)),
    lift: lift * size * 0.075,
    pitch: lift * size * (0.12 + 0.21 * Math.cos(phase * Math.PI)),
    planted: phase <= 0 || phase >= 1,
  }
}
export function gait(w: Stride, elapsed: number) {
  const d = w.distance,
    duration = w.end - w.start,
    run = Math.max(0, Math.min(duration, elapsed - w.start))
  const ramp = Math.min(0.17, duration * 0.37)
  const c =
    run < ramp
      ? (run * run) / (2 * ramp)
      : run > duration - ramp
        ? duration - ramp - (duration - run) ** 2 / (2 * ramp)
        : run - 0.5 * ramp
  const progress = clamp(c / (duration - ramp)),
    s = d * progress
  const heading = d > 0.005 ? face(w.via, s) : w.from.yaw
  const yaw = turn(
    turn(w.from.yaw, heading, ease(elapsed / w.start)),
    w.to.yaw,
    ease((elapsed - w.end) / (w.duration - w.end)),
  )
  const p = { ...sample(w.via, s), yaw }
  const step = progress * w.steps
  const i =
    elapsed < w.start ? -1 : elapsed >= w.end ? w.steps : Math.min(w.steps - 1, Math.floor(step))
  const phase =
    i < 0 ? elapsed / w.start : i === w.steps ? (elapsed - w.end) / (w.duration - w.end) : step - i
  const walking =
    ease((elapsed - w.start + 0.14) / 0.335) * ease((w.end - elapsed + 0.14) / 0.335) * clamp(d / 0.26)
  const foot = (side: number) => {
    const stance = side === (i % 2 === 0 ? 1 : -1)
    const a = anchor(w, stance ? i : i - 1, side)
    return stance ? relative(p, a, a, 0) : relative(p, a, anchor(w, i + 1, side), phase)
  }
  const feet: Pair = [foot(-1), foot(1)]
  return {
    p,
    walking,
    feet,
    cycle: step / 2,
    listening:
      1 -
      ease(elapsed / (w.start + 0.15)) +
      ease((elapsed - w.end + 0.15) / (w.duration - w.end + 0.15)),
  }
}
