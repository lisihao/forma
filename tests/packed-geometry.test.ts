import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { test } from 'node:test'
import { unpackGeometry } from '../src/spatial/packed-geometry'

for (const [kind, source, packed] of [
  ['fgm', 'public/guide/lin.fgm', 'public/habitat/lin.fgp'],
  ['mesh', 'public/objects/vase.mesh', 'public/habitat/vase.fgp'],
] as const) {
  test(`${kind} restores the exact source`, async () => {
    const bytes = readFileSync(packed)
    assert.deepEqual(await unpackGeometry(bytes, kind), new Uint8Array(readFileSync(source)))
    await assert.rejects(unpackGeometry(bytes, kind === 'fgm' ? 'mesh' : 'fgm'), /envelope/)
    await assert.rejects(unpackGeometry(bytes.subarray(0, bytes.length - 8), kind), /gzip/)
    const broken = gunzipSync(bytes)
    broken.writeUInt32LE(0xffffffff, 8)
    await assert.rejects(unpackGeometry(gzipSync(broken), kind), /envelope/)
  })
}

test('rejects gzip bombs and invalid blocks', async () => {
  await assert.rejects(unpackGeometry(gzipSync(Buffer.alloc(16 * 1024 * 1024 + 1)), 'fgm'), /limit/)
  const bytes = gunzipSync(readFileSync('public/habitat/lin.fgp'))
  bytes[16] = 99
  await assert.rejects(unpackGeometry(gzipSync(bytes), 'fgm'), /envelope/)
})
