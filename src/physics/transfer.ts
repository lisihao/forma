import type { PhysicsProvider, PhysicsScene } from './types'

/** Hydrate a fresh provider before handing it to a caller. Ownership of the
 * source stays with the caller, including when the destination rejects. */
export async function transferPhysics(
  source: PhysicsProvider,
  destination: PhysicsProvider,
  scene: PhysicsScene,
): Promise<void> {
  if (source === destination) throw Error('切换需要新的物理驱动实例')
  const state = await source.snapshot()
  await destination.load(scene)
  await destination.restore(state)
}
