import { sizes } from '../catalogue/objects'
import { desk } from '../spatial/desk'
import { homeSlot } from '../world-query/home-registry'
import type { WorldSnapshot } from '../world-query/schema'
import { localPoint, segmentHit } from './geometry'
import { snapshotObstacles } from './occupancy'
import type { Obstacle, PlacementSlot, Point, SpatialScene, Station } from './schema'

const width = 6.4,
  depth = 6,
  height = 3.45

/** The registry exposes the active eye only. Mirror its other stops and add aisle turns,
 * not a shortcut across the footprint of the desk. The graph is authored here. */
function walkGraph(snapshot: WorldSnapshot, obstacles: Obstacle[]) {
  const eyes: Record<string, Point> = {
    entry: [3.05, 1.55, 1.5],
    seated: [0.82, 1.36, 1.52],
    chair: [0.93, 1.48, 2.25],
    desk: [3.5, 1.42, 3.76],
    console: [2.24, 1.48, 1.55],
    plant: [1.47, 1.48, 0.85],
    window: [3.78, 1.48, 1.04],
    player: [4.42, 1.48, 1.53],
    shelf: [5.65, 1.48, 1.34],
    desk_corner: [1.16, 1.48, 3.76],
    chair_side: [1.38, 1.48, 2.08],
    window_aisle: [1.38, 1.48, 1.5],
  }
  if (Object.hasOwn(eyes, snapshot.actor.at)) eyes[snapshot.actor.at] = [...snapshot.actor.origin]
  const stations: Station[] = Object.entries(eyes).map(([id, eye]) => ({
    id,
    eye,
    position: [eye[0], 0, eye[2]],
  }))
  const edges: [string, string][] = [
    ['seated', 'chair'],
    ['chair', 'desk_corner'],
    ['desk_corner', 'desk'],
    ['chair', 'chair_side'],
    ['chair_side', 'window_aisle'],
    ['window_aisle', 'plant'],
    ['window_aisle', 'console'],
    ['console', 'entry'],
    ['entry', 'window'],
    ['entry', 'player'],
    ['window', 'player'],
    ['player', 'shelf'],
  ]
  // A moved entry or new body can invalidate a declared edge. Project the vertical
  // span floor-to-eye onto the walking line, with no claim about avatar radius.
  const clear = edges.filter(([a, b]) => {
    const from = eyes[a],
      to = eyes[b]
    const ray = { from: [from[0], 0, from[2]] as Point, to: [to[0], 0, to[2]] as Point }
    return !obstacles.some((body) => {
      if (a === 'seated' && body.id === 'reading_chair') return false
      const [x, y, z] = body.center
      if (y - body.bounds[1] / 2 > Math.max(from[1], to[1]) || y + body.bounds[1] / 2 <= 0) return false
      return !!segmentHit(ray, { ...body, center: [x, 0, z] })
    })
  })
  return { stations, edges: clear }
}

function solid(id: string, kind: string, center: Point, bounds: Point, yaw = 0): Obstacle {
  return { id, kind, center: [...center], bounds: [...bounds], yaw }
}

function consoleParts(anchor: Point): Obstacle[] {
  const yaw = 0.08
  const at = (x: number, y: number, z: number) => localPoint(anchor, yaw, x, y, z)
  return [
    solid('home_console', 'screen', anchor, [1.23, 0.73, 0.095], yaw),
    solid('console_bezel', 'screen', at(0, 0.005, 0.06125), [1.185, 0.685, 0.0275], yaw),
    solid('console_post', 'stand', at(0, -0.401, -0.005), [0.105, 0.095, 0.075], yaw),
    solid('console_foot', 'stand', at(0, -0.452, 0.015), [0.38, 0.016, 0.22], yaw),
    solid('console_unit', 'console', at(0.3, -0.4335, 0.3), [0.31, 0.053, 0.185], yaw - 0.11),
    solid('console_pad', 'controller', at(-0.29, -0.435, 0.335), [0.28, 0.05, 0.15], yaw + 0.18),
  ]
}

function roomShell() {
  const parts = [
    solid('front_wall', 'wall', [width / 2, height / 2, depth + 0.005], [width, height, 0.01]),
    solid('branch_pot', 'vessel', [4.66, 0.17, 0.74], [0.38, 0.34, 0.38]),
    solid('branch_crown', 'plant', [4.66, 1.38, 0.74], [0.8, 1, 0.56]),
  ]
  for (const side of [-1, 1]) {
    const name = side < 0 ? 'left' : 'right'
    const edge = side < 0 ? 0 : width
    parts.push(
      solid(
        name + '_wall',
        'wall',
        [edge + side * 0.005, height / 2, depth / 2],
        [0.01, height, depth],
      ),
      solid(name + '_corner', 'wall', [edge - side * 0.14, height / 2, -0.005], [0.28, height, 0.01]),
      solid(
        name + '_curtain',
        'curtain',
        [edge - side * 0.5, height / 2, 0.2625],
        [0.9, height - 0.42, 0.095],
      ),
    )
  }
  return parts
}

function deskParts([x, y, z]: Point, [w, , d]: Point) {
  const parts = [
    solid('study_desk', 'surface', [x, y - 0.0425, z], [w, 0.085, d]),
    solid('brush_pot', 'brushes', [x - 1.42, y + 0.2, z - 0.55], [0.12, 0.4, 0.12]),
  ]
  for (const dx of [-1.39, 1.39])
    for (const dz of [-0.58, 0.58])
      parts.push(
        solid('desk_leg_' + parts.length, 'leg', [x + dx, 0.3675, z + dz], [0.105, 0.735, 0.105]),
      )
  return parts
}

function shelfParts([x, y, z]: Point, [w, , d]: Point) {
  const h = sizes.vase.height * 1.54,
    diameter = sizes.vase.radius * 2 * 1.54
  return [
    solid('window_shelf', 'surface', [x, y - 0.03, z], [w, 0.06, d]),
    solid('shelf_vase', 'vase', [x - 0.15, y + h / 2, z + 0.01], [diameter, h, diameter]),
    solid('shelf_contents', 'shelving', [x, (y - 0.06) / 2, z], [w, y - 0.06, d]),
  ]
}

/** Default modern #co-built-home, without the optional board or articulated worktop shift. */
export function createHomeScene(snapshot: WorldSnapshot): SpatialScene & { obstacles: Obstacle[] } {
  const bodies = snapshotObstacles(snapshot)
  const obstacles = roomShell()
  const slots: PlacementSlot[] = []
  function surface(id: string, support: Obstacle, anchor: Point) {
    const [x, , z] = support.center
    const [w, , d] = support.bounds
    slots.push({
      id,
      supportId: support.id,
      relation: 'on',
      anchor,
      clearance: [w - 2 * Math.abs(anchor[0] - x), height - anchor[1], d - 2 * Math.abs(anchor[2] - z)],
    })
  }
  for (const [i, body] of bodies.entries()) {
    const { id, position, bounds } = snapshot.entities[i]
    const [x, y, z] = position
    switch (id) {
      case 'study_desk': {
        obstacles.push(...deskParts(position, bounds))
        for (const name of ['desk_book', 'desk_cup']) {
          const point = homeSlot(name, id)
          surface(name + '_slot', body, [x + (point[0] - desk.x), y, z + (point[2] - desk.z)])
        }
        // Three open patches of the same physical tabletop, not registry action destinations.
        surface('desk_middle', body, [x - 0.1, y, z - 0.07])
        surface('desk_front', body, [x + 0.38, y, z + 0.43])
        surface('desk_right', body, [x + 1, y, z + 0.48])
        break
      }
      case 'window_shelf': {
        obstacles.push(...shelfParts(position, bounds))
        const [sx] = homeSlot('desk_cup', id)
        surface('shelf_right', body, [x + (sx - 5.64), y, z])
        break
      }
      case 'window_hook':
        obstacles.push(solid(id, body.kind, position, bounds))
        slots.push({
          id: 'hook_slot',
          supportId: id,
          relation: 'hangingAt',
          anchor: [...position],
          clearance: [2 * Math.min(x, width - x), y, 2 * Math.min(z, depth - z)],
        })
        break
      case 'window_keepsake':
        // A detachable home pendant can be previewed elsewhere. This grants no action.
        obstacles.push({ ...body, movable: true })
        break
      case 'home_console':
        obstacles.push(...consoleParts(position))
        break
      case 'reading_chair':
        obstacles.push(
          solid(id, 'seat', [x, 0.3725, z], [0.68, 0.205, 0.67], 0.28),
          solid(
            'chair_back',
            'backrest',
            localPoint([x, 0, z], 0.28, 0, 0.63, -0.285),
            [0.65, 0.58, 0.235],
            0.28,
          ),
        )
        break
      case 'corner_plant':
        obstacles.push(solid(id, body.kind, [x, bounds[1] / 2, z], bounds))
        break
      case 'desk_lamp':
        obstacles.push(
          solid(id, 'shade', [x, y + 0.08, z], [0.38, 0.19, 0.38]),
          solid('lamp_foot', 'stand', [x, y - 0.48, z], [0.28, 0.035, 0.28]),
          solid('lamp_stem', 'stand', [x, y - 0.21, z], [0.024, 0.52, 0.024]),
        )
        break
      case 'turntable_player':
        obstacles.push(solid(id, body.kind, [x, y - 0.096 + bounds[1] / 2, z], bounds))
        break
      default:
        obstacles.push(body)
    }
  }
  if (new Set(obstacles.map((o) => o.id)).size !== obstacles.length)
    throw Error('Duplicate home obstacle ID')
  return { ...walkGraph(snapshot, obstacles), obstacles, slots }
}
