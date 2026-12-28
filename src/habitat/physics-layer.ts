import { localDriver, physicsSceneFor } from '../composer/mechanics'
import type { HabitatSpec } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import type {
  LocalPhysicsProvider,
  PhysicsScene,
  PhysicsState,
  PhysicsObservation,
} from '../physics/types'

// The selected adapter is a viewport preference. Undo affects the last physical
// action, not the button that chose how to play it.
const choices = new WeakMap<object, string>()
export function physicsLayer(
  owner: object,
  draw: (scene: PhysicsScene, view: PhysicsObservation) => void,
  report?: (error: string) => void,
) {
  let scene: PhysicsScene
  let driver: LocalPhysicsProvider
  let shown: PhysicsObservation
  let previous = 0
  let signature = ''
  function project() {
    shown = driver.observe()
    draw(scene, shown)
  }
  function replace(id: string, state?: PhysicsState) {
    const next = localDriver(id)
    try {
      next.load(scene)
      if (state) next.restore(state)
    } catch (error) {
      next.dispose()
      throw error
    }
    driver?.dispose()
    driver = next
    project()
  }
  function advance(ms: number) {
    if (shown.sleeping) return false
    driver.step(Math.min(100, Math.max(ms, 0)))
    project()
    return true
  }
  return {
    advance,
    sync(spec: HabitatSpec, force = false) {
      const next = physicsSceneFor(spec)
      const key = JSON.stringify([next, spec.physicsState, spec.physics?.provider])
      let id = choices.get(owner) ?? spec.physics?.provider ?? 'kinematic-ecs'
      const extension = plugins.physics.get(id)
      if (!extension || extension.tier === 'simulation-bridge') {
        if (driver?.id !== 'kinematic-ecs' || signature !== key)
          report?.('当前播放器无法连接 ' + id + '，已使用内置运动学')
        id = 'kinematic-ecs'
        choices.set(owner, id)
      }
      if (!force && key === signature && driver?.id === id) {
        draw(scene, shown)
        return false
      }
      scene = next
      replace(id, spec.physicsState)
      signature = key
      return true
    },
    switch(id: string) {
      if (driver.id === id) return
      replace(id, driver.snapshot())
      choices.set(owner, id)
    },
    play(motion: PhysicsState) {
      driver.restore(motion)
      previous = performance.now()
      project()
    },
    step(now: number) {
      const changed = advance(now - previous)
      previous = Math.max(previous, now)
      return changed
    },
    moving: () => !shown.sleeping,
    read: () => ({ id: driver.id, tier: driver.tier, scene, observation: shown }),
    dispose: () => driver?.dispose(),
  }
}
