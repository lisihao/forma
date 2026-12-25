import * as THREE from 'three'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { compileHabitat, type WorldSkinId } from '../../src/composer/habitat'
import { decodeVessel, type BayAssets } from '../../src/spatial/window-bay'
import { createHabitatInterior } from '../../src/habitat/interior'

/** Process boundary. Only world-space triangles, albedo, one UV channel and
 * room dimensions cross it. The sidecar never sees the ledger or a user's app. */
export function bakeScene(skin: WorldSkinId) {
  const data = JSON.parse(readFileSync('examples/habitat/personal-study.json', 'utf8'))
  const definition = compileHabitat(data).definition.room
  const vessel = decodeVessel(new Uint8Array(readFileSync('public/objects/vase.mesh')))
  // No browser decoder is needed. Geometry and vertex colors do not sample maps.
  const assets = { vessel, oak: {}, art: {}, glaze: {}, normal: {} } as BayAssets
  const room = createHabitatInterior(definition, assets, skin === 'modern-studio')
  function pack(m: THREE.Mesh) {
    const g = m.geometry as THREE.BufferGeometry
    const { position, uv1, color } = g.attributes
    const points: number[][] = [],
      colors: number[][] = []
    const v = new THREE.Vector3()
    const albedo = (m.material as THREE.MeshStandardMaterial).color
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld)
      points.push([v.x, -v.z, v.y])
      const c = albedo.clone()
      if (color) c.multiply(new THREE.Color().fromBufferAttribute(color as THREE.BufferAttribute, i))
      const k = m.name === 'joinery' || m.name === 'desk' || m.name === 'floor' ? 0.61 : 1
      colors.push(c.multiplyScalar(k).toArray())
    }
    const indices = g.index
      ? Array.from(g.index.array)
      : Array.from({ length: position.count }, (_, i) => i)
    return { name: m.name || 'prop', points, colors, indices, uv: uv1 ? Array.from(uv1.array) : null }
  }
  const payload = {
    version: 1,
    skin,
    size: room.atlas.size,
    margin: room.atlas.margin,
    room: [definition.w, definition.d, definition.enclosure!.height],
    meshes: [...room.surfaces, ...room.occluders].map(pack),
  }
  room.dispose()
  // Canonicalize sub-micrometre transform noise across V8 / libm builds.
  const json = JSON.stringify(payload, (_key, value) => {
    if (typeof value !== 'number') return value
    if (!Number.isFinite(value)) throw Error('Non-finite bake input')
    return Math.round(value * 1e6) / 1e6
  })
  return { json, hash: createHash('sha256').update(json).digest('hex'), atlas: room.atlas }
}
