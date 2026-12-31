import type { HabitatView } from '../../src/composer/habitat'
import { desk } from '../../src/spatial/desk'
import type { Point, SceneEntity } from '../../src/world-query/schema'

/** Shared with the sail renderer. x and z are world metres. */
export const coastalBoats: readonly (readonly [number, number, number, number])[] = [
  [9.3, -32.7, 0.86, 0.12],
  [-1.25, -40.5, 0.64, -0.35],
]

/** Lightweight semantic proxies, never scene meshes or invented control state. */
export function coastalInventory(view: HabitatView, seaLevel: number): SceneEntity[] {
  // The stage repositions the furnished desk for an articulated widget or board.
  const front = view.spec.widgets?.some(
    (widget) => widget.articulation?.joints.length || widget.articulation?.slots.length,
  )
  const tableZ = desk.z + (front ? -0.595 : view.spec.board ? 0.445 : 0)

  function entity(
    id: string,
    kind: string,
    zh: string,
    en: string,
    position: Point,
    bounds: Point,
    onDesk = false,
  ): SceneEntity {
    const [xM, yM, zM] = position
    return {
      id: 'coast-' + id,
      instanceOf: 'asset://coastal/' + id + '@1',
      kind,
      labels: { zh, en },
      aliases: { zh: [], en: [] },
      tags: [],
      state: { xM, yM, zM, proxy: true },
      position,
      bounds,
      relations: onDesk ? [{ kind: 'on', targetId: 'coast-desk' }] : [],
      // The world renderer can handle its own clicks, but that is not a
      // registered semantic action. Do not advertise unavailable verbs.
      capabilities: [],
    }
  }

  const pose = view.guide.pose
  return [
    entity('desk', 'desk', '山谷木桌', 'Coastal desk', [desk.x, desk.top, tableZ], [3.28, 0.82, 1.55]),
    entity(
      'brushes',
      'brushpot',
      '笔筒',
      'Brush pot',
      [desk.x - 1.42, 0.95, tableZ - 0.55],
      [0.15, 0.4, 0.15],
      true,
    ),
    entity(
      'player',
      'player',
      '唱机',
      'Record player',
      [desk.x + 1.27, 0.91, tableZ - 0.49],
      [0.35, 0.2, 0.29],
      true,
    ),
    entity('companion', 'companion', '数字伴侣', 'Companion', [pose.x, 0, pose.z], [0.7, 1.8, 0.7]),
    entity('beacon', 'lighthouse', '灯塔', 'Lighthouse', [-5, 2, -12], [1.8, 5.2, 1.8]),
    entity('pavilion', 'pavilion', '临水亭', 'Waterside pavilion', [11, 1.4, -10], [4, 3, 3.2]),
    ...coastalBoats.map(([x, z, scale], index) =>
      entity(
        index === 0 ? 'boatone' : 'boattwo',
        'boat',
        index === 0 ? '近处帆船' : '远处帆船',
        index === 0 ? 'Near sailboat' : 'Far sailboat',
        [x, seaLevel, z],
        [3 * scale, 3.6 * scale, 1.2 * scale],
      ),
    ),
  ]
}
