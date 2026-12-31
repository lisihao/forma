import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { addApertureDaylight, daylightBlockers } from '../plugins/widget-assembly/aperture-daylight'

function sample(finish: 'matte' | 'glass', x = 0) {
  const c = assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'room',
          title: 'Room',
          pieces: [
            { size: [4, 0.1, 4], at: [0, 0, 0], finish: 'matte' },
            { size: [1, 1, 0.1], at: [x, 1.05, 1], finish },
          ],
        },
      ],
    },
  })
  const [floor, wall] = compileAssembly(c).steps[0].pieces
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.05, 0], 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0], 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1], 3))
  addApertureDaylight(g, floor, daylightBlockers([floor, wall]), new THREE.Vector3(0, 1, 1))
  return g.getAttribute('color').getX(0)
}
test('the actual opaque wall blocks daylight while glass and an open aperture transmit it', () => {
  assert.ok(sample('matte') < 0.8)
  assert.equal(sample('glass'), 1)
  assert.equal(sample('matte', 2), 1)
})

test('moving a visible blocker rebuilds the receiving floor and changes its light', async () => {
  const { mountAssembly } = await import('../plugins/widget-assembly/render')
  const root = new THREE.Group()
  const mounted = mountAssembly({
    root,
    id: 'a',
    title: 'A',
    desk: { x: 0, z: 0, top: 0 },
    signal: new AbortController().signal,
    request() {},
    dispatch() {},
  })
  const c = assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [{ key: 'shift', label: 'Shift', min: 0, max: 4, step: 1, unit: 'm', initial: 0 }],
      steps: [
        {
          id: 'floor',
          title: 'Floor',
          pieces: [{ size: [4, 0.1, 4], at: [0, 0, 0], finish: 'matte' }],
        },
        {
          id: 'screen',
          title: 'Screen',
          pieces: [{ size: [2, 2, 0.1], at: ['shift', 1, 1], finish: 'matte' }],
        },
      ],
    },
  })
  const light = () => {
    const geometry = (root.getObjectByName('floor')!.children[0] as THREE.Mesh)
      .geometry as THREE.BufferGeometry
    const color = geometry.getAttribute('color')
    let sum = 0
    for (let i = 0; i < color.count; i++) sum += color.getX(i)
    return { geometry, sum }
  }
  mounted.update({ config: c, view: {} } as never)
  const before = light()
  mounted.update({ config: { ...c, values: { shift: 4 } }, view: {} } as never)
  const after = light()
  assert.notEqual(before.geometry, after.geometry)
  assert.notEqual(before.sum, after.sum)
  mounted.dispose()
})
