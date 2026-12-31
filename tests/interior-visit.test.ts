import test from 'node:test'
import assert from 'node:assert/strict'
import type { Vector3 } from 'three'
import { interiorVisit } from '../src/habitat/interior-visit'
import { assemblySchema } from '../src/composer/assembly'

function model(door = true, width = 6, angle = 0) {
  const box = (size: number[], at: number[]) => ({ size, at, finish: 'stone' })
  return assemblySchema.parse({
    position: [0, 0],
    angle,
    scale: 0.08,
    values: {},
    design: {
      parameters: [],
      steps: [
        {
          id: 'build',
          title: 'Build',
          pieces: [
            box([width, 0.2, 6], [0, 0.1, 0]),
            box([0.2, 3, 6], [-width / 2 + 0.1, 1.7, 0]),
            box([0.2, 3, 6], [width / 2 - 0.1, 1.7, 0]),
            box([width, 3, 0.2], [0, 1.7, -2.9]),
            ...(door
              ? [
                  box([(width - 1.2) / 2, 3, 0.2], [-(width + 1.2) / 4, 1.7, 2.9]),
                  box([(width - 1.2) / 2, 3, 0.2], [(width + 1.2) / 4, 1.7, 2.9]),
                  box([1.2, 1, 0.2], [0, 2.7, 2.9]),
                ]
              : [box([width, 3, 0.2], [0, 1.7, 2.9])]),
          ],
        },
      ],
    },
  })
}
test('derives an entrance, eye height and collisions from the visible geometry', () => {
  const visit = interiorVisit(model())
  assert.ok(visit)
  assert.ok(visit.allowed(visit.eye.x, visit.eye.z))
  assert.ok(!visit.allowed(visit.eye.x + 5, visit.eye.z))
  assert.ok(Math.abs(visit.height - (0.2 + 1.65) * 0.08 - 0.8) < 0.1)
})
test('closed shell and a flat object are rejected', () => {
  assert.equal(interiorVisit(model(false)), undefined)
  const flat = model()
  flat.design.steps[0].pieces = flat.design.steps[0].pieces.slice(0, 1)
  assert.equal(interiorVisit(flat), undefined)
})
test('supports changed dimensions and a rotated assembly', () => {
  assert.ok(interiorVisit(model(true, 8, 35)))
})

test('a real multi-floor assembly requires its physical entrance to be open', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = JSON.parse(await readFile('examples/habitat/seaside-residence.world.json', 'utf8'))
  const config = source.objects[0].config
  config.values.door_angle = 0
  assert.equal(interiorVisit(config), undefined)
  config.values.door_angle = 90
  assert.ok(interiorVisit(config))
})

test('triangular prism excludes empty upper corners after inverse rotation', async () => {
  const THREE = await import('three')
  const { visitPrimitiveLocalContains } = await import('../src/habitat/interior-visit')
  const { compileAssembly } = await import('../src/composer/assembly')
  const input = assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'roof',
          title: 'Roof',
          pieces: [
            { shape: 'prism', size: [4, 2, 3], at: [2, 3, 1], rotate: [20, 45, 10], finish: 'stone' },
          ],
        },
      ],
    },
  })
  const piece = compileAssembly(input).steps[0].pieces[0]
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(...piece.at),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...(piece.rotate.map(THREE.MathUtils.degToRad) as [number, number, number])),
    ),
    new THREE.Vector3(1, 1, 1),
  )
  const local = (point: Vector3) =>
    point.applyMatrix4(transform).applyMatrix4(transform.clone().invert())
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(0, 0.6, 0))), true)
  assert.equal(visitPrimitiveLocalContains(piece, local(new THREE.Vector3(1.5, 0.6, 0))), false)
})
