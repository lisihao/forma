import * as THREE from 'three'
import { desk } from '../composer/habitat'
import { createWindowBay, type BayAssets } from '../spatial/window-bay'
import { createBalance } from '../spatial/balance'
import { createWritingDesk, type DeskMaps } from '../spatial/desk-furnishings'
import { lightmapAtlas } from '../spatial/lightmap-atlas'
import type { Room } from '../spatial/floor'
import { balanceOrigin } from './layout'

/** Physical assembly shared by the preview and the optional Blender process.
 * Only permanent objects cast baked occlusion. The moving trays, guide, books
 * and budget tiles stay in the dynamic shadow pass. */
export function createHabitatInterior(
  definition: Room,
  assets: BayAssets & { deskMaps?: DeskMaps },
  modern: boolean,
) {
  const room = createWindowBay(definition, assets, modern)
  const table = createWritingDesk(modern, room.oak, assets.deskMaps),
    balance = createBalance(modern, assets.deskMaps?.polish)
  table.group.position.set(desk.x, 0, desk.z)
  balance.group.position.copy(balanceOrigin)
  const group = new THREE.Group()
  group.add(room.group, table.group, balance.group)
  group.updateMatrixWorld(true)
  function receiver(id: string) {
    const m = group.getObjectByName(id)
    if (!(m instanceof THREE.Mesh && m.material instanceof THREE.MeshStandardMaterial))
      throw Error('Missing lightmap surface ' + id)
    return m as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  }
  const surfaces = [receiver('floor'), receiver('plaster'), receiver('joinery'), receiver('desk')]
  const atlas = lightmapAtlas([
    { mesh: surfaces[0], layout: 'planes', density: 115 },
    { mesh: surfaces[1], layout: 'planes', density: 70 },
    { mesh: surfaces[2], layout: 'quads', density: 40 },
    { mesh: surfaces[3], layout: 'quads', density: 58, topDensity: 380 },
  ])
  const occluders = [
    ...room.group.children,
    ...table.group.children,
    balance.group.getObjectByName('balance-base')!,
  ].filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && !surfaces.some((s) => s === m))
  return {
    group,
    room,
    table,
    balance,
    surfaces,
    occluders,
    atlas,
    dispose() {
      for (const part of [table, balance, room]) part.dispose()
      group.removeFromParent()
    },
  }
}
