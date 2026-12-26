/** Regenerate only on an authoring machine. Build and CI read checked-in data. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tsImport } from 'tsx/esm/api'
import { forgeSculta } from './sculta-forge.mjs'

const { importGlb } = await tsImport('../src/spatial/glb.ts', import.meta.url)
const output = new URL('../public/plugins/forge-sculta/', import.meta.url)
const sha = (data) => createHash('sha256').update(data).digest('hex')
// GLB exporters split vertices at hard normals. Weld by exact XYZ within a
// named solid, then require one use in each direction for every undirected edge.
// This independently checks the shipped triangles even without the native CLI.
function checkEdges(part) {
  const pairs = new Map()
  for (const { positions, indices } of part.primitives) {
    const key = (i) => positions.subarray(i * 3, i * 3 + 3).join(',')
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = key(indices[i + j])
        const b = key(indices[i + ((j + 1) % 3)])
        assert.notEqual(a, b, part.name + ' has a collapsed edge')
        const edge = a < b ? a + '/' + b : b + '/' + a
        const uses = pairs.get(edge) ?? [0, 0]
        uses[a < b ? 0 : 1]++
        pairs.set(edge, uses)
      }
    }
  }
  for (const [a, b] of pairs.values())
    assert.ok(a === 1 && b === 1, part.name + ' has an unpaired or non-manifold edge')
  return pairs.size
}
const write = process.argv[2] === '--write'
if (!write && process.argv[2] !== '--check')
  throw Error('Use --write to forge, --check to audit the saved files.')
if (write) await mkdir(output, { recursive: true })
for (const key of ['espresso-pot', 'mini-pavilion']) {
  const source = await readFile(
    new URL('../examples/sculta/' + key + '.sculta', import.meta.url),
    'utf8',
  )
  const path = (suffix) => new URL(key + suffix, output)
  if (write) {
    const { glb, quad, lint, ...observation } = await forgeSculta(source)
    const mesh = Buffer.from(glb, 'base64')
    const png = Buffer.from(quad, 'base64')
    const evidence = {
      format: 1,
      ...observation,
      compileMs: +observation.compileMs.toFixed(3),
      source,
      lint: {
        clean: lint.clean,
        boolean_approximate: lint.boolean_approximate,
        contacts: lint.contacts.length,
        findings: lint.findings.length,
        warnings: lint.warnings.length,
      },
      sha256: { source: sha(source), glb: sha(mesh), quad: sha(png) },
    }
    await verify(evidence, mesh, png)
    await writeFile(path('.glb'), mesh)
    await writeFile(path('.quad.png'), png)
    await writeFile(path('.json'), JSON.stringify(evidence, null, 2) + '\n')
  }
  const record = JSON.parse(await readFile(path('.json'), 'utf8'))
  const mesh = await readFile(path('.glb')),
    png = await readFile(path('.quad.png'))
  const edges = await verify(record, mesh, png)
  console.log(
    key,
    record.parts.length + ' water-tight parts,',
    record.triangles + ' triangles,',
    edges + ' paired edges,',
    mesh.length + ' B GLB,',
    png.length + ' B PNG,',
    record.compileMs + ' ms strict export',
  )
  async function verify(e, bytes, image) {
    assert.equal(e.format, 1)
    assert.equal(e.version, '0.5.1')
    assert.equal(e.source, source)
    assert.deepEqual(e.sha256, { source: sha(source), glb: sha(bytes), quad: sha(image) })
    assert.ok(e.watertight && e.lint.clean && e.lint.boolean_approximate === false)
    assert.equal(e.lint.findings, 0)
    assert.equal(e.lint.warnings, 0)
    assert.ok(e.compileMs > 0)
    assert.ok(image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    assert.equal(image.readUInt32BE(16), 896)
    assert.equal(image.readUInt32BE(20), 896)
    const model = await importGlb(bytes, { identityMode: 'file-only' })
    assert.equal(model.source.generator, 'sculta-core 0.5.1')
    assert.ok(model.parts.length > 1)
    assert.deepEqual(model.parts.map((p) => p.name).sort(), [...e.parts].sort())
    assert.equal(
      model.parts.flatMap((p) => p.primitives).reduce((n, p) => n + p.indices.length / 3, 0),
      e.triangles,
    )
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    assert.equal(doc.asset.extras.sculta_unit, e.unit)
    assert.ok(
      doc.nodes
        .filter((n) => n.mesh !== undefined)
        .every((n) => n.extras.sculta.watertight && !n.extras.sculta.non_manifold_edges),
    )
    return model.parts.reduce((sum, part) => sum + checkEdges(part), 0)
  }
}
