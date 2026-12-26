import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { PluginRegistry } from '../../src/plugins/registry'
import { loadRig, inspectContainer, animateRig } from './rig'
import actor from './index'
import { openHabitat } from '../../src/composer/habitat-session'
import { readHabitat } from '../../src/composer/habitat'
import personal from '../../examples/habitat/personal-study.json'

const path = '/plugins/actor-vrm/atelier.vrm'
const payload = readFileSync(new URL('../../public' + path, import.meta.url))
const binary = () => new Uint8Array(payload).buffer
const daylight = { center: new THREE.Vector3(3.2, 2, 0), radius: 2 }

test('three-vrm loads a complete embedded VRM 1.0 with a responsive rig and morph targets', async () => {
  const model = await loadRig(binary())
  assert.equal(THREE.REVISION, '187')
  assert.equal(model.meta.metaVersion, '1')
  assert.equal(model.meta.name, 'Atelier')
  const rig = animateRig(model, daylight)
  const raw = model.humanoid.getRawBoneNode('leftUpperArm')!
  assert.ok(Math.abs(raw.rotation.z) > 1)
  const animated = new Set<number>()
  rig.scene.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.morphTargetInfluences)
      o.morphTargetInfluences.forEach((_, i) => animated.add(i))
  })
  assert.ok(animated.has(0) && animated.has(1))
  const influence = (i: number) => {
    let value = 0
    rig.scene.traverse((m) => {
      if (m instanceof THREE.SkinnedMesh) value = Math.max(value, m.morphTargetInfluences?.[i] ?? 0)
    })
    return value
  }
  rig.begin(1)
  const initial = rig.head()
  rig.tick(1.58)
  assert.ok(influence(0) > 0.95)
  assert.ok(initial.distanceTo(rig.head()) > 0.001)
  rig.speak(3)
  rig.tick(3.4)
  assert.ok(influence(1) > 0.5)
  rig.tick(5)
  assert.equal(influence(0), 0)
  assert.equal(influence(1), 0)
  rig.dispose()
})

test('malformed and externally referenced GLBs fail before Three can resolve a file', async () => {
  assert.throws(() => inspectContainer(new ArrayBuffer(12)), /完整/)
  assert.throws(() => inspectContainer(binary().slice(0, -1)), /完整/)
  const doc = JSON.parse(payload.toString('utf8', 20, 20 + payload.readUInt32LE(12)))
  for (const key of ['buffers', 'images']) {
    const text = Buffer.from(JSON.stringify({ ...doc, [key]: [{ uri: 'https://invalid.example/a' }] }))
    const bytes = Buffer.concat([payload.subarray(0, 20), text])
    bytes.writeUInt32LE(bytes.length, 8)
    bytes.writeUInt32LE(text.length, 12)
    await assert.rejects(loadRig(new Uint8Array(bytes).buffer), /内嵌/)
  }
})

test('a real file can mount, speak and release its geometry on disable, including late completions', async () => {
  const registry = new PluginRegistry()
  assert.ok(registry.install(actor))
  assert.deepEqual(registry.resources(), [path])
  const file = new File([binary()], 'local.vrm')
  const root = new THREE.Group(),
    view = readHabitat(openHabitat(personal).session.current)
  const requests: unknown[] = [],
    errors: string[] = []
  let loaded!: () => void
  let reject!: (error: Error) => void
  const mounted = new Promise<void>((resolve, fail) => {
    loaded = resolve
    reject = fail
  })
  const mount = () =>
    registry.actors.mount('vrm', (extension, signal) =>
      extension.mount({
        file,
        root,
        signal,
        camera: new THREE.PerspectiveCamera(),
        daylight,
        desk: { x: 3.2, z: 2.62, top: 0.82 },
        assets: {} as never,
        request(options) {
          requests.push(options)
          loaded()
        },
        error(e) {
          errors.push(e)
          reject(Error(e))
        },
      }),
    )!
  const late = mount()
  late.dispose()
  await registry.actors.run('vrm', (extension, signal) => extension.file!.validate(file, signal))
  assert.equal(requests.length, 0)
  const instance = mount()
  instance.call('update', (a) => a.update(view))
  await mounted
  assert.deepEqual(errors, [])
  assert.equal(root.children.length, 1)
  assert.ok(requests.length > 0)
  let disposed = 0
  root.traverse((m) => {
    if (m instanceof THREE.Mesh) m.geometry.addEventListener('dispose', () => disposed++)
  })
  assert.ok(instance.call('head', (a) => a.head?.())!.y > 1)
  instance.call('speak', (a) => a.speak?.(1))
  instance.call('tick', (a) => a.tick?.(1.4))
  assert.ok(registry.disable(actor.id))
  const count = requests.length
  assert.equal(root.children.length, 0)
  assert.ok(disposed > 0)
  assert.equal(instance.active, false)
  instance.call('speak', (a) => a.speak?.(3))
  assert.equal(requests.length, count)
  assert.deepEqual(registry.errors, [])
  registry.dispose()
  assert.deepEqual(registry.resources(), [])
})
