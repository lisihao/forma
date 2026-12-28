import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js'
import { inspectSplatFile, splatKind } from '../plugins/actor-splat-gnm/formats'

const file = (data: Uint8Array | string, name: string) => new File([data as BlobPart], name)
function splat(n = 1) {
  const b = new Uint8Array(n * 32),
    v = new DataView(b.buffer)
  for (let i = 0; i < n; i++) {
    for (let j = 3; j < 6; j++) v.setFloat32(i * 32 + 4 * j, 1, true)
    b[i * 32 + 28] = 255
  }
  return b
}
const props = [
  'x',
  'y',
  'z',
  'opacity',
  'scale_0',
  'scale_1',
  'scale_2',
  'rot_0',
  'rot_1',
  'rot_2',
  'rot_3',
  'f_dc_0',
  'f_dc_1',
  'f_dc_2',
]
function ply() {
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex 1\n${props.map((p) => `property float ${p}\n`).join('')}end_header\n`
  const h = strToU8(header),
    b = new Uint8Array(h.length + props.length * 4)
  b.set(h)
  return b
}
function webp() {
  const b = new Uint8Array(30)
  b.set(strToU8('RIFF'), 0)
  new DataView(b.buffer).setUint32(4, 22, true)
  b.set(strToU8('WEBPVP8X'), 8)
  return b
}
function sog(ref = 'texture.webp', count = 1) {
  const meta = {
    version: 2,
    count,
    means: { mins: [0, 0, 0], maxs: [1, 1, 1], files: [ref] },
    scales: { codebook: [0], files: [ref] },
    quats: { files: [ref] },
    sh0: { codebook: [0], files: [ref] },
  }
  return zipSync({
    'meta.json': strToU8(JSON.stringify(meta)),
    'texture.webp': webp(),
  })
}
test('extension and structural bounds for SPLAT and Gaussian PLY', async () => {
  assert.equal(splatKind('x.SPLAT'), 'splat')
  assert.equal(await inspectSplatFile(file(splat(), 'x.splat')), 1)
  assert.equal(await inspectSplatFile(file(ply(), 'x.ply')), 1)
  await assert.rejects(inspectSplatFile(file(splat(2), 'x.splat'), 1))
  await assert.rejects(inspectSplatFile(file(splat().subarray(1), 'x.splat')))
  await assert.rejects(inspectSplatFile(file(splat(), 'x.ply')))
  await assert.rejects(inspectSplatFile(file(ply().subarray(0, -1), 'x.ply')))
  await assert.rejects(inspectSplatFile(file(ply(), 'x.ksplat')))
  await assert.rejects(inspectSplatFile(file(splat(), 'x.splat'), 1_000_001))
})
test('SOG requires bounded, local archive members and metadata count', async () => {
  assert.equal(await inspectSplatFile(file(sog(), 'x.sog')), 1)
  await assert.rejects(inspectSplatFile(file(sog('https://example.com/x.webp'), 'x.sog')))
  await assert.rejects(inspectSplatFile(file(sog('texture.webp', 2), 'x.sog'), 1))
  await assert.rejects(inspectSplatFile(file(zipSync({ '../meta.json': strToU8('{}') }), 'x.sog')))
  await assert.rejects(inspectSplatFile(file(splat(), 'x.sog')))
})
test('invalid RAD rejected and abort propagated', async () => {
  await assert.rejects(inspectSplatFile(file(new Uint8Array(16), 'x.rad')))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(inspectSplatFile(file(splat(), 'x.splat'), undefined, controller.signal), {
    name: 'AbortError',
  })
})
