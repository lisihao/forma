import manifest from './plugin.json'
import type { FormaPlugin } from '../../src/plugins/types'
import { createPhysics } from '../../src/physics/kinematic'
import type { LocalPhysicsProvider } from '../../src/physics/types'

/** A lightweight constrained spring and gravity solver, not a rigid body engine. */
export function createDynamics(): LocalPhysicsProvider {
  return createPhysics({
    id: 'physics-dynamics',
    title: '轻量动力学',
    tier: 'browser-rigid',
    dropHeight: 0.1,
    joint(state, joint, dynamics, seconds) {
      // Limit the spring frequency for numerical stability at the fixed 10 ms tick.
      // A lightly underdamped drive reaches the stop and rebounds against it.
      const omega = Math.min(32, Math.sqrt(1800 / (dynamics?.mass ?? 1)))
      const drag = 0.78 * omega + (dynamics?.damping ?? 0.4) + (dynamics?.friction ?? 0.5)
      let velocity =
        (state.velocity + (state.target - state.value) * omega ** 2 * seconds) *
        Math.exp(-drag * seconds)
      let value = state.value + velocity * seconds
      if (value <= joint.range[0]) {
        value = joint.range[0]
        velocity = velocity < 0 ? -velocity * (dynamics?.restitution ?? 0) : velocity
      }
      if (value >= joint.range[1]) {
        value = joint.range[1]
        velocity = velocity > 0 ? -velocity * (dynamics?.restitution ?? 0) : velocity
      }
      const tolerance = (joint.range[1] - joint.range[0]) * 0.0001
      if (Math.abs(value - state.target) < tolerance && Math.abs(velocity) < tolerance * omega) {
        value = state.target
        velocity = 0
      }
      // Refresh interpolation origin so a mid-motion switch to L1 continues smoothly.
      return { value, target: state.target, velocity, from: value, elapsedMs: 0 }
    },
    slot(state, gravity, dynamics, seconds) {
      if (state.height === 0 && state.velocity === 0) return state
      let velocity =
        (state.velocity + gravity * seconds) * Math.exp(-(dynamics?.friction ?? 0.5) * seconds)
      if (gravity === 0 && Math.abs(velocity) < 0.001) velocity = 0
      let height = state.height + velocity * seconds
      if (height <= 0) {
        height = 0
        velocity = Math.abs(velocity) * (dynamics?.restitution ?? 0)
        if (velocity < 0.08) velocity = 0
      }
      return { ...state, height, velocity }
    },
  })
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: manifest.apiVersion as 1,
  register(host) {
    host.physics.register({
      id: 'physics-dynamics',
      title: '轻量动力学',
      tier: 'browser-rigid',
      create: createDynamics,
    })
  },
}
export default plugin
