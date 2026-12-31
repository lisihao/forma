import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { addContactAmbient, ambientOccluders } from '../plugins/widget-assembly/contact-ambient'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'

const pieces = (finish: 'matte' | 'glass' = 'matte') =>
  compileAssembly(
    assemblySchema.parse({
      scale: 0.1,
      design: {
        parameters: [],
        steps: [
          {
            id: 'layer',
            title: 'Layer',
            pieces: [
              { size: [2, 0.1, 2], at: [0, 0, 0], finish: 'matte' },
              { size: [0.2, 1, 2], at: [0.9, 0.55, 0], finish },
            ],
          },
        ],
      },
      progress: 1,
    }),
  ).steps[0].pieces

function shade(finish: 'matte' | 'glass') {
  const [floor, wall] = pieces(finish)
  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute('position', new THREE.Float32BufferAttribute([0.9, 0.05, 0, -0.9, 0.05, 0], 3))
  mesh.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0], 3))
  addContactAmbient(mesh, floor, ambientOccluders([floor, wall]))
  return mesh.getAttribute('color')
}

test('opaque contacts shade near vertices while distant points remain unchanged', () => {
  const colors = shade('matte')
  assert.ok(colors.getX(0) < 0.82)
  assert.equal(colors.getX(1), 1)
})

test('transparent objects do not act as opaque contact occluders', () => {
  const colors = shade('glass')
  assert.equal(colors.getX(0), 1)
  assert.equal(colors.getX(1), 1)
})
