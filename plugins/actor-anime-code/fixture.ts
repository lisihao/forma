// Node tests decode the shipped GLB. Browser checks exercise the PNG sampler and GPU.
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { desk } from '../../src/spatial/desk'
import type { ActorContext, ActorPerformance } from '../../src/plugins/types'
import { decodePilot, dress, installPistolSlot } from './runtime'
import { mountPilot } from './index'

export async function pilotFixture(root = new THREE.Group()) {
  const bytes = await readFile(
    new URL('../../public/plugins/actor-anime-code/pilot.glb', import.meta.url),
  )
  const sheets = { coat: new THREE.Texture(), legs: new THREE.Texture(), clear: new THREE.Texture() }
  const gltf = await decodePilot(bytes)
  const pistolFile = await readFile(
    new URL('../../public/plugins/actor-anime-code/pistol.glb', import.meta.url),
  )
  const pistol = await decodePilot(pistolFile)
  const part = pistol.scene.getObjectByName('Pistol')
  if (!(part instanceof THREE.SkinnedMesh)) throw Error('Pilot fixture missing accessory')
  installPistolSlot(gltf.scene, part.geometry)
  const body = dress(gltf, sheets)
  const camera = new THREE.PerspectiveCamera(21)
  camera.position.set(0, 1.54, 1.2)
  const owner = new AbortController()
  const errors: string[] = []
  const requests: Parameters<ActorContext['request']>[0][] = []
  const ctx: ActorContext = {
    root,
    desk,
    camera,
    signal: owner.signal,
    request(options) {
      requests.push(options)
    },
    daylight: { center: new THREE.Vector3(), radius: 2 },
    assets: {} as ActorContext['assets'],
    error(message) {
      errors.push(message)
    },
  }
  return { body, ctx, sheets, gltf, errors, requests, owner }
}

export async function mountedPilot(root = new THREE.Group()) {
  const fixture = await pilotFixture(root)
  const actor = mountPilot(fixture.ctx, async () => fixture.body)
  await Promise.resolve()
  if (!actor.canManipulate?.()) throw Error('Pilot failed to mount: ' + fixture.errors.join(', '))
  return {
    ...fixture,
    actor,
    root,
    mesh: fixture.body.mesh,
    perform(cue: ActorPerformance | null) {
      actor.perform!(cue)
    },
    pose(time: number) {
      actor.tick!(time)
    },
    diagnostics: fixture.body.diagnostics,
    dispose: () => actor.dispose(),
  }
}
