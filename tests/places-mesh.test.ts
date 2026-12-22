import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { MeshComposer, type Actor } from '../src/places/mesh.ts'

const wasm = await WebAssembly.compile(await readFile('public/forma.wasm'))
const needsWasm = {}
const pic = (r: number, g: number, b: number) => ({
  w: 1,
  h: 1,
  data: new Uint8ClampedArray([r, g, b, 255]),
})
const vertices = new Float32Array([
  -0.5, -0.5, -2, 0, 0, 1, 0, 0, 0.5, -0.5, -2, 0, 0, 1, 1, 0, 0, 0.5, -2, 0, 0, 1, 0.5, 1,
])
const indices = new Uint32Array([0, 1, 2])
const actor = (id: string): Actor => ({
  id,
  vertices,
  indices,
  tex: pic(180, 100, 60),
  at: [0, 0, 0],
  yaw: 0,
})
const frame = () => ({
  names: [''],
  rgba: new Uint8ClampedArray(31 * 31 * 4),
  depth: new Uint16Array(31 * 31),
  owner: new Uint16Array(31 * 31),
  cam: new Float32Array([31, 31, 0, 0, 0, 0, 0, 60, 0, 0, 0, 1, 0, 1]),
})

test(
  'legacy and material meshes coexist, preserve owner and enforce material limits',
  needsWasm,
  () => {
    const renderer = new MeshComposer(wasm!)
    const f = frame()
    const legacy = actor('person')
    renderer.draw(f, [legacy])
    assert.equal(f.owner[15 * 31 + 15], 1)
    assert.equal(f.depth[15 * 31 + 15], 2000)
    const legacyPixel = f.rgba.slice((15 * 31 + 15) * 4, (15 * 31 + 15) * 4 + 4)
    const material = {
      ...actor('object'),
      metallic: 0.8,
      roughness: 0.25,
      tint: [0.5, 1, 1] as [number, number, number],
      arm: pic(255, 128, 255),
      normal: pic(128, 128, 255),
      ground: 0,
    }
    const other = frame()
    renderer.draw(other, [material, legacy])
    assert.equal(other.owner[15 * 31 + 15], 1)
    assert.notDeepEqual(other.rgba.slice((15 * 31 + 15) * 4, (15 * 31 + 15) * 4 + 4), legacyPixel)
    const many = Array.from({ length: 12 }, (_, i) => ({ ...material, id: `item${i}` }))
    assert.doesNotThrow(() => renderer.draw(frame(), [legacy, ...many]))
    assert.throws(() => renderer.draw(frame(), [...many, material]), /十二/)
    assert.throws(
      () => renderer.draw(frame(), [{ ...material, normal: { ...pic(1, 2, 3), w: 2 } }]),
      /纹理/,
    )
  },
)

test('shadow map is reused across cameras and invalidated by pose and cast changes', needsWasm, () => {
  const renderer = new MeshComposer(wasm!)
  const holder = renderer as unknown as { api: { places_cast: (...args: number[]) => number } }
  const api = holder.api
  const original = api.places_cast
  let calls = 0
  holder.api = {
    ...api,
    places_cast: (...args) => {
      calls++
      return original(...args)
    },
  }
  const obj = {
    ...actor('static'),
    cast: true,
    ground: 0.8,
    at: [0, 0.8, 0] as [number, number, number],
  }
  renderer.draw(frame(), [obj])
  const movedCam = frame()
  movedCam.cam[2] = 0.2
  renderer.draw(movedCam, [obj])
  assert.equal(calls, 1)
  renderer.draw(frame(), [{ ...obj, yaw: 0.1 }])
  assert.equal(calls, 2)
  renderer.draw(frame(), [{ ...obj, cast: false }])
  renderer.draw(frame(), [obj])
  assert.equal(calls, 3)
})

test('WASM rejects out of bounds inputs without trapping', needsWasm, () => {
  const api = new WebAssembly.Instance(wasm!, {}).exports as unknown as {
    places_cast: (...x: number[]) => number
    places_ground: (...x: number[]) => number
    places_mesh: (...x: number[]) => number
  }
  assert.equal(api.places_ground(4, 0xfffffff0, 4), 0)
  assert.equal(api.places_cast(4, 0xfffffff0, 4, 3, 4, 3, 0), 0)
  assert.equal(api.places_mesh(4, 0xfffffff0, 4, 3, 4, 3, 4, 1, 1, 0, 0, 0, 0, 0, 0, 0), 0)
})

test(
  'contact masks reuse geometry across camera changes and are removed while held',
  {
    skip: WebAssembly.Module.exports(wasm).some((e) => e.name === 'places_contact')
      ? false
      : 'contact ABI not in public WASM yet',
  },
  () => {
    const renderer = new MeshComposer(wasm)
    const holder = renderer as unknown as {
      api: {
        places_contact: (...args: number[]) => number
        places_contact_ground: (...args: number[]) => number
      }
    }
    const api = holder.api
    let calls = 0
    let composites = 0
    holder.api = {
      ...api,
      places_contact_ground: (...args) => {
        composites++
        return api.places_contact_ground(...args)
      },
      places_contact: (...args) => {
        calls++
        return api.places_contact(...args)
      },
    }
    const item = {
      ...actor('object'),
      cast: true,
      ground: 0,
      at: [0, 0, 0] as [number, number, number],
    }
    renderer.draw(frame(), [item])
    const rotated = frame()
    rotated.cam[5] = 0.1
    renderer.draw(rotated, [item])
    assert.equal(calls, 1)
    renderer.draw(frame(), [{ ...item, cast: false }])
    assert.equal(calls, 1)
    assert.equal(composites, 2)
    renderer.draw(frame(), [item])
    assert.equal(calls, 2)
    renderer.draw(frame(), [{ ...item, at: [0, 0.04, 0] }])
    assert.equal(calls, 3)
  },
)
