import { Quaternion as Q, Vector3 as V } from 'three'
import { ease, type RootCurve, type RootPolicy } from '../contracts'
import { sample, type Clip } from './clips'
import type { StandardMotion } from './vrma'

// Root and contact trajectories are compiled when a full-body pack is first
// loaded. The same clock samples both. No stateful velocity integration and
// no dependence on the number of browser frames that were rendered.
const up = new V(0, 1, 0)
const heading = (q: Q) => {
  const v = new V(0, 0, 1).applyQuaternion(q)
  return Math.atan2(v.x, v.z)
}
const near = (a: number, b: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a))
type Sole = { at: V; heading: number; pitch: number; anchor: number; locked: boolean }
export type BodyPath = {
  drive: RootCurve
  hip: (t: number) => V
  feet: (t: number) => Sole[]
  endYaw: number
  end: V
}

function pin(foot: Sole[]) {
  const last = foot.length - 1
  // A straightened T leg is slightly longer than the recorded standing leg.
  // Estimate its deck from the lower envelope of the actual support phases,
  // capped to avoid treating a wholly airborne take as grounded.
  const levels = foot.map((f) => f.at.y).sort((a, b) => a - b)
  const floor = Math.min(0.015, levels[Math.floor(last * 0.15)])
  for (const f of foot) f.at.y = Math.max(0, f.at.y - floor)
  const spans: { a: number; b: number; point: V; heading: number; edge: number }[] = []
  for (let i = 0; i <= last;) {
    if (foot[i].at.y > 0.006) {
      i++
      continue
    }
    const a = i
    while (i <= last && foot[i].at.y <= 0.006) i++
    const b = i - 1,
      mid = foot[(a + b) >> 1]
    const edge = a === 0 ? -1 : b === last ? 1 : 0
    spans.push({ a, b, point: mid.at.clone().setY(0), heading: mid.heading, edge })
  }
  for (const { a, b, point, heading, edge } of spans) {
    // Preserve the source swing arc. Blend into a single time-independent
    // contact point over the neighbouring airborne samples.
    const ramp = 4
    for (let j = Math.max(0, a - ramp); j <= Math.min(last, b + ramp); j++) {
      const f = foot[j],
        w = ease(j, a - ramp, a) * (1 - ease(j, b, b + ramp))
      const y = f.at.y
      f.at.lerp(point, w)
      f.at.y = y * (1 - w)
      f.heading += (near(f.heading, heading) - f.heading) * w
      f.pitch *= 1 - w
      if (j >= a && j <= b) {
        f.anchor = edge
        f.locked = true
      }
    }
  }
  // Morph between fitted contact offsets throughout the swing, keeping
  // the planted samples fixed rather than sliding across the deck.
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1],
      b = spans[i]
    for (let j = a.b + 1; j < b.a; j++) foot[j].anchor = a.edge + (b.edge - a.edge) * ease(j, a.b, b.a)
  }
}

export function bodyPath(m: StandardMotion, mode: RootPolicy, scale: number): BodyPath {
  const n = Math.ceil(60 * m.duration)
  const byName = new Map(m.tracks.filter((t) => t.rotation).map((t) => [t.bone, t]))
  const pos = m.tracks.find((t) => !t.rotation && t.bone === 'hips')
  const rot = (name: string, t: number) => {
    const track = byName.get(name),
      q = new Q()
    if (track) sample(track, t, q)
    return q
  }
  const roots: V[] = [],
    yaw: number[] = [],
    feet: Sole[][] = [[], []]
  const sides = ['left', 'right']
  let first = 0
  for (let i = 0; i <= n; i++) {
    const t = (m.duration * i) / n
    const p = m.restHip.clone()
    if (pos) sample(pos, t, p)
    roots.push(p)
    const pelvis = rot('hips', t),
      theta = heading(pelvis)
    if (!i) first = theta
    yaw.push(near(yaw[i - 1] ?? 0, theta - first))
    for (const [k, side] of sides.entries()) {
      const at = p.clone(),
        q = pelvis.clone()
      let h = m.restHip.y
      for (const part of ['UpperLeg', 'LowerLeg', 'Foot']) {
        const bone = side + part,
          offset = m.offsets?.get(bone)
        if (!offset) throw Error('全身动作缺少腿部标定 ' + bone)
        h += offset.y
        at.add(offset.clone().applyQuaternion(q))
        q.multiply(rot(bone, t))
      }
      const toe = m.offsets?.get(side + 'Toes')
      const toeY = toe ? toe.clone().applyQuaternion(q).y - toe.y : 0
      const pitch = -Math.asin(Math.max(-1, Math.min(1, new V(0, 0, 1).applyQuaternion(q).y)))
      at.y = Math.max(0, at.y - h + Math.min(0, toeY))
      at.x -= roots[0].x
      at.z -= roots[0].z
      feet[k].push({
        at: at.multiplyScalar(scale),
        pitch,
        heading: heading(q),
        locked: false,
        anchor: 0,
      })
    }
  }
  feet.forEach(pin)
  function range(t: number) {
    const z = Math.max(0, Math.min(n, (t * n) / m.duration)),
      a = Math.min(n - 1, Math.floor(z))
    return { a, b: a + 1, w: z - a }
  }
  const position = (t: number) => {
    const { a, b, w } = range(t)
    return roots[a].clone().lerp(roots[b], w).sub(roots[0]).multiplyScalar(scale)
  }
  const drive: RootCurve = (t) => {
    const { a, b, w } = range(t)
    const at = mode === 'planar' ? position(t) : undefined
    return { yaw: yaw[a] + (yaw[b] - yaw[a]) * w, x: at?.x ?? 0, z: at?.z ?? 0 }
  }
  const last = position(m.duration)
  return {
    drive,
    endYaw: yaw[n],
    end: mode === 'planar' ? last.clone().setY(0) : new V(),
    // In-place retains balancing movements but spends no world displacement.
    // The vertical policy admits only vertical hip motion. Planar travel
    // is consumed once, by the director, never also by the pelvis.
    hip(t) {
      const at = position(t)
      if (mode !== 'inPlace') at.set(0, mode === 'none' ? 0 : at.y, 0)
      else at.addScaledVector(last.clone().setY(0), -t / m.duration)
      return at.applyAxisAngle(up, -drive(t).yaw)
    },
    feet(t) {
      const { a, b, w } = range(t)
      return feet.map((row) => {
        const f = row[a],
          g = row[b]
        return {
          at: f.at.clone().lerp(g.at, w),
          pitch: f.pitch + (g.pitch - f.pitch) * w,
          heading: f.heading + (near(f.heading, g.heading) - f.heading) * w,
          anchor: f.anchor + (g.anchor - f.anchor) * w,
          locked: w === 0 ? f.locked : w === 1 ? g.locked : f.locked && g.locked,
        }
      })
    },
  }
}

export function splitHeading(clip: Clip, m: StandardMotion, policy: RootPolicy, scale: number) {
  const path = bodyPath(m, policy, scale)
  clip.path = path
  // Canonical space, before retargeting. Unwrap yaw once and keep only the
  // pelvis roll/pitch and the initial facing in the joint track.
  const hips = m.tracks.find((t) => t.rotation && t.bone === 'hips')!
  const values = hips.values.slice(),
    q = new Q(),
    turn = new Q()
  hips.times.forEach((time, i) => {
    q.fromArray(values, 4 * i)
      .premultiply(turn.setFromAxisAngle(up, -path.drive(time).yaw))
      .normalize()
      .toArray(values, 4 * i)
  })
  return { ...hips, values }
}
