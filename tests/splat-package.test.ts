import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import test from 'node:test'
import { build } from 'esbuild'
import { embedSplat, openSplat, readSplatFiles, splatAsset } from '../src/habitat/splat-package'
import { inspectSpz } from '../plugins/actor-splat-gnm/protocol'

const resource = '/plugins/actor-splat-gnm/selfcheck.spz'
const raw = readFileSync('public' + resource)
const spz = new File([raw], 'local-test.spz')
const meta = {
  format: 'forma.splat-companion.v1',
  count: 3600,
  bones: [{ name: 'head', pivot: [0, 1.4, 0], weights: [[0, 100, 1]] }],
  attribution: { author: 'S8 </script><script>notCode()</script>', license: 'MITNC-1.0' },
}
const empty = '<script type="application/json" id="forma-splat-companion">null</script>'
test('local rig names accept the convention and named sidecars without accepting other suffixes', async () => {
  for (const name of ['SPLAT-RIG.JSON', 'hero.splat-rig.json', 'Hero.SPLAT-RIG.JSON'])
    assert.deepEqual((await readSplatFiles([spz, new File([JSON.stringify(meta)], name)])).rig, meta)
  await assert.rejects(
    readSplatFiles([spz, new File(['{}'], 'hero.splat-rig.json'), new File(['{}'], 'splat-rig.json')]),
  )
  for (const name of ['.splat-rig.json', 'hero.splat-rig.json.zip', 'hero-rig.json'])
    await assert.rejects(readSplatFiles([spz, new File(['{}'], name)]))
})
test('local SPZ and optional rig round-trip without the file name, credentials, or stale metadata', async () => {
  const { file, rig } = await readSplatFiles([new File([JSON.stringify(meta)], 'splat-rig.json'), spz])
  assert.deepEqual(rig, meta)
  const selected = await splatAsset(file, resource, {
    rig: { ...meta, token: 'never-stored', url: 'private-service' },
  })
  const html = await embedSplat(empty, selected)
  assert.equal(Buffer.byteLength(html) - Buffer.byteLength(empty), selected.sizeDelta)
  assert.doesNotMatch(html, /never-stored|private-service|<script>notCode|local-test\.spz/)
  const restored = await openSplat(html.split('>')[1].split('<')[0], resource)
  assert.deepEqual(restored.splat?.rig, meta)
  assert.equal(await embedSplat(empty, restored), html)
  assert.deepEqual(new Uint8Array(await restored.file.arrayBuffer()), new Uint8Array(raw))
  await assert.rejects(embedSplat('missing-player-slot', selected))
  await assert.rejects(splatAsset(file, resource, { rig: { ...meta, count: 1 } }))
  await assert.rejects(readSplatFiles([spz, spz]))
  await assert.rejects(readSplatFiles([spz, new File(['1'], 'other.json')]))
  await assert.rejects(readSplatFiles([spz, new File(['{'], 'splat-rig.json')]))
  assert.equal((await splatAsset(spz, resource)).splat?.rig, undefined)
})
test('default budget is enforced before decoding even if the file claims a larger limit', async () => {
  const bytes = gunzipSync(raw)
  bytes.writeUInt32LE(250001, 8)
  const oversized = gzipSync(bytes)
  await assert.rejects(inspectSpz(oversized), RangeError)
  await assert.rejects(inspectSpz(oversized, 1000000), /不完整/)
  await assert.rejects(
    openSplat(JSON.stringify({ spz: oversized.toString('base64'), high: true }), resource),
    RangeError,
  )
  assert.equal(await inspectSpz(raw), 3600)
})
test('Spark is a separate dynamic dependency, unreachable from the initial actor graph', async () => {
  const { metafile } = await build({
    entryPoints: ['plugins/actor-splat-gnm/index.ts'],
    outdir: 'check',
    write: false,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    metafile: true,
    target: 'es2022',
  })
  const entries = Object.entries(metafile.outputs)
  const root = entries.find(([, o]) => o.entryPoint?.endsWith('actor-splat-gnm/index.ts'))!
  const spark = entries.find(([, o]) =>
    Object.keys(o.inputs).some((p) => p.endsWith('/spark.module.js')),
  )!
  assert.ok(root && spark)
  const seen = new Set<string>()
  function visit(path: string) {
    if (seen.has(path)) return
    seen.add(path)
    for (const item of metafile.outputs[path].imports)
      if (!item.external && item.kind !== 'dynamic-import') visit(item.path)
  }
  visit(root[0])
  assert.ok(!seen.has(spark[0]))
  for (const path of seen) {
    const inputs = Object.keys(metafile.outputs[path].inputs)
    assert.equal(
      inputs.some((name) => /actor-splat-gnm\/(runtime|protocol)\.ts$/.test(name)),
      false,
    )
  }
  assert.ok(root[1].imports.some((item) => item.kind === 'dynamic-import' && item.path === spark[0]))
})
