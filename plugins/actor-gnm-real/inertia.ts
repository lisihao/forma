import { MathUtils as M, Quaternion, Vector3 as V, type Object3D } from 'three'
import { Spring } from './motion'

// Closed-form critically damped channels evaluated only on the host clock.
// Drive travel in the actor frame, including the short arc across +/-pi.
export function inertia() {
  const lateral = new Spring(),
    drag = new Spring(),
    twist = new Spring(),
    tips = new Spring()
  const channels = [lateral, drag, twist, tips]
  const q = new Quaternion(),
    at = new V(),
    delta = new V(),
    up = new V(0, 0, 1)
  let last = -1,
    yaw = 0,
    gaze = 0,
    followingHip = false,
    sea = 0
  return {
    step(t: number, root: Object3D, head: Object3D, breeze: boolean, hip?: Object3D) {
      const dt = last < 0 ? 0 : M.clamp(t - last, 0, 1 / 12)
      const heading = root.getWorldQuaternion(q)
      const a = up.clone().applyQuaternion(heading)
      const theta = Math.atan2(a.x, a.z)
      const h = up.clone().applyQuaternion(head.getWorldQuaternion(q))
      const look = Math.atan2(h.x, h.z)
      root.getWorldPosition(delta)
      if (hip) delta.y = hip.getWorldPosition(new V()).y
      const prev = at.clone()
      at.copy(delta)
      delta.sub(prev).applyQuaternion(root.getWorldQuaternion(q).invert())
      const rate = (d: number) => (dt > 0 && last >= 0 && t - last < 0.28 ? M.clamp(d / dt, -4, 4) : 0)
      const omega = (d: number) => rate(Math.atan2(Math.sin(d), Math.cos(d)))
      const lift = hip && followingHip ? rate(delta.y) : 0
      followingHip = !!hip
      const turn = omega(theta - yaw),
        eye = omega(look - gaze)
      last = t
      yaw = theta
      gaze = look
      if (breeze) sea += dt
      const gust = breeze ? 0.34 + 0.77 * Math.sin(2.9 * sea) + 0.25 * Math.sin(5.5 * sea + 0.9) : 0
      lateral.step(M.clamp(0.061 * gust - 0.061 * rate(delta.x) - 0.012 * turn, -0.1, 0.1), 10, dt)
      drag.step(
        M.clamp(-0.061 * rate(delta.z) - 0.022 * lift - 0.014 * Math.abs(gust), -0.089, 0.05),
        9,
        dt,
      )
      twist.step(-turn * 0.066 + gust * 0.092, 8.5, dt)
      tips.step(M.clamp(0.039 * gust - 0.011 * eye - 0.016 * rate(delta.x), -0.055, 0.055), 12, dt)
      if (!breeze)
        for (const s of channels) if (Math.abs(s.x) < 0.00005 && Math.abs(s.v) < 0.0004) s.x = s.v = 0
      return {
        x: lateral.x,
        z: drag.x,
        twist: twist.x,
        tip: tips.x,
        active: breeze || channels.some((s) => s.x !== 0 || s.v !== 0),
      }
    },
    reset() {
      last = -1
      followingHip = false
      sea = 0
      for (const s of channels) s.x = s.v = 0
    },
  }
}
export type Sway = ReturnType<ReturnType<typeof inertia>['step']>
