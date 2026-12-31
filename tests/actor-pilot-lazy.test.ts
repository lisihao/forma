import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import * as THREE from 'three'
import { assertCompatiblePistol, decodePilot, dress } from '../plugins/actor-anime-code/runtime'

const file = (name: string) =>
  readFile(new URL('../public/plugins/actor-anime-code/' + name, import.meta.url))
async function fixture() {
  const gltf = await decodePilot(await file('pilot.glb'))
  const pistol = await decodePilot(await file('pistol.glb'))
  const part = pistol.scene.getObjectByName('Pistol') as THREE.SkinnedMesh
  assertCompatiblePistol(gltf.scene, part)
  const geometry = part.geometry.clone()
  const sheets = { coat: new THREE.Texture(), legs: new THREE.Texture(), clear: new THREE.Texture() }
  return { gltf, geometry, sheets }
}

test('accessories with a mismatched bone palette are rejected', async () => {
  const gltf = await decodePilot(await file('pilot.glb'))
  const pistol = await decodePilot(await file('pistol.glb'))
  const part = pistol.scene.getObjectByName('Pistol') as THREE.SkinnedMesh
  assertCompatiblePistol(gltf.scene, part)
  part.skeleton.bones[0].name += '-different'
  assert.throws(() => assertCompatiblePistol(gltf.scene, part), /骨架版本不匹配/)
})
function gate<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('accessory is requested once on demand and stays hidden after a cancelled preview', async (t) => {
  const { gltf, geometry, sheets } = await fixture()
  const load = gate<THREE.BufferGeometry>()
  let calls = 0,
    draws = 0
  const body = dress(gltf, sheets, {
    loadPistol: () => {
      calls++
      return load.promise
    },
    request: () => {
      draws++
    },
  })
  t.after(() => body.dispose())
  const pistol = body.model.getObjectByName('Pistol') as THREE.SkinnedMesh
  const outline = body.model.getObjectByName('Pistol outline') as THREE.SkinnedMesh
  assert.equal(calls, 0)
  assert.equal(pistol.geometry.index?.count, 0)
  body.paint({ pistol: true })
  body.paint({ pistol: true })
  assert.equal(calls, 1)
  body.paint({ pistol: false })
  load.resolve(geometry)
  await settle()
  assert.equal(pistol.visible, false)
  assert.equal(draws, 0)
  assert.equal(pistol.geometry.index!.count / 3, 1336)
  assert.equal(outline.geometry, pistol.geometry)
  body.paint({ pistol: true })
  assert.equal(calls, 1)
  assert.equal(pistol.visible, true)
  assert.equal(outline.visible, true)
})

test('late accessory result is disposed after the actor is removed', async () => {
  const { gltf, geometry, sheets } = await fixture()
  const load = gate<THREE.BufferGeometry>()
  let disposed = 0,
    draws = 0
  geometry.addEventListener('dispose', () => {
    disposed++
  })
  const body = dress(gltf, sheets, {
    loadPistol: () => load.promise,
    request: () => {
      draws++
    },
  })
  body.paint({ pistol: true })
  body.dispose()
  load.resolve(geometry)
  await settle()
  assert.equal(disposed, 1)
  assert.equal(draws, 0)
})

test('failed accessory reports the reason and allows retry after toggling off', async (t) => {
  const { gltf, geometry, sheets } = await fixture()
  let calls = 0,
    failure = ''
  const body = dress(gltf, sheets, {
    loadPistol: () => {
      calls++
      return calls === 1 ? Promise.reject(Error('offline asset missing')) : Promise.resolve(geometry)
    },
    error: (message) => {
      failure = message
    },
  })
  t.after(() => body.dispose())
  body.paint({ pistol: true })
  await settle()
  assert.match(failure, /offline asset missing/)
  body.paint({ pistol: true })
  assert.equal(calls, 1)
  body.paint({ pistol: false })
  body.paint({ pistol: true })
  await settle()
  assert.equal(calls, 2)
  assert.equal((body.model.getObjectByName('Pistol') as THREE.Mesh).geometry.index!.count / 3, 1336)
})
