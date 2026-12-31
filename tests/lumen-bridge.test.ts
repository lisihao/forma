import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lumenMaterials,
  modelBounds,
  makeLumenScene,
  shotSchema,
  studioHDR,
} from '../tools/render/lumen-scene'
import { checkPathResult, localLumen } from '../tools/render/lumen-bridge'

function specimen(uri?: string) {
  const gltf = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [
      { translation: [3, 2, -1], scale: [0.5, 0.5, 0.5], children: [1] },
      { mesh: 0, translation: [0, 1, 0] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ min: [-1, 0, -1], max: [1, 2, 1] }],
    buffers: [{ byteLength: 4, uri }],
    materials: [{ extensions: { KHR_materials_transmission: { transmissionFactor: 0.82 } } }],
  }
  const raw = JSON.stringify(gltf),
    json = Buffer.from(raw.padEnd(Math.ceil(raw.length / 4) * 4, ' '))
  const header = Buffer.alloc(20)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + json.length + 12, 8)
  header.writeUInt32LE(json.length, 12)
  header.write('JSON', 16)
  return Buffer.concat([header, json, Buffer.from([4, 0, 0, 0, 66, 73, 78, 0, 25, 41, 66, 88])])
}
test('Lumen frames a transformed GLB in world coordinates, permits only bounded numeric camera controls', () => {
  const bytes = specimen(),
    box = modelBounds(bytes)
  assert.deepEqual(box.center.toArray(), [3, 3, -1])
  assert.equal(box.base, 2.5)
  const camera = { position: [4, 3, 0], target: [3, 3, -1], fov: 41 } as const
  const graph = makeLumenScene(bytes, shotSchema.parse({ camera, samples: 256, bounces: 6 }))
  const node = (type: string) => graph.nodes.find((n) => n.type === type)!.params
  assert.deepEqual(node('camera_3d').position, camera.position)
  assert.equal(node('render_3d').path_tracing, true)
  assert.equal(node('render_3d').path_samples, 256)
  assert.equal(node('render_3d').path_bounces, 6)
  assert.equal(node('model_3d').source, 'subject.glb')
  assert.throws(() => modelBounds(specimen('external.dat')))
  assert.throws(() => modelBounds(bytes.subarray(0, -4)))
  assert.throws(() => shotSchema.parse({ camera: { ...camera, position: '=vec3(0,0,0)' } }))
  assert.throws(() => shotSchema.parse({ nodes: [] }))
  const orbit = makeLumenScene(bytes, { orbit: { fps: 24, seconds: 5, arc: 360 } })
  assert.equal(orbit.timeline.duration_frames, 120)
  assert.match(String(orbit.nodes[0].params.position), /^=vec3\(/)
  assert.equal(studioHDR(256).subarray(0, 10).toString(), '#?RADIANCE')
})

test('the 0.9 thin pane adaptation never writes to the author GLB or changes its binary payload', () => {
  const source = specimen(),
    original = Buffer.from(source)
  const { data, transmissionPanes } = lumenMaterials(source)
  assert.deepEqual(original, source)
  assert.equal(transmissionPanes, 1)
  assert.deepEqual(data.subarray(-12), source.subarray(-12))
  assert.deepEqual(modelBounds(source), modelBounds(data))
  const mat = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12))).materials[0]
  assert.equal(mat.alphaMode, 'BLEND')
  assert.ok(Math.abs(mat.pbrMetallicRoughness.baseColorFactor[3] - 0.18) < 1e-8)
})
test('reject raster fallbacks and do not infer OIDN state from the requested settings', async () => {
  const log = 'selected wgpu adapter adapter=Apple M4 backend=Metal device_type=IntegratedGpu'
  const ok = { ok: true, diagnostics: [] }
  assert.throws(() => checkPathResult(ok, '', true))
  assert.throws(() =>
    checkPathResult(
      { ...ok, diagnostics: [{ code: 'scene.path_tracing_unavailable', message: '' }] },
      log,
      true,
    ),
  )
  assert.equal(checkPathResult(ok, log, true).oidn, 'off')
  assert.equal(
    checkPathResult(ok, log + '\nopened Open Image Denoise on_cpu=false', true).oidn,
    'Metal',
  )
  assert.equal(checkPathResult(ok, log + '\nopened Open Image Denoise on_cpu=true', true).oidn, 'CPU')
  assert.equal(await localLumen('missing-installation'), undefined)
})
