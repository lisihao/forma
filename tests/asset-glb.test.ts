import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importGlb } from '../src/spatial/glb'
import { openScript } from '../src/spatial/script'

const read = (v: number) =>
  new Uint8Array(readFileSync(new URL(`../public/objects/forma-console-v${v}.glb`, import.meta.url)))
function mutate(bytes: Uint8Array, edit: (doc: any) => void) {
  const data = Buffer.from(bytes),
    jsonLength = data.readUInt32LE(12),
    doc = JSON.parse(data.subarray(20, 20 + jsonLength).toString())
  edit(doc)
  let json = Buffer.from(JSON.stringify(doc))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
  const tail = data.subarray(20 + jsonLength),
    header = Buffer.alloc(20)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + json.length + tail.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.writeUInt32LE(0x4e4f534a, 16)
  return new Uint8Array(Buffer.concat([header, json, tail]))
}

test('original revisions preserve identities, geometry reuse, normalization and valid Workspace proxies', async () => {
  const a = await importGlb(read(1)),
    b = await importGlb(read(2))
  assert.match(a.digest, /^[a-f0-9]{64}$/)
  assert.notEqual(a.digest, b.digest)
  assert.deepEqual(
    a.parts.map((p) => p.key),
    ['deck', 'speaker-left', 'speaker-right', 'record', 'tonearm', 'feet'],
  )
  assert.deepEqual(new Set(a.parts.map((p) => p.key)), new Set(b.parts.map((p) => p.key)))
  const left = a.parts.find((p) => p.key === 'speaker-left')!,
    right = a.parts.find((p) => p.key === 'speaker-right')!
  assert.equal(left.name, right.name)
  assert.equal(left.primitives[0].geometryKey, right.primitives[0].geometryKey)
  assert.notDeepEqual(left.primitives[0].positions, right.primitives[0].positions)
  for (const p of a.parts) {
    const other = b.parts.find((x) => x.key === p.key)!
    assert.deepEqual(other.proxy, p.proxy)
    assert.deepEqual(
      other.primitives.map((q) => q.color),
      p.primitives.map((q) => q.color),
    )
    for (const g of p.primitives)
      for (const v of [...g.positions, ...g.normals]) assert.ok(Number.isFinite(v))
  }
  const positions = a.parts.flatMap((p) => p.primitives.flatMap((g) => Array.from(g.positions)))
  const xs = positions.filter((_, i) => i % 3 === 0),
    ys = positions.filter((_, i) => i % 3 === 1),
    zs = positions.filter((_, i) => i % 3 === 2)
  assert.ok(Math.abs(Math.min(...xs) + Math.max(...xs)) < 1e-6)
  assert.ok(Math.abs(Math.min(...zs) + Math.max(...zs)) < 1e-6)
  assert.ok(Math.abs(Math.min(...ys)) < 1e-6)
  assert.doesNotThrow(() =>
    openScript({
      version: 1,
      definition: {
        space: 'studio',
        room: { w: 3, d: 3, clearance: 0, obstacles: [], route: [] },
        catalogue: [{ key: 'console', name: 'Console', parts: a.parts.map((p) => p.proxy) }],
        budgetFen: 0,
        uncertainty: 0,
      },
      changes: [],
    }),
  )
})

test('explicit node mapping handles missing IDs but rejects ambiguity and unmatched mappings', async () => {
  const without = mutate(read(1), (d) => {
    delete d.nodes[2].extras.formaId
  })
  await assert.rejects(importGlb(without), /missing or duplicate part identity/)
  assert.equal(
    (await importGlb(without, { identities: { 2: 'speaker-left' } })).parts[1].key,
    'speaker-left',
  )
  await assert.rejects(
    importGlb(without, { identities: { 2: 'speaker-left', 99: 'unknown' } }),
    /unmatched identity/,
  )
  await assert.rejects(importGlb(read(1), { identities: { 2: 'other' } }), /conflicting identity/)
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.nodes[3].extras.formaId = 'speaker-left'
      }),
    ),
    /duplicate part identity/,
  )
})

test('rejects malformed, unsupported, non-finite and resource-exhausting assets', async () => {
  await assert.rejects(importGlb(new Uint8Array(30)), /header/)
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.buffers[0].uri = 'https://example.com/buffer'
      }),
    ),
    /external/,
  )
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.nodes[0].children.push(0)
      }),
    ),
    /cycle/,
  )
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.nodes[0].scale = [0, 1, 1]
      }),
    ),
    /singular/,
  )
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.nodes[0].translation = [1e8, 0, 0]
      }),
    ),
    /transformed geometry/,
  )
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.accessors[d.meshes[0].primitives[0].attributes.POSITION].count = 2_000_000
      }),
    ),
    /accessor count/,
  )
  await assert.rejects(
    importGlb(
      mutate(read(1), (d) => {
        d.extensionsRequired = ['KHR_draco_mesh_compression']
      }),
    ),
    /unsupported extensions/,
  )
  const bytes = read(1),
    data = Buffer.from(bytes),
    length = data.readUInt32LE(12),
    doc = JSON.parse(data.subarray(20, 20 + length).toString()),
    binStart = 20 + length + 8
  const view =
    doc.bufferViews[doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION].bufferView]
  data.writeFloatLE(NaN, binStart + view.byteOffset)
  await assert.rejects(importGlb(new Uint8Array(data)), /non-finite/)
})

test('asset generator is deterministic', () => {
  const temp = mkdtempSync(join(tmpdir(), 'forma-console-'))
  try {
    execFileSync(process.execPath, ['tools/make-asset.mjs', '--output-dir', temp], {
      cwd: new URL('..', import.meta.url),
    })
    for (const revision of [1, 2])
      assert.deepEqual(
        new Uint8Array(readFileSync(join(temp, `forma-console-v${revision}.glb`))),
        read(revision),
      )
    assert.throws(() =>
      execFileSync(process.execPath, ['tools/make-asset.mjs'], {
        cwd: new URL('..', import.meta.url),
        stdio: 'pipe',
      }),
    )
    assert.throws(() =>
      execFileSync(process.execPath, ['tools/make-asset.mjs', '--output-dir', temp], {
        cwd: new URL('..', import.meta.url),
        stdio: 'pipe',
      }),
    )
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('nested rotation transforms normals and reflection reverses winding', async () => {
  const base = await importGlb(read(1))
  const turned = await importGlb(
    mutate(read(1), (d) => {
      d.nodes[0].rotation = [0, Math.SQRT1_2, 0, Math.SQRT1_2]
      d.nodes[0].scale = [2, 1, 1]
    }),
  )
  const normal = base.parts[0].primitives[0].normals,
    rotated = turned.parts[0].primitives[0].normals
  for (let i = 0; i < normal.length; i += 3) {
    assert.ok(Math.abs(rotated[i] - normal[i + 2]) < 1e-6)
    assert.ok(Math.abs(rotated[i + 1] - normal[i + 1]) < 1e-6)
    assert.ok(Math.abs(rotated[i + 2] + normal[i]) < 1e-6)
  }
  const reflected = await importGlb(
    mutate(read(1), (d) => {
      d.nodes[0].scale = [-1, 1, 1]
    }),
  )
  const original = base.parts[0].primitives[0].indices,
    reversed = reflected.parts[0].primitives[0].indices
  for (let i = 0; i < original.length; i += 3)
    assert.deepEqual([...reversed.slice(i, i + 3)], [original[i], original[i + 2], original[i + 1]])
})

test('file-only identity is explicit, byte-bound and cannot inherit an earlier binding', async () => {
  const bytes = mutate(read(1), (d) => {
    for (const n of d.nodes)
      if (n.extras) {
        delete n.extras.formaId
        delete n.extras.formaRole
      }
  })
  await assert.rejects(importGlb(bytes), /missing or duplicate part identity/)
  const a = await importGlb(bytes, { identityMode: 'file-only' })
  const again = await importGlb(bytes, { identityMode: 'file-only' })
  assert.deepEqual(
    a.parts.map((p) => p.key),
    again.parts.map((p) => p.key),
  )
  for (const p of a.parts) {
    assert.equal(p.key, `file:${a.digest}:node:${p.nodeIndex}`)
    assert.equal(p.proxy.role, 'frame')
  }
  const alteredBytes = mutate(bytes, (d) => {
    d.asset.generator = 'different bytes, same parts'
  })
  const changed = await importGlb(alteredBytes, { identityMode: 'file-only' })
  assert.notEqual(a.digest, changed.digest)
  assert.equal(
    a.parts.some((p) => changed.parts.some((q) => p.key === q.key)),
    false,
  )
  const reordered = await importGlb(
    mutate(read(2), (d) => {
      for (const n of d.nodes) if (n.extras) delete n.extras.formaId
    }),
    { identityMode: 'file-only' },
  )
  assert.equal(
    a.parts.some((p) => reordered.parts.some((q) => p.key === q.key)),
    false,
  )
  const authored = await importGlb(read(1)),
    isolated = await importGlb(read(1), { identityMode: 'file-only' })
  assert.equal(
    authored.parts.some((p) => isolated.parts.some((q) => p.key === q.key)),
    false,
  )
  const { AssetSession } = await import('../src/spatial/asset-session')
  const parts = (v: typeof a) => v.parts.map(({ key, proxy }) => ({ key, proxy }))
  const session = new AssetSession(
    {
      version: 1,
      definition: {
        space: 'test',
        room: { w: 4, d: 4, obstacles: [], route: [], clearance: 0 },
        budgetFen: 0,
        uncertainty: 0,
        catalogue: [{ key: 'a', name: 'A', parts: a.parts.map((p) => p.proxy) }],
      },
      changes: [],
    },
    { a: { digest: a.digest, parts: parts(a) } },
  )
  await assert.rejects(
    session.prepare('a', Promise.resolve({ digest: changed.digest, parts: parts(changed) })),
    /不兼容/,
  )
  await assert.rejects(
    importGlb(bytes, { identityMode: 'file-only', identities: { 1: 'x' } }),
    /cannot be combined/,
  )
  await assert.rejects(
    importGlb(
      mutate(bytes, (d) => {
        d.extensionsRequired = ['KHR_draco_mesh_compression']
      }),
      { identityMode: 'file-only' },
    ),
    /unsupported/,
  )
  const mutable = bytes.slice(),
    pending = importGlb(mutable, { identityMode: 'file-only' })
  mutable.fill(0)
  assert.equal((await pending).digest, a.digest)
})

test('speaker drivers have visible positive-Z faces and sloped cone geometry', async () => {
  const asset = await importGlb(read(1))
  for (const key of ['speaker-left', 'speaker-right']) {
    const speaker = asset.parts.find((part) => part.key === key)!
    const front = speaker.primitives.filter((primitive) => {
      let exposed = false
      for (let i = 2; i < primitive.positions.length; i += 3)
        if (primitive.positions[i] > speaker.proxy.z + 0.06 && primitive.normals[i] > 0.2)
          exposed = true
      return exposed
    })
    assert.ok(front.length >= 3, `${key} needs visible forward driver layers`)
    assert.ok(
      front.some((primitive) => {
        for (let i = 2; i < primitive.positions.length; i += 3) {
          const nz = primitive.normals[i]
          if (primitive.positions[i] > speaker.proxy.z + 0.06 && nz > 0.1 && nz < 0.95) return true
        }
        return false
      }),
      `${key} needs a sloped cone instead of only flat discs`,
    )
  }
})
