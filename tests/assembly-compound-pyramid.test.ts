import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { mountAssembly } from '../plugins/widget-assembly/render'
import { visitPrimitiveLocalContains } from '../src/habitat/interior-visit'
import type { WidgetContext, WidgetState } from '../src/plugins/types'

test('parameterized pyramid produces a closed nondegenerate solid and matching rotated collision', () => {
  const config = assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [{ key: 'rise', label: 'Rise', min: 1, max: 3, step: 1, unit: 'm', initial: 2 }],
      components: [{ id: 'roof', title: 'Roof', parameters: ['rise'] }],
      steps: [
        {
          id: 'build',
          title: 'Build',
          pieces: [
            {
              component: 'roof',
              shape: 'pyramid',
              size: [4, 'rise', 6],
              at: [0, 0, 0],
              finish: 'matte',
            },
          ],
        },
      ],
    },
  })
  const piece = compileAssembly(config).steps[0].pieces[0]
  assert.equal(piece.shape, 'pyramid')
  assert.equal(compileAssembly({ ...config, values: { rise: 3 } }).steps[0].pieces[0].size[1], 3)
  const root = new THREE.Group()
  const ctx: WidgetContext = {
    root,
    id: 'test',
    title: 'test',
    desk: { x: 0, z: 0, top: 0 },
    signal: new AbortController().signal,
    request() {},
    dispatch() {},
  }
  const widget = mountAssembly(ctx)
  widget.update({ config, view: {} } as WidgetState<typeof config>)
  const geom = (root.getObjectByName('matte/') as THREE.Mesh).geometry as THREE.BufferGeometry
  const pos = geom.getAttribute('position')
  geom.computeBoundingBox()
  for (const [value, expected] of [
    ...geom.boundingBox!.min.toArray().map((v, i) => [v, [-2, -1, -3][i]]),
    ...geom.boundingBox!.max.toArray().map((v, i) => [v, [2, 1, 3][i]]),
  ])
    assert.ok(Math.abs(value - expected) < 1e-6)
  assert.ok(
    Array.from(
      { length: pos.count },
      (_, i) =>
        Math.abs(pos.getX(i)) < 1e-6 &&
        Math.abs(pos.getY(i) - 1) < 1e-6 &&
        Math.abs(pos.getZ(i)) < 1e-6,
    ).some(Boolean),
  )
  for (const x of [-2, 2])
    for (const z of [-3, 3]) {
      assert.ok(
        Array.from(
          { length: pos.count },
          (_, i) =>
            Math.abs(pos.getX(i) - x) < 1e-6 &&
            Math.abs(pos.getY(i) + 1) < 1e-6 &&
            Math.abs(pos.getZ(i) - z) < 1e-6,
        ).some(Boolean),
      )
    }
  for (let i = 0; i < pos.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, i),
      b = new THREE.Vector3().fromBufferAttribute(pos, i + 1),
      c = new THREE.Vector3().fromBufferAttribute(pos, i + 2)
    assert.ok(b.sub(a).cross(c.sub(a)).length() > 1e-8)
  }
  const rotate = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.3, 0.7, -0.2))
  const local = (p: THREE.Vector3) => p.applyMatrix4(rotate).applyMatrix4(rotate.clone().invert())
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(0, 0.5, 0))), true)
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(1.5, 0.5, 0))), false)
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(0, 0.5, 2))), false)
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(1.5, -0.8, 2))), true)
  widget.dispose()
})
