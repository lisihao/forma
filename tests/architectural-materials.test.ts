import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { architecturalFinish, architecturalKeys } from '../plugins/material-matsynth/architectural'
import { createKernel, wasmPath } from '../plugins/material-matsynth/kernel'
import { MaterialLibrary } from '../plugins/material-matsynth/library'
import type { Bake } from '../plugins/material-matsynth/worker'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

test('all six materials are usable with no texture generation and release once', () => {
  const ctx = new AbortController()
  const library = new MaterialLibrary(async () => {
    throw Error('Fallback must not generate a texture')
  })
  const stop = library.enable()
  let paints = 0
  const finishes = architecturalKeys.map((key) =>
    architecturalFinish(
      { signal: ctx.signal, request: () => paints++ },
      key,
      { detail: false },
      library,
    ),
  )
  assert.equal(library.diagnostics().phase, 'idle')
  assert.equal(paints, 0)
  for (const { material, dispose } of finishes) {
    assert.ok(material instanceof THREE.MeshStandardMaterial)
    assert.equal(material.depthTest, true)
    assert.equal(material.map, null)
    let count = 0
    material.addEventListener('dispose', () => count++)
    dispose()
    dispose()
    assert.equal(count, 1)
  }
  assert.equal(finishes[4].material.transparent, true)
  assert.equal(finishes[4].material.depthWrite, false)
  assert.equal(finishes[5].material.transparent, false)
  stop()
})

test('real Matsynth maps share a lease and the last dispose frees all textures', async () => {
  const kernel = await createKernel(new Uint8Array(readFileSync('public' + wasmPath)))
  const baked: string[] = []
  const bake: Bake = async (names, settings) =>
    names.map((material) => {
      baked.push(material)
      return { ...settings, material, ms: 0, ...kernel({ material, ...settings }) }
    })
  const library = new MaterialLibrary(bake)
  const stop = library.enable()
  library.configure({ size: 48, seed: 7 })
  const a = new AbortController()
  const b = new AbortController()
  let paints = 0
  const one = architecturalFinish({ signal: a.signal, request: () => paints++ }, 'oak', {}, library)
  const two = architecturalFinish(
    { signal: b.signal, request: () => paints++ },
    'oak',
    { vertical: true },
    library,
  )
  await tick()
  assert.deepEqual(baked, ['oak'])
  assert.ok(one.material.map instanceof THREE.DataTexture)
  assert.equal(one.material.map, two.material.map)
  assert.equal(one.material.normalMap, two.material.normalMap)
  assert.equal(one.material.roughnessMap, two.material.roughnessMap)
  assert.deepEqual(one.material.map!.repeat.toArray(), [1.25, 1.25])
  assert.equal(one.material.map!.colorSpace, THREE.SRGBColorSpace)
  assert.equal(one.material.normalMap!.colorSpace, THREE.NoColorSpace)
  assert.ok(paints >= 2)
  let releases = 0
  for (const map of [one.material.map!, one.material.normalMap!, one.material.roughnessMap!])
    map.addEventListener('dispose', () => releases++)
  one.dispose()
  assert.equal(releases, 0)
  assert.ok(two.material.map)
  b.abort()
  assert.equal(releases, 3)
  two.dispose()
  assert.equal(releases, 3)
  assert.deepEqual(library.diagnostics().materials, [])
  stop()
})

test('all opaque architectural profiles use their own real Matsynth solids at metre scale', async () => {
  const kernel = await createKernel(new Uint8Array(readFileSync('public' + wasmPath)))
  const bake: Bake = async (names, settings) =>
    names.map((material) => ({
      ...settings,
      material,
      ms: 0,
      ...kernel({ material, ...settings }),
    }))
  const library = new MaterialLibrary(bake)
  const stop = library.enable()
  library.configure({ size: 32, seed: 7 })
  const ctrl = new AbortController()
  const entries = [
    ['oak', 'oak', 1.25],
    ['plaster', 'drywall', 2],
    ['stone', 'stone', 1.5],
    ['metal', 'brushed_steel', 3],
  ] as const
  const finishes = entries.map(([key]) =>
    architecturalFinish({ signal: ctrl.signal, request() {} }, key, {}, library),
  )
  await tick()
  for (let index = 0; index < entries.length; index++) {
    const [, name, scale] = entries[index]
    const { material } = finishes[index]
    assert.equal(material.map?.name, 'Matsynth/' + name + '/albedo')
    assert.equal(material.normalMap?.name, 'Matsynth/' + name + '/normal')
    assert.equal(material.roughnessMap?.name, 'Matsynth/' + name + '/surface')
    assert.deepEqual(material.map?.repeat.toArray(), [scale, scale])
  }
  ctrl.abort()
  assert.deepEqual(library.diagnostics().materials, [])
  stop()
})

test('vertical grain changes per-material UV and tangent normals without rotating the shared textures', () => {
  const ctx = new AbortController()
  const flat = architecturalFinish({ signal: ctx.signal, request() {} }, 'oak', { detail: false })
  const vertical = architecturalFinish({ signal: ctx.signal, request() {} }, 'oak', {
    detail: false,
    vertical: true,
  })
  const shader = {
    vertexShader: '#include <uv_vertex>',
    fragmentShader: '#include <normal_fragment_maps>',
  }
  vertical.material.onBeforeCompile(shader as never, {} as never)
  assert.match(shader.vertexShader, /vMapUv = vec2\(-vMapUv.y, vMapUv.x\)/)
  assert.match(shader.vertexShader, /vNormalMapUv = vec2\(-vNormalMapUv.y, vNormalMapUv.x\)/)
  assert.match(shader.vertexShader, /vRoughnessMapUv = vec2\(-vRoughnessMapUv.y, vRoughnessMapUv.x\)/)
  assert.match(shader.fragmentShader, /mapN.xy = vec2\(mapN.y, -mapN.x\)/)
  assert.notEqual(flat.material.customProgramCacheKey(), vertical.material.customProgramCacheKey())
  ctx.abort()
})

test('glass and water use dielectric IOR, static repeatable textures and neutral fallback', (t) => {
  const ctrl = new AbortController()
  t.after(() => ctrl.abort())
  let requests = 0
  const ctx = { signal: ctrl.signal, request: () => requests++ }
  const glass = architecturalFinish(ctx, 'glass')
  const water = architecturalFinish(ctx, 'water')
  const fallback = architecturalFinish(ctx, 'water', { detail: false })
  assert.ok(glass.material instanceof THREE.MeshPhysicalMaterial)
  assert.ok(water.material instanceof THREE.MeshPhysicalMaterial)
  assert.equal(glass.material.ior, 1.5)
  assert.equal(water.material.ior, 1.333)
  assert.equal(glass.material.metalness, 0)
  assert.equal(water.material.metalness, 0)
  assert.equal(glass.material.transparent, true)
  assert.equal(glass.material.forceSinglePass, true)
  assert.equal(glass.material.depthWrite, false)
  assert.equal(water.material.transparent, false)
  assert.equal(fallback.material.map, null)
  assert.equal(fallback.material.normalMap, null)
  assert.equal(requests, 0)

  for (const mat of [glass.material, water.material]) {
    const normal = mat.normalMap
    assert.ok(normal instanceof THREE.DataTexture)
    assert.equal(normal.colorSpace, THREE.NoColorSpace)
    assert.equal(normal.wrapS, THREE.RepeatWrapping)
    assert.equal(normal.wrapT, THREE.RepeatWrapping)
    const bytes = normal.image.data
    assert.ok(bytes)
    assert.ok(bytes.some((value: number, i: number) => i % 4 === 0 && value < 126))
    assert.ok(bytes.some((value: number, i: number) => i % 4 === 0 && value > 129))
    assert.ok(bytes.every((value: number, i: number) => i % 4 !== 2 || value >= 128))
  }
  const map = water.material.map
  assert.ok(map instanceof THREE.DataTexture)
  assert.equal(map.colorSpace, THREE.SRGBColorSpace)
  const tintBytes = map.image.data
  assert.ok(tintBytes)
  const light = [...tintBytes].filter((_, i) => i % 4 === 1) as number[]
  // Real water has low-contrast diffuse colour variation; specular lighting
  // is responsible for its highlights. Avoid the former high-contrast grid.
  const contrast = Math.max(...light) - Math.min(...light)
  assert.ok(contrast >= 8 && contrast <= 24)
  ctrl.abort()
})

test('optical maps are shared, survive another surface disposal and release on last owner', () => {
  const a = new AbortController()
  const b = new AbortController()
  const ctx = (ctrl: AbortController) => ({ signal: ctrl.signal, request() {} })
  const first = architecturalFinish(ctx(a), 'water')
  const second = architecturalFinish(ctx(b), 'water')
  const glassOne = architecturalFinish(ctx(a), 'glass')
  const glassTwo = architecturalFinish(ctx(b), 'glass')
  const maps = [first.material.map!, first.material.normalMap!, glassOne.material.normalMap!]
  assert.equal(first.material.map, second.material.map)
  assert.equal(first.material.normalMap, second.material.normalMap)
  assert.equal(glassOne.material.normalMap, glassTwo.material.normalMap)
  let disposed = 0
  for (const map of maps) map.addEventListener('dispose', () => disposed++)
  a.abort()
  assert.equal(disposed, 0)
  assert.ok(second.material.map)
  assert.ok(glassTwo.material.normalMap)
  second.dispose()
  assert.equal(disposed, 2)
  glassTwo.dispose()
  assert.equal(disposed, 3)
  b.abort()
  assert.equal(disposed, 3)
})

test('invalid names, colours and aborted mounts are rejected', () => {
  const ctrl = new AbortController()
  const ctx = { signal: ctrl.signal, request() {} }
  assert.throws(() => architecturalFinish(ctx, 'unknown' as never), RangeError)
  for (const tint of [-1, 0x1000000, NaN, 0.5])
    assert.throws(() => architecturalFinish(ctx, 'oak', { tint }), RangeError)
  ctrl.abort()
  assert.throws(() => architecturalFinish(ctx, 'oak'), /aborted/)
})
