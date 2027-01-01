import * as THREE from 'three'
import { blinkAt, easeIn, expressionAt } from '../../src/plugins/actor-expression'
import type { ActorPerformance } from '../../src/plugins/types'

// Analytic, critically damped response to a step. Eye and neck share a
// target, not a time constant. No private timers or independent frame loop.
export class Spring {
  x = 0
  v = 0
  step(goal: number, omega: number, dt: number) {
    const offset = this.x - goal
    const b = this.v + omega * offset
    const decay = Math.exp(-omega * dt)
    this.x = goal + (offset + b * dt) * decay
    this.v = (this.v - omega * b * dt) * decay
    return this.x
  }
}
export function attention() {
  const eyeX = new Spring(),
    eyeY = new Spring(),
    neckX = new Spring(),
    neckY = new Spring(),
    chest = new Spring()
  let activeSince = -Infinity,
    prev = -Infinity
  const limit = THREE.MathUtils.clamp
  function sample(
    t: number,
    cue: ActorPerformance | null,
    direction: THREE.Vector3,
    portrait: boolean,
    light: number,
    walking: boolean,
  ) {
    const age = Math.max(0, t - activeSince)
    const dt = t >= prev ? Math.min(t - prev, 1) : 1
    prev = t
    const e = cue ? expressionAt(cue, t) : undefined
    const strength = e?.weight ?? 0
    const wake = easeIn(0, 0.17, age) * (1 - easeIn(1.6, 2.14, age))
    const follow = cue?.target ? strength : 0
    const yaw = Math.atan2(direction.x, direction.z)
    const pitch = Math.atan2(direction.y, Math.max(1e-5, Math.hypot(direction.x, direction.z)))
    const attention = portrait ? 0 : 1 - easeIn(0.65, 1.8, Math.abs(yaw))
    const influence = follow + (1 - follow) * attention
    const horizontal = limit(yaw, -1.1, 1.1),
      vertical = limit(pitch, -0.7, 0.75)
    const headYaw = neckX.step(horizontal * influence * (0.54 + 0.17 * follow), 12, dt)
    const headPitch = neckY.step(vertical * influence * 0.57, 11, dt)
    // A short fixation change, then a quiet return to the new sight line.
    const flick =
      wake *
      (0.054 * Math.exp(-(((age - 0.35) / 0.074) ** 2)) -
        0.029 * Math.exp(-(((age - 1.36) / 0.106) ** 2)))
    const optical = portrait ? 1 - easeIn(0.28, 1.24, Math.abs(yaw)) : influence
    const ex = eyeX.step(limit(horizontal * optical - headYaw + flick, -0.235, 0.235), 69, dt)
    const ey = eyeY.step(limit(vertical * optical - headPitch - flick * 0.52, -0.2, 0.23), 62, dt)
    const blink = Math.max(
      e?.eyeBlink ?? 0,
      blinkAt(age - 0.79),
      walking ? blinkAt((age % 3.8) - 2.3) : 0,
    )
    const smile = 0.3 + 0.38 * (e?.mouthSmile ?? 0)
    const brow = e?.browInnerUp ?? 0
    const breathing = chest.step(
      0.006 * (walking ? Math.sin(age * 3) : Math.sin(Math.min(age, 2.15) * Math.PI) * wake),
      15,
      dt,
    )
    const expressions = {
      blinkL: blink,
      blinkR: blink,
      smileL: smile,
      smileR: smile * 0.94,
      jawOpen: (e?.jawOpen ?? 0) * 0.74 + (e?.eyeWide ?? 0) * 0.38,
      squintR: 0.014 + 0.16 * (e?.eyeSquint ?? 0),
      squintL: 0.014 + 0.16 * (e?.eyeSquint ?? 0),
      browKnit: 0.61 * (e?.browDown ?? 0),
      browInner: brow,
      browL: 0.12 * strength,
      browR: 0.25 * strength,
      wideEyes: (e?.eyeWide ?? 0) * 0.65,
      lookUp: Math.max(0, ey) * 1.7,
      lookDown: Math.max(0, -ey) * 1.7,
      cheekRaise: smile * 0.29,
      pupils_000: limit((0.62 - light) * 1.6, -0.86, 0.85),
    }
    return { headYaw, headPitch, ex, ey, flick, expressions, blink, breathing, strength }
  }
  return {
    sample,
    wake: (t: number) => {
      activeSince = t
    },
  }
}
export type MotionFrame = ReturnType<ReturnType<typeof attention>['sample']>
