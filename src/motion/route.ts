// Arc length, not the number of corners, sets gait phase and speed.
import { Vector3 as V } from 'three'
import { phaseOffset } from './gait'
import type { Vec3, MotionFrame } from './contracts'
export function swingProgress(phase: number) {
  const t = Math.max(0, Math.min(1, (phase - 0.53) / 0.47))
  return t * t * (3 - 2 * t)
}
export function polyline(waypoints: Vec3[]) {
  const points = waypoints.map((p) => new V(...p)),
    arc = [0]
  for (let i = 1; i < points.length; i++) arc.push(arc[i - 1] + points[i].distanceTo(points[i - 1]))
  const length = arc.at(-1)!
  function segment(s: number) {
    let i = 1
    while (i < arc.length - 1 && s >= arc[i]) i++
    return i
  }
  function point(s: number) {
    const i = segment(s),
      u = (Math.min(length, Math.max(0, s)) - arc[i - 1]) / (arc[i] - arc[i - 1] || 1)
    return points[i - 1].clone().lerp(points[i], u)
  }
  function heading(s: number) {
    // Smooth the gaze across a corner without cutting the inside of it.
    const tangent = point(s + 0.22).sub(point(s - 0.22))
    return Math.atan2(tangent.x, tangent.z)
  }
  function footholds(frame: MotionFrame, prior?: MotionFrame) {
    return [0, 1].map((i) => {
      const offset = phaseOffset(frame.base?.id) + i * 0.5
      const cycle = frame.travel / frame.stride + offset
      const step = Math.floor(cycle)
      const planted = prior?.footholds?.[i]
      const priorTravel = prior?.travel ?? 0
      const contact = (step + 0.25 - offset) * frame.stride - priorTravel
      // The same footprint is preserved until push-off. In flight, blend
      // between two real ground contacts, even when they straddle a corner.
      const sample = (s: number) => ({
        at: point(s).toArray(),
        yaw: heading(Math.max(0, Math.min(length, s))),
      })
      const anchor = planted?.step === step ? planted : sample(contact)
      const u = swingProgress(cycle - step)
      if (!u) return { step, at: anchor.at, yaw: anchor.yaw }
      const v =
        prior && planted?.step === step ? swingProgress(priorTravel / frame.stride + offset - step) : 0
      const t = (u - v) / Math.max(1e-7, 1 - v)
      const next = sample(contact + frame.stride)
      const turn = next.yaw - anchor.yaw
      return {
        step,
        at: new V(...anchor.at).lerp(new V(...next.at), t).toArray(),
        yaw: anchor.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * t,
      }
    })
  }
  return { length, point, heading, footholds, remaining: (s: number) => waypoints.slice(segment(s)) }
}

// The soles differ by rig. Transform the shoe's own lateral/heel offsets
// from the locked contact frame into the continuously turning actor frame.
export function stanceTarget(frame: MotionFrame, side: number, ankle: V) {
  const hold = frame.footholds?.[side]
  if (!hold) return 0
  const delta = hold.yaw - frame.yaw
  const ax = hold.at[0] - frame.root[0],
    az = hold.at[2] - frame.root[2]
  const x = ankle.x,
    z = ankle.z
  ankle.x =
    ax * Math.cos(frame.yaw) - az * Math.sin(frame.yaw) + x * Math.cos(delta) + z * Math.sin(delta)
  ankle.z =
    ax * Math.sin(frame.yaw) + az * Math.cos(frame.yaw) - x * Math.sin(delta) + z * Math.cos(delta)
  return Math.atan2(Math.sin(delta), Math.cos(delta))
}
