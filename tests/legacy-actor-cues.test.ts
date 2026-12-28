import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { animateRig, loadRig } from '../plugins/actor-vrm/rig'
import { PluginRegistry } from '../src/plugins/registry'
import vrmPlugin from '../plugins/actor-vrm/index'
import { WorldFigures, type WorldCast } from '../src/spatial/world-figure'
import type { Projection } from '../src/spatial/layout'

const bytes = (path: string) => Uint8Array.from(readFileSync(path)).buffer
const daylight = { center: new THREE.Vector3(3, 2, 0), radius: 2 }

test('VRM points at moving targets, speaks independently of mood, and resets', async () => {
  const model = await loadRig(bytes('public/plugins/actor-vrm/atelier.vrm'))
  const rig = animateRig(model, daylight)
  rig.begin(0)
  const arm = model.humanoid.getNormalizedBoneNode('rightUpperArm')!
  const rest = arm.rotation.clone()
  const target = new THREE.Vector3(3, 1.5, 3)
  rig.perform({
    id: 'point',
    intent: 'point',
    mood: 'concerned',
    line: 'hello world',
    startedAt: 1,
    durationMs: 3000,
    target: () => target,
  })
  rig.tick(1.8)
  assert.ok(Math.abs(arm.rotation.x - rest.x) > 0.1)
  assert.ok((rig.diagnostics().mouth ?? 0) > 0)
  const head = model.humanoid.getNormalizedBoneNode('head')!
  const first = head.rotation.y
  target.x = -3
  rig.tick(1.9)
  assert.ok(Math.abs(head.rotation.y - first) > 0.2)
  rig.perform(null)
  rig.tick(2)
  assert.ok(Math.abs(arm.rotation.x - rest.x) < 1e-6)
  assert.equal(rig.diagnostics().mouth, 0)
  rig.dispose()
})

test('GNM cue applies to skinned geometry and clears without starting a loop', () => {
  const old = globalThis.document
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        getContext: () => ({
          drawImage() {},
          getImageData: (_x: number, _y: number, width: number, height: number) => ({
            width,
            height,
            data: new Uint8ClampedArray(width * height * 4),
          }),
        }),
      }),
    },
  })
  try {
    const root = new THREE.Group(),
      figures = new WorldFigures(root)
    const pose = { x: 1, z: 1, yaw: 0 }
    const cast: WorldCast = {
      assets: {
        fgm: bytes('public/guide/lin.fgm'),
        face: { width: 1254, height: 1254 } as HTMLImageElement,
        wardrobe: { width: 1024, height: 1536 } as HTMLImageElement,
      },
      specs: [
        { id: 'guide', name: 'Guide', pose, greeting: '', lines: [], canWalk: true, canSit: true },
      ],
      states: [{ id: 'guide', pose }],
    }
    const projection = {
      room: { w: 7, d: 7, clearance: 0, route: [], obstacles: [] },
      rows: [],
      clear: true,
      totalFen: 0,
    } as Projection
    const eye = new THREE.Vector3(3, 2, 7)
    figures.update(projection, cast, eye, 0)
    const positions = () =>
      Array.from((figures.meshes()[0].geometry.getAttribute('position') as THREE.BufferAttribute).array)
    figures.tick(1.8, eye)
    const base = positions()
    figures.perform({
      id: 'p',
      intent: 'point',
      mood: 'happy',
      startedAt: 1,
      durationMs: 3000,
      target: () => new THREE.Vector3(4, 1, 4),
    })
    figures.tick(1.8, eye)
    assert.notDeepEqual(positions(), base)
    figures.perform(null)
    figures.tick(1.8, eye)
    assert.deepEqual(positions(), base)
    figures.clear()
    assert.equal(root.children.length, 0)
  } finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: old })
  }
})

test('VRM late loading cannot resurrect a withdrawn performance', async () => {
  const registry = new PluginRegistry()
  registry.install(vrmPlugin)
  let release!: (value: ArrayBuffer) => void
  const delayed = new Promise<ArrayBuffer>((resolve) => {
    release = resolve
  })
  const file = new File([bytes('public/plugins/actor-vrm/atelier.vrm')], 'slow.vrm')
  file.arrayBuffer = () => delayed
  const root = new THREE.Group()
  let ready!: () => void
  const loaded = new Promise<void>((resolve) => {
    ready = resolve
  })
  const instance = registry.actors.mount('vrm', (extension, signal) =>
    extension.mount({
      file,
      root,
      signal,
      camera: new THREE.PerspectiveCamera(),
      daylight,
      desk: { x: 0, z: 0, top: 0 },
      assets: {} as never,
      request: ready,
      error: (e) => {
        throw Error(e)
      },
    }),
  )!
  const now = performance.now() / 1000
  instance.call('perform', (actor) =>
    actor.perform?.({ id: 's', intent: 'speak', line: 'hello', startedAt: now, durationMs: 10000 }),
  )
  instance.call('perform', (actor) => actor.perform?.(null))
  release(bytes('public/plugins/actor-vrm/atelier.vrm'))
  await loaded
  instance.call('tick', (actor) => actor.tick?.(now + 0.8))
  const result = instance.call('diagnostics', (actor) => actor.diagnostics?.()) as { mouth: number }
  assert.equal(result.mouth, 0)
  instance.dispose()
  assert.equal(root.children.length, 0)
  registry.dispose()
})

test('speech can change the jaw independently of emotion and smoothly closed lids', async () => {
  const { blinkAt, expressionAt } = await import('../src/plugins/actor-expression')
  assert.equal(blinkAt(0), 0)
  assert.equal(blinkAt(0.085), 1)
  assert.equal(blinkAt(0.22), 0)
  const cue = { id: 'test', startedAt: 1, intent: 'look' as const, mood: 'concerned' as const }
  const quiet = expressionAt(cue, 1.69)
  const voiced = expressionAt({ ...cue, line: '任务进度' }, 1.69)
  assert.equal(quiet.jawOpen, 0)
  assert.ok(voiced.jawOpen > 0)
  assert.equal(quiet.browInnerUp, 1)
  assert.equal(quiet.browInnerUp, voiced.browInnerUp)
  assert.equal(voiced.jawOpen, expressionAt({ ...cue, mood: 'happy', line: '任务进度' }, 1.69).jawOpen)
  assert.equal(expressionAt(cue, 3.5).weight, 0)
})
