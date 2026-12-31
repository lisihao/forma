import * as THREE from 'three'
import { desk } from '../composer/habitat'
import { createBalance } from '../spatial/balance'
import { createWritingDesk, type DeskMaps } from '../spatial/desk-furnishings'
import { balanceOrigin } from './layout'

/** Outdoor worlds can furnish the same writing desk without instantiating a
 * hidden room and its atlas. The oak texture follows the indoor material's
 * exact color space, repeat mode and anisotropy. */
export function createDeskInterior(
  assets: { oak: ImageBitmap | HTMLImageElement; deskMaps: DeskMaps },
  modern: boolean,
) {
  const oak = new THREE.Texture(assets.oak)
  oak.wrapS = oak.wrapT = THREE.RepeatWrapping
  oak.colorSpace = THREE.SRGBColorSpace
  oak.anisotropy = 8
  oak.needsUpdate = true
  const table = createWritingDesk(modern, oak, assets.deskMaps)
  const balance = createBalance(modern, assets.deskMaps.polish)
  table.group.position.set(desk.x, 0, desk.z)
  balance.group.position.copy(balanceOrigin)
  const group = new THREE.Group(),
    roomGroup = new THREE.Group()
  group.add(table.group, balance.group)
  return {
    group,
    room: { group: roomGroup, oak },
    table,
    balance,
    dispose() {
      table.dispose()
      balance.dispose()
      oak.dispose()
      group.removeFromParent()
    },
  }
}
