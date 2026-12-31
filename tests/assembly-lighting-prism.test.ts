import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { mountAssembly } from '../plugins/widget-assembly/render'
import { assemblySchema } from '../src/composer/assembly'
import type { WidgetContext, WidgetState } from '../src/plugins/types'

test('triangular prism mounts as closed, nondegenerate editable 3D geometry', () => {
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
  const instance = mountAssembly(ctx)
  const config = assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'part',
          title: 'part',
          pieces: [{ shape: 'prism', size: [4, 2, 3], at: [0, 0, 0], finish: 'matte' }],
        },
      ],
    },
  })
  instance.update({ config, view: {} } as WidgetState<typeof config>)
  const geometry = (root.getObjectByName('matte/') as THREE.Mesh).geometry as THREE.BufferGeometry
  const positions = geometry.getAttribute('position')
  const normals = geometry.getAttribute('normal')
  geometry.computeBoundingBox()
  assert.deepEqual(geometry.boundingBox!.min.toArray(), [-2, -1, -1.5])
  assert.deepEqual(geometry.boundingBox!.max.toArray(), [2, 1, 1.5])
  assert.ok(
    Array.from(
      { length: positions.count },
      (_, i) => positions.getY(i) === 1 && positions.getX(i) === 0,
    ).some(Boolean),
  )
  for (let i = 0; i < positions.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(positions, i)
    const b = new THREE.Vector3().fromBufferAttribute(positions, i + 1)
    const c = new THREE.Vector3().fromBufferAttribute(positions, i + 2)
    assert.ok(b.sub(a).cross(c.sub(a)).length() > 1e-8)
    assert.ok(new THREE.Vector3().fromBufferAttribute(normals, i).length() > 0.99)
  }
  instance.dispose()
})
