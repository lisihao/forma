import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createArticulation } from '../plugins/forge-sculta/articulation'
import { createExplosion } from '../plugins/forge-sculta/explode'
import type { PhysicsObject, PhysicsObservation } from '../src/physics/types'

const observation = (joints: Record<string, number>): PhysicsObservation => ({
  joints,
  slots: {},
  heights: {},
  sleeping: true,
})
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('revolute pivot, follower and prismatic axis compose with explosion and restore', () => {
  const group = new THREE.Group()
  const mesh = (name: string) => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1))
    part.userData.partName = part.userData.partKey = name
    group.add(part)
    return part
  }
  const door = mesh('door'),
    handle = mesh('handle'),
    drawer = mesh('drawer')
  const object: PhysicsObject = {
    id: 'oven',
    position: [0, 0, 0],
    articulation: {
      joints: [
        {
          id: 'door',
          part: 'door',
          parts: ['handle'],
          type: 'revolute',
          axis: [0, 1, 0],
          pivot: [1, 0, 0],
          range: [0, 90],
          initial: 0,
        },
        { id: 'slide', part: 'drawer', type: 'prismatic', axis: [0, 0, 1], range: [0, 1], initial: 0 },
      ],
      colliders: [],
      slots: [],
    },
  }
  const pose = createArticulation(group)
  const explosion = createExplosion(group, () => {})
  pose(object, observation({ oven_door: 90, oven_slide: 0.26 }))
  near(door.position.x, 1)
  near(door.position.z, 1)
  assert.deepEqual(handle.position.toArray(), door.position.toArray())
  near(drawer.position.z, 0.26)
  near(new THREE.Vector3(1, 0, 0).applyQuaternion(door.quaternion).z, -1)
  explosion.set(true, true)
  pose(object, observation({ oven_door: 45, oven_slide: 0.13 }))
  explosion.set(false, true)
  near(door.position.x, 1 - Math.SQRT1_2)
  near(door.position.z, Math.SQRT1_2)
  near(drawer.position.z, 0.13)
  assert.deepEqual(handle.position.toArray(), door.position.toArray())
  explosion.dispose()
})

import { mountObject } from '../plugins/forge-sculta'
import { schema } from '../plugins/forge-sculta/artifact'
import { buildObject } from '../plugins/forge-sculta/finish'
import type { GlbAsset } from '../src/spatial/glb'

function asset(): GlbAsset {
  const primitive = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    color: 0xffffff,
    geometryKey: '0',
  }
  const part = {
    key: 'door',
    name: 'door',
    nodeIndex: 0,
    source: { localMatrix: [], worldMatrix: [] },
    proxy: { x: 0, y: 0, z: 0, w: 1, h: 1, d: 0, role: 'frame' as const, color: 0xffffff },
    primitives: [primitive],
  }
  return {
    digest: 'test',
    parts: [part],
    source: { version: '2.0', bounds: { min: [0, 0, 0], max: [1, 1, 1] }, translation: [0, 0, 0] },
    diagnostics: [],
  }
}

test('latest pose submitted while loading is applied after the model resolves', async () => {
  let resolve!: (asset: GlbAsset) => void
  const pending = new Promise<GlbAsset>((done) => {
    resolve = done
  })
  const root = new THREE.Group()
  const mounted = mountObject(
    {
      id: 'oven',
      title: '',
      signal: new AbortController().signal,
      root,
      desk: { x: 0, z: 0, top: 0 },
      dispatch() {},
      request() {},
    },
    { model: () => pending },
  )
  const config = schema.parse({})
  mounted.update({ config, view: { facts: {} } as Parameters<typeof mounted.update>[0]['view'] })
  const object: PhysicsObject = {
    id: 'oven',
    position: [0, 0, 0],
    articulation: {
      joints: [
        {
          id: 'door',
          part: 'door',
          type: 'revolute',
          axis: [0, 1, 0],
          pivot: [1, 0, 0],
          range: [0, 90],
          initial: 0,
        },
      ],
      colliders: [],
      slots: [],
    },
  }
  mounted.articulate!(object, observation({ oven_door: 20 }))
  mounted.articulate!(object, observation({ oven_door: 90 }))
  resolve(asset())
  await pending
  await Promise.resolve()
  const door = root.getObjectByName('door / 1')!
  near(door.position.x, 1)
  near(door.position.z, 1)
  mounted.dispose()
})

test('glass remains separate and cavity emitter switches a bounded warm light', () => {
  const input = asset()
  input.parts = ['door_glass', 'cavity_light', 'front_indicator'].map((name, i) => ({
    ...input.parts[0],
    key: String(i),
    name,
  }))
  const object = buildObject(
    { signal: new AbortController().signal, request() {} },
    input,
    input.parts.map((p) => ({
      part: p.name,
      matter: 'porcelain',
      tint: 'ivory',
      emitter: p.name !== 'door_glass',
    })),
  )
  const glass = object.group.getObjectByName('door_glass / 1') as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshPhysicalMaterial
  >
  const light = object.group.getObjectByName('Cavity light') as THREE.PointLight
  assert.equal(glass.material.transparent, true)
  assert.equal(glass.material.depthWrite, false)
  assert.ok(glass.material.opacity > 0 && glass.material.opacity < 1)
  assert.equal(light.intensity, 0)
  assert.equal(light.distance, 0.42)
  object.setGlow('warm')
  assert.ok(light.intensity > 0)
  assert.equal(light.color.getHex(), 0xffd3a0)
  object.setGlow(null)
  assert.equal(light.intensity, 0)
  object.dispose()
})
