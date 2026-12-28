import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  checkGlb,
  parseInput,
  parseUsd,
  safePath,
  verifyFile,
  verifyManifest,
} from '../tools/simready-fetch.mjs'

test('single asset identifiers and package paths reject traversal', () => {
  assert.deepEqual(parseInput('asset://nvidia-simready/object_a01@1'), {
    slug: 'object_a01',
    uri: 'asset://nvidia-simready/object_a01@1',
  })
  assert.equal(parseInput('object_a01').slug, 'object_a01')
  for (const value of [
    '../item',
    'asset://nvidia-simready/item',
    'item@2',
    'asset://other/item@1',
    'ITEM',
  ])
    assert.throws(() => parseInput(value))
  for (const value of ['/root', '../root', 'a/../b', 'a\\b', 'a//b', 'a/./b'])
    assert.throws(() => safePath(value))
  assert.equal(safePath('simready_usd/model.usda'), 'simready_usd/model.usda')
})

test('validates actual LFS and Git blob hashes and lengths', () => {
  const bytes = Buffer.from('sample')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const oid = createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
    .digest('hex')
  verifyFile(bytes, { path: 'a', size: bytes.length, oid })
  verifyFile(bytes, { path: 'a', size: bytes.length, oid, lfs: { oid: sha256, size: bytes.length } })
  assert.throws(() => verifyFile(Buffer.from('tamper'), { path: 'a', size: bytes.length, oid }))
  assert.throws(() =>
    verifyFile(bytes, {
      path: 'a',
      size: bytes.length,
      oid,
      lfs: { oid: '0'.repeat(64), size: bytes.length },
    }),
  )
})

test('reports authored USD values without inventing absent units or extents', () => {
  const data = parseUsd(
    '#usda 1.0\n(\n metersPerUnit = 0.01\n upAxis = "Z"\n float3 asset_extents = (10, 20, 30)\n string category = "vase"\n double mass = 2.5\n)',
  )
  assert.equal(data.metersPerUnit, 0.01)
  assert.equal(data.upAxis, 'Z')
  assert.deepEqual(data.assetExtents, [10, 20, 30])
  assert.equal(data.fields?.mass, 2.5)
  assert.equal(data.fields?.category, 'vase')
  assert.equal(parseUsd('#usda 1.0\n').metersPerUnit, null)
  assert.equal(parseUsd('PXR-USDC').format, 'binary-or-unknown')
})

test('BOM checks require the selected root, declared hashes and unambiguous package paths', () => {
  const path = 'simready_usd/prop.usda'
  const name = 'com.nvidia.simready.packaging.bom.json'
  const hash = { sha256: 'a'.repeat(64) }
  const item = { relative_path: path, size: 123, hash }
  const files = new Map([
    [path, { size: 123, digest: hash.sha256 }],
    ['.metadata/' + name, { size: 456, digest: hash.sha256 }],
  ])
  const pack = { metadata: [{ name, hash }] }
  const roots = { entries: [path] }
  const bom = { items: [item] }
  assert.deepEqual(verifyManifest(files, pack, roots, bom), { files: 2, metadata: 1, bom: 1 })
  assert.throws(() => verifyManifest(files, pack, { entries: ['simready_usd/wrong.usd'] }, bom))
  assert.throws(() => verifyManifest(files, pack, roots, { items: [item, item] }))
  assert.throws(() => verifyManifest(files, pack, roots, { items: [{ ...item, size: 999 }] }))
  assert.throws(() => verifyManifest(files, { metadata: [] }, roots, bom))
  assert.throws(() =>
    verifyManifest(files, pack, roots, { items: [{ ...item, hash: { sha256: 'b'.repeat(64) } }] }),
  )
})

test('USD payload annotations are kept as written and empty converter output is rejected', () => {
  const parsed = parseUsd(
    '#usda 1.0\nfloat physics:mass = 0.1\ntoken[] semantics:labels:material = ["steel"]\n',
  )
  assert.deepEqual(parsed.physicsProperties, ['float physics:mass = 0.1'])
  assert.deepEqual(parsed.semantics, ['token[] semantics:labels:material = ["steel"]'])
  assert.throws(() => checkGlb(Buffer.from('glTF')))
  const empty = Buffer.alloc(24)
  empty.write('glTF')
  empty.writeUInt32LE(2, 4)
  empty.writeUInt32LE(empty.length, 8)
  empty.writeUInt32LE(4, 12)
  empty.write('JSON{}  ', 16)
  assert.throws(() => checkGlb(empty), /网格/)
})
