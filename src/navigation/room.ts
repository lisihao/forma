import { ensureCatalog } from '../plugins/activation'
import { plugins } from '../plugins/runtime'
import { rectangle, type NavigationProfile, type NavigationMesh, type Obstacle } from './types'
import type { SeatDefinition } from '../motion/contracts'

// A room owns geometry. Providers see detached metre data, never a Three scene
// or an actor. A moving piece can publish a new box even while a clip plays.
const layouts = new WeakMap<object, Map<object, readonly Obstacle[]>>()
export function publishObstacles(room: object, owner: object, boxes: readonly Obstacle[]) {
  let members = layouts.get(room)
  if (!members) layouts.set(room, (members = new Map()))
  if (boxes.length) members.set(owner, structuredClone(boxes))
  else members.delete(owner)
}

export class WalkingRoom {
  readonly #room: object
  readonly #profile: () => NavigationProfile
  readonly #seats: () => SeatDefinition[]
  readonly #life = new AbortController()
  #mesh?: NavigationMesh
  constructor(room: object, profile: () => NavigationProfile, seats: () => SeatDefinition[]) {
    this.#room = room
    this.#profile = profile
    this.#seats = seats
  }
  async acquire() {
    const { provider, floor, body } = this.#profile()
    await ensureCatalog(['navigation:' + provider])
    this.#life.signal.throwIfAborted()
    if (!plugins.navigation.get(provider)) return
    if (!this.#mesh || this.#mesh.disposed) {
      this.#mesh = await plugins.navigation.run(provider, (p, signal) =>
        p.create(
          Array.isArray(floor) ? rectangle(floor) : floor,
          body,
          AbortSignal.any([signal, this.#life.signal]),
        ),
      )
    }
    return this.#mesh
  }
  sync(mesh: NavigationMesh, dock: readonly string[]) {
    const obstacles = [...this.#profile().obstacles]
    for (const d of this.#seats()) {
      const [x, y, z] = d.origin
      const [w, depth] = d.size
      const reserved = dock.includes(d.ref.objectId)
      // Only the approach to a reserved seat may overlap its cushion.
      // Its backrest remains solid, so the route cannot enter from behind.
      const offset = reserved ? -depth * 0.53 : 0
      obstacles.push({
        id: 'seat:' + d.ref.objectId,
        center: [x + Math.sin(d.yaw) * offset, (y + d.ground + 0.37) / 2, z + Math.cos(d.yaw) * offset],
        size: [w + 0.03, y - d.ground + 0.37, reserved ? 0.054 : depth + 0.06],
        yaw: d.yaw,
      })
    }
    for (const boxes of layouts.get(this.#room)?.values() ?? []) obstacles.push(...boxes)
    mesh.setObstacles(obstacles)
  }
  dispose() {
    this.#life.abort()
    this.#mesh?.dispose()
    this.#mesh = undefined
  }
}
