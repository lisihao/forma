import type { ActorLocomotion } from '../plugins/types'
import type { MotionFrame } from './contracts'

// Preference belongs to the actor. Clip, metre cadence and first support
// foot must be selected together for a route, a tool or a workstation walk.
export const preferredGaits = ['captured', 'styled'] as const
export type Gait = (typeof preferredGaits)[number]
const profiles = {
  captured: { id: 'accad-walk-cycle', stride: 1.14, speed: 1.01, offset: 0 },
  styled: { id: 'mesh-walk-female', stride: 1.08, speed: 0.9, offset: 0.5 },
} as const
export function selectGait(available: readonly Gait[] = preferredGaits, requested?: Gait) {
  const gait = requested ?? available[0]
  return gait && available.includes(gait) ? gait : undefined
}
export const gaitProfile = (gait: Gait) => profiles[gait]
// Finish on either foot. Forcing a whole number of cycles can add half a
// step of overreach to both legs on a short approach to a chair.
export function fitStride(metres: number, nominal: number) {
  const steps = Math.max(
    1,
    Math.round((2 * metres) / nominal),
    Math.ceil((2 * metres) / (nominal * 1.07)),
  )
  return (2 * metres) / steps
}
export function phaseOffset(id?: string) {
  return id === profiles.styled.id ? profiles.styled.offset : profiles.captured.offset
}

// The task already owns the root. Sampling from displacement rather than
// elapsed time stops the animation when the user pauses the task.
export function taskStride(available: readonly Gait[], prepare: (id: string) => void) {
  const selected = selectGait(available)
  if (!selected) throw Error('当前角色没有可用步态。')
  const profile = gaitProfile(selected)
  let last: ActorLocomotion | undefined
  let travel = 0
  return {
    id: profile.id,
    advance(next?: ActorLocomotion) {
      if (next?.walking) {
        if (!last?.walking) {
          travel = 0
          prepare(profile.id)
        } else
          travel += Math.hypot(next.position[0] - last.position[0], next.position[2] - last.position[2])
      }
      last = next
    },
    frame(duration?: number): MotionFrame | undefined {
      if (!last?.walking || !duration) return
      const { stride, id } = profile,
        t = Math.min(1, travel / 0.18)
      return {
        epoch: 0,
        requestId: 'locomote',
        phase: 'approach',
        phaseS: 0,
        u: 1,
        rootOwner: 'navigation',
        root: last.position,
        yaw: last.yaw,
        hands: 'free',
        seated: 0,
        base: {
          id,
          tS: duration * ((travel / stride) % 1),
          weight: t * t * t * (10 + t * (6 * t - 15)),
        },
        layers: [],
        clearance: 0,
        swing: 0,
        travel,
        stride,
        mode: 'live',
      }
    },
  }
}
