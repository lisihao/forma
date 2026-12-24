import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { importGlb } from '../src/spatial/glb'
import { openScript } from '../src/spatial/script'
import { movable } from '../src/spatial/layout'
import lamp from '../examples/optics/lamp.json'

const bytes = () => new Uint8Array(readFileSync('public/objects/forma-studio-lamp.glb'))
const hash = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex')

test('studio lamp round-trips as a portable static asset with a separate diffuser', async () => {
  const asset = await importGlb(bytes())
  for (const part of asset.parts)
    for (const primitive of part.primitives) {
      const channels = primitive.material!.baseColorFactor
      assert.deepEqual(channels, channels.map(Math.fround))
    }
  assert.deepEqual(
    asset.parts.map((p) => p.key),
    ['housing', 'diffuser', 'stand', 'tripod'],
  )
  assert.deepEqual(
    asset.parts.map((p) => p.proxy),
    lamp.parts,
  )
  assert.equal(lamp.light.part, 1)
  assert.equal(asset.parts[lamp.light.part].key, 'diffuser')
  assert.equal(asset.diagnostics.length, 0)
  assert.deepEqual(
    asset.source.translation.map((n) => (Math.abs(n) < 1e-8 ? 0 : n)),
    [0, 0, 0],
  )
  const { min, max } = asset.source.bounds
  assert.ok(Math.abs(min[1]) < 1e-6, 'foot should touch ground')
  assert.ok(max[0] - min[0] < 0.88 && max[2] - min[2] < 0.88)
  assert.ok(max[1] > 1.5 && max[1] < 1.78)
  assert.ok(Math.abs(max[0] + min[0]) < 1e-6 && Math.abs(max[2] + min[2]) < 1e-6)
  const face = asset.parts[1].proxy
  assert.ok(face.w > 0.4 && face.w < 0.45)
  assert.ok(lamp.light.y > 1.35 && lamp.light.y < 1.45)
  assert.ok(lamp.light.z > face.z)
  assert.ok(asset.parts.every((p) => !movable({ role: p.proxy.role } as Parameters<typeof movable>[0])))
  assert.ok(
    asset.parts.every((p) =>
      p.primitives.every(
        (prim) =>
          prim.material &&
          prim.indices.length > 0 &&
          prim.positions.every(Number.isFinite) &&
          prim.normals.every(Number.isFinite),
      ),
    ),
  )
  assert.ok(asset.parts[0].primitives.some((p) => p.material!.metallicFactor > 0.4))
  assert.equal(asset.parts[1].primitives.length, 1)
  assert.equal(asset.parts[1].primitives[0].material!.metallicFactor, 0)
  const scene = {
    version: 1 as const,
    definition: {
      space: 'Lighting demo',
      room: { w: 5, d: 5, route: [], obstacles: [], clearance: 0 },
      budgetFen: 0,
      uncertainty: 0,
      catalogue: [{ key: 'studio-lamp', name: 'Studio lamp', parts: lamp.parts }],
    },
    changes: [{ op: 'add' as const, key: 'studio-lamp', pose: { x: 2.5, z: 2.5, yaw: 0 } }],
  }
  const space = openScript(scene)
  assert.equal(space.state.layout.objects.length, 1)
  assert.equal(space.definition.catalogue[0].model?.pieces.length, 4)
  const roundTrip = openScript(JSON.parse(JSON.stringify(scene)))
  assert.deepEqual(roundTrip.save(), space.save())
})

test('generator reproduces both the asset and declarations without overwriting existing files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-lamp-'))
  const glb = join(dir, 'out.glb'),
    declaration = join(dir, 'out.json')
  const args = [
    '--import',
    'tsx',
    'tools/make-studio-lamp.mjs',
    '--output',
    glb,
    '--declaration',
    declaration,
  ]
  try {
    execFileSync(process.execPath, args, { stdio: 'pipe' })
    assert.equal(hash(readFileSync(glb)), hash(bytes()))
    assert.deepEqual(JSON.parse(readFileSync(declaration, 'utf8')), lamp)
    assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }))
    assert.equal(hash(readFileSync(glb)), hash(bytes()))
    assert.deepEqual(JSON.parse(readFileSync(declaration, 'utf8')), lamp)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
