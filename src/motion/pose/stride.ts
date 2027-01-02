import { Vector3 as V } from 'three'
import { ease, type MotionFrame } from '../contracts'
import { phaseOffset } from '../gait'
import { stanceTarget, swingProgress } from '../route'
import { twoBonePoints } from '../../plugins/arm-ik'
import type { RigBinding } from './player'

const up = new V(0, 1, 0)
const wrap = (n: number) => Math.atan2(Math.sin(n), Math.cos(n))
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

// Positive pitch raises the heel. The foot rolls about its fitted support
// surface on both ends of a flat, fully locked midstance.
export function rocker(phase: number) {
  const contact = phase > 0.82 ? phase - 1 : phase
  const heel = -0.107 * (1 - ease(contact, -0.02, 0.081)) * ease(contact, -0.18, -0.04)
  const push = 0.326 * ease(phase, 0.355, 0.565) * (1 - ease(phase, 0.59, 0.82))
  return {
    pitch: heel + push,
    contact,
    flight: ease(phase, 0.53, 0.684) * (1 - ease(phase, 0.71, 0.965)),
  }
}

export function walkingLegs(binding: RigBinding, sole: number[]) {
  const { r, legs, pelvis, shoe, soleLift } = binding
  const spans = legs.map(([a, b, c]) => [
    r.rest(a).distanceTo(r.rest(b)),
    r.rest(b).distanceTo(r.rest(c)),
  ])
  const hipRest = r.rest(pelvis).y
  const base = legs.map((_, i) => soleLift?.(i, 0) ?? sole[i])
  const centre = legs.reduce(
    (sum, [thigh], i) => sum + (hipRest - r.rest(thigh).y + spans[i][0] + spans[i][1] + base[i]) * 0.5,
    0,
  )
  return (f: MotionFrame) => {
    const weight = f.base!.weight,
      step = f.travel / f.stride + phaseOffset(f.base!.id)
    const hip = r.here(pelvis)
    const targets = legs.map(([thigh, , foot], i) => {
      const side = 1 - i * 2,
        phase = (step + i * 0.5) % 1
      const { pitch, flight } = rocker(phase)
      const current = r.here(foot)
      const roll = pitch * weight
      const lift = soleLift?.(i, roll) ?? base[i]
      const heel = new V(
        0.044 * side,
        0,
        f.footholds ? 0 : (0.25 - phase + swingProgress(phase)) * f.stride,
      )
      const heading = stanceTarget(f, i, heel)
      const yaw = heading + side * 0.045
      // The derivative of the shoe's support function is the fore/aft
      // location of the touching sole sample. Pin that point as it rolls.
      const pivot =
        roll && soleLift ? (soleLift(i, roll + 0.0001) - soleLift(i, roll - 0.0001)) / 0.0002 : 0
      // Convert the touching point back into the flat shoe frame. Moving
      // the ankle forward at toe-off keeps the pointed forefoot planted.
      const fore = Math.sin(roll) * lift + (Math.cos(roll) - 1) * pivot
      heel.x += Math.sin(yaw) * fore
      heel.z += Math.cos(yaw) * fore
      const release = ease(phase, 0.53, 0.645) * (1 - ease(phase, 0.765, 0.958))
      const swingHeight = clamp(current.y - r.rest(foot).y, 0.012, 0.105)
      const swing = new V(0.052 * side + 0.2 * (current.x - 0.052 * side), 0, current.z)
      const goal = current.clone().lerp(heel.lerp(swing, release * 0.136), weight)
      // The first reach into a stride and the final gathering step occur
      // during the clip crossfade. Lift the travelling foot in that blend
      // instead of sliding a flat shoe from the idle stance.
      const gather = phase < 0.25 ? 4 * weight * (1 - weight) : 0
      goal.y = lift + flight * weight * (0.026 + 0.33 * swingHeight) + 0.033 * gather
      const offset = r.here(thigh).sub(hip),
        [l, m] = spans[i]
      const maxSpan = Math.sqrt(
        Math.max(
          0,
          (l + m - 0.00045) ** 2 - (hip.x + offset.x - goal.x) ** 2 - (hip.z + offset.z - goal.z) ** 2,
        ),
      )
      return {
        goal,
        lift,
        roll,
        yaw: wrap(heading + side * 0.045),
        cap: goal.y + maxSpan - offset.y,
        phase,
      }
    })
    // Rebase vertical mocap on this leg length and this heel. Preserve the
    // measured bob, lowering the pelvis only when an actual leg runs out of reach.
    const desired = centre - 0.004 + clamp(hip.y - hipRest, -0.061, 0.018) * 0.27
    hip.y = Math.min(hip.y + (desired - hip.y) * weight, ...targets.map((t) => t.cap))
    r.move(pelvis, hip)
    const support = legs.map(([thigh, shin, foot, toe], i) => {
      const { goal, roll, yaw, phase } = targets[i],
        [l, m] = spans[i]
      const pole = new V((1 - i * 2) * 0.036, 0, 1).applyAxisAngle(up, yaw)
      const sol = twoBonePoints(r.here(thigh), goal, pole, l, m)
      if (!sol) throw Error('无法定位步态膝关节')
      r.align(thigh, shin, sol.elbow)
      r.align(shin, foot, sol.wrist)
      r.axis(foot, (shoe?.pitch ?? 0) + roll, yaw, 0)
      const neutral = shoe?.toe?.clone() ?? r.rotation(foot).invert().multiply(r.rotation(toe))
      toe.quaternion.copy(neutral)
      if (roll > 0) toe.rotateX(-roll * 0.72)
      return phase >= 0.081 && phase <= 0.355 && weight > 0.99999 && sol.reachable
    })
    return { support, soleHeights: targets.map((t) => t.lift), pitch: targets.map((t) => t.roll) }
  }
}
