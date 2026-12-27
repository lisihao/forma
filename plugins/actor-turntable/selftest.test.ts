import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { parseCard, nearestFrame } from './card'
import actor, { makeSprite } from './index'
import { PluginRegistry } from '../../src/plugins/registry'

const card = () => ({
  schema: 'forma.actor-turntable/1',
  name: 'Companion',
  image: 'data:image/png;base64,AAAA',
  columns: 2,
  rows: 2,
  frames: [
    { angle: 0, column: 0, row: 0 },
    { angle: 90, column: 1, row: 0 },
    { angle: 180, column: 0, row: 1 },
    { angle: 270, column: 1, row: 1 },
  ],
  attribution: { creator: 'Artist', source: 'local', license: 'MITNC-1.0', changes: 'none' },
})

test('validates a self-contained card and chooses the closest wraparound view', () => {
  const c = parseCard(JSON.stringify(card()))
  assert.equal(nearestFrame(c, 359).angle, 0)
  assert.equal(nearestFrame(c, 91).angle, 90)
  for (const invalid of [
    { ...card(), image: 'https://example.com/image.png' },
    { ...card(), attribution: {} },
    { ...card(), frames: [{ angle: 360, column: 0, row: 0 }] },
    { ...card(), frames: [card().frames[0], card().frames[0]] },
  ])
    assert.throws(() => parseCard(JSON.stringify(invalid)))
  const tagged = parseCard(
    JSON.stringify({
      ...card(),
      frames: [...card().frames, { angle: 0, column: 1, row: 2, expression: 'happy' }],
      rows: 3,
    }),
  )
  assert.equal(nearestFrame(tagged, 0, 'happy').expression, 'happy')
})

test('one mesh renders a camera-facing frame and ground and disposes all resources', () => {
  let closed = 0
  const bitmap = {
    width: 200,
    height: 400,
    close() {
      closed++
    },
  } as ImageBitmap
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(10, 1, 0)
  camera.updateMatrixWorld()
  let opaque = true,
    crop = -1
  const sprite = makeSprite(parseCard(JSON.stringify(card())), bitmap, camera, {
    texture: new THREE.CanvasTexture({ width: 200, height: 200 } as OffscreenCanvas),
    select: (rect) => {
      crop = rect.x
    },
    hit: () => opaque,
  })
  const root = new THREE.Group()
  root.add(sprite.mesh)
  root.updateMatrixWorld(true)
  const mat = sprite.mesh.material as THREE.ShaderMaterial
  let disposed = 0
  sprite.mesh.geometry.addEventListener('dispose', () => disposed++)
  mat.addEventListener('dispose', () => disposed++)
  mat.uniforms.atlas.value.addEventListener('dispose', () => disposed++)
  const target = new THREE.WebGLRenderTarget()
  target.texture.userData.formaPainted = true
  const renderer = { getRenderTarget: () => target }
  sprite.mesh.onBeforeRender(
    renderer as THREE.WebGLRenderer,
    new THREE.Scene(),
    camera,
    sprite.mesh.geometry,
    mat,
    null as never,
  )
  assert.equal(crop, 0.5)
  assert.deepEqual(mat.uniforms.extent.value.toArray(), [0.5, 1])
  assert.equal(mat.blending, THREE.CustomBlending)
  target.dispose()
  assert.equal(sprite.mesh.geometry.index!.count, 12)
  const ray = new THREE.Raycaster(new THREE.Vector3(10, 0.9, 0), new THREE.Vector3(-1, 0, 0))
  assert.equal(sprite.pick(ray), true)
  opaque = false
  assert.equal(sprite.pick(ray), false)
  opaque = true
  assert.equal(
    sprite.pick(new THREE.Raycaster(new THREE.Vector3(10, 0.9, 2), new THREE.Vector3(-1, 0, 0))),
    false,
  )
  sprite.dispose()
  assert.equal(root.children.length, 0)
  assert.equal(disposed, 3)
  assert.equal(closed, 1)
})

test('local validation rejects malformed files and extension is registered', async () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(actor), true)
  const extension = registry.actors.list().find((a) => a.id === 'turntable')!
  assert.ok(extension)
  await assert.rejects(
    extension.file!.validate(new File(['{}'], 'card.json'), new AbortController().signal),
  )
  await assert.rejects(
    extension.file!.validate(new File(['{}'], 'card.txt'), new AbortController().signal),
  )
  registry.dispose()
})

test('mount, performance timeout and late decode release on hot switch', async () => {
  const original = globalThis.createImageBitmap
  const originalCanvas = globalThis.OffscreenCanvas
  globalThis.OffscreenCanvas = class {
    width: number
    height: number
    constructor(width: number, height: number) {
      this.width = width
      this.height = height
    }
    getContext() {
      return {
        drawImage() {},
        clearRect() {},
        getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(255) }),
      }
    }
  } as unknown as typeof OffscreenCanvas
  let releaseDecode!: (bitmap: ImageBitmap) => void
  let started!: () => void
  const decoding = new Promise<void>((resolve) => {
    started = resolve
  })
  let closed = 0
  const bitmap = () =>
    ({
      width: 200,
      height: 400,
      close() {
        closed++
      },
    }) as ImageBitmap
  try {
    globalThis.createImageBitmap = (() => {
      started()
      return new Promise<ImageBitmap>((resolve) => {
        releaseDecode = resolve
      })
    }) as typeof createImageBitmap
    const registry = new PluginRegistry()
    registry.install(actor)
    const ext = registry.actors.list().find((a) => a.id === 'turntable')!
    const file = new File([JSON.stringify(card())], 'card.json')
    const root = new THREE.Group()
    let requests = 0
    let errors = 0
    const context = {
      file,
      root,
      camera: new THREE.PerspectiveCamera(),
      signal: new AbortController().signal,
      desk: { x: 0, z: 0, top: 1 },
      assets: {} as never,
      daylight: {} as never,
      request() {
        requests++
      },
      error() {
        errors++
      },
    }
    const late = ext.mount(context)
    await decoding
    late.dispose()
    releaseDecode(bitmap())
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(closed, 1)
    assert.equal(root.children.length, 0)
    assert.equal(requests, 0)
    globalThis.createImageBitmap = (async () => bitmap()) as typeof createImageBitmap
    const instance = ext.mount(context)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(root.children.length, 1)
    const count = requests
    instance.perform?.({
      id: 'cue',
      intent: 'speak',
      mood: 'happy',
      startedAt: 10,
      durationMs: 1000,
      target: () => new THREE.Vector3(1, 0, 0),
    })
    instance.tick?.(10.5)
    const material = (root.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
    assert.notEqual(material.uniforms.lean.value, 0)
    instance.perform?.(null)
    assert.equal(material.uniforms.lean.value, 0)
    assert.equal(requests, count)
    instance.tick?.(11.1)
    instance.dispose()
    assert.equal(root.children.length, 0)
    assert.equal(closed, 2)
    assert.equal(errors, 0)
    registry.dispose()
  } finally {
    globalThis.createImageBitmap = original
    globalThis.OffscreenCanvas = originalCanvas
  }
})

test('normalizes real upstream pose and camera fields only when the view is unambiguous', () => {
  const input = {
    ...card(),
    frames: [
      {
        column: 0,
        row: 0,
        sleepy: {
          name: 'Standing',
          nameEn: 'Standing',
          desc: '',
          prompt: '',
          tags: ['smiling'],
          fields: {
            pose: 'looking at camera',
            camera: 'front view',
            framing: 'full body',
            mood: 'happy',
            selfie: '否',
          },
        },
      },
      {
        column: 1,
        row: 0,
        figurecue: {
          path: 'poses/123/123-mannequin-female-original.webp',
          id: '123',
          action_en: ['Pointing'],
          camera_view_en: ['Right view'],
          framing: 'original',
        },
      },
      { column: 0, row: 1, angle: 180, figurecue: { action_en: [], camera_view_en: ['Side view'] } },
    ],
  }
  const parsed = parseCard(JSON.stringify(input))
  assert.deepEqual(
    parsed.frames.map(({ angle, expression, pose }) => [angle, expression, pose]),
    [
      [0, 'happy', 'look'],
      [90, undefined, 'point'],
      [180, undefined, undefined],
    ],
  )
  assert.throws(
    () =>
      parseCard(
        JSON.stringify({
          ...input,
          frames: [{ column: 0, row: 0, figurecue: { camera_view_en: ['Side view'] } }],
        }),
      ),
    /帧无效/,
  )
})

test('uses explicitly cropped non-grid card views and rejects invalid rectangles', () => {
  const input = {
    ...card(),
    columns: 1,
    rows: 1,
    frames: [
      {
        rect: { x: 0.05, y: 0.1, width: 0.2, height: 0.8 },
        sleepy: { fields: { camera: 'front view' } },
      },
      {
        rect: { x: 0.4, y: 0.1, width: 0.25, height: 0.8 },
        sleepy: { fields: { camera: 'back view' } },
      },
    ],
  }
  const parsed = parseCard(JSON.stringify(input))
  assert.deepEqual(
    parsed.frames.map((frame) => frame.angle),
    [0, 180],
  )
  assert.throws(() =>
    parseCard(
      JSON.stringify({
        ...input,
        frames: [{ angle: 0, rect: { x: 0.9, y: 0, width: 0.5, height: 1 } }],
      }),
    ),
  )
})

test('the bundled card has independent portrait crops and eight directions for each reaction', async () => {
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(
    new URL('../../public/plugins/actor-turntable/companion.json', import.meta.url),
    'utf8',
  )
  const card = parseCard(text)
  assert.equal(new Set(card.frames.filter((f) => f.detail).map((f) => f.angle)).size, 16)
  for (const mood of ['happy', 'concerned']) {
    const angles = new Set<number>()
    for (let i = 0; i < 8; i++) angles.add(nearestFrame(card, i * 45, mood).angle)
    assert.equal(angles.size, 8)
  }
  assert.equal(nearestFrame(card, 359).angle, 0)
  assert.throws(() =>
    parseCard(
      JSON.stringify({
        ...card,
        frames: [{ ...card.frames[0], detail: { x: 0, y: 0, width: 1.1, height: 1 } }],
      }),
    ),
  )
})
