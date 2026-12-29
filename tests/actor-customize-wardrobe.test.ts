import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { decodePilot } from '../plugins/actor-anime-code/runtime'
import { wardrobe } from '../plugins/actor-anime-code/wardrobe'

test('Pilot jacket is a real cut with intact skinned sleeves and an independent head ornament', async () => {
  const gltf = await decodePilot(
    await readFile(new URL('../public/plugins/actor-anime-code/pilot.glb', import.meta.url)),
  )
  const coat = gltf.scene.getObjectByName('Coat') as THREE.SkinnedMesh
  coat.geometry.setAttribute('color', coat.geometry.getAttribute('_paint'))
  const before = coat.geometry.index!.count
  const { jacket, accessory } = wardrobe(coat)
  assert.equal(jacket.name, 'cropped-jacket')
  assert.equal(accessory.name, 'hair-clip')
  assert.notEqual(jacket.geometry, coat.geometry)
  assert.equal(jacket.skeleton, coat.skeleton)
  assert.equal(accessory.skeleton, coat.skeleton)
  assert.equal(coat.geometry.index!.count, before)
  assert.deepEqual(jacket.bindMatrix.elements, coat.bindMatrix.elements)
  for (const mesh of [jacket, accessory]) {
    const g = mesh.geometry
    for (const name of ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight'])
      assert.ok(g.getAttribute(name), name)
    const p = g.getAttribute('position'),
      w = g.getAttribute('skinWeight')
    for (let i = 0; i < p.count; i++) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)))
      assert.ok(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) < 1e-5)
    }
  }
  const pos = jacket.geometry.getAttribute('position')
  let lowestTorso = Infinity
  for (let i = 0; i < pos.count; i++)
    if (Math.abs(pos.getX(i)) < 0.12) lowestTorso = Math.min(lowestTorso, pos.getY(i))
  assert.ok(lowestTorso > 1.05, String(lowestTorso))
  const key = (g: THREE.BufferGeometry, i: number) =>
    ['position', 'skinIndex', 'skinWeight']
      .flatMap((name) => {
        const attribute = g.getAttribute(name)
        return Array.from({ length: attribute.itemSize }, (_, component) =>
          attribute.getComponent(i, component),
        )
      })
      .join(',')
  const original = coat.geometry.getAttribute('position')
  const retained = new Set<string>()
  for (let i = 0; i < pos.count; i++) retained.add(key(jacket.geometry, i))
  let sleeve = 0
  for (let i = 0; i < original.count; i++) {
    if (Math.abs(original.getX(i)) > 0.28 && original.getY(i) < 1.08) {
      sleeve++
      assert.ok(retained.has(key(coat.geometry, i)), `missing sleeve vertex or skin weights ${i}`)
    }
  }
  assert.ok(sleeve > 1000)
  const head = coat.skeleton.bones.findIndex((bone) => bone.name === 'Head')
  const joints = accessory.geometry.getAttribute('skinIndex')
  for (let i = 0; i < joints.count; i++) assert.equal(joints.getX(i), head)
  assert.ok(accessory.geometry.index)
  const clipPaint = accessory.geometry.getAttribute('color')
  const shades = new Set<string>()
  for (let i = 0; i < clipPaint.count; i++)
    shades.add([clipPaint.getX(i), clipPaint.getY(i), clipPaint.getZ(i)].join(','))
  assert.equal(shades.size, 3, 'metal, enamel and star remain distinct geometry layers')
  accessory.geometry.computeBoundingBox()
  const clipSize = new THREE.Vector3()
  accessory.geometry.boundingBox!.getSize(clipSize)
  assert.ok(clipSize.x > 0.03 && clipSize.z > 0.03, 'clip follows the front-to-side curve of the hair')
  assert.ok(jacket.geometry.index!.count < before * 0.9)
  jacket.geometry.dispose()
  accessory.geometry.dispose()
})
