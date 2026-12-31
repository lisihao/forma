import { test } from 'node:test'
import assert from 'node:assert/strict'
import sample from '../examples/habitat/seaside-residence.world.json'
import speaker from '../examples/habitat/seaside-speaker.world.json'
import personal from '../examples/habitat/personal-study.json'
import '../src/plugins/catalog'
import { compileWidgetWorld, parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import {
  habitatResourcePaths,
  readWorldResource,
  scopedHabitatResources,
} from '../src/composer/world-resources'
import {
  estimateScopedHabitatBytes,
  packageHabitat,
  requiredHabitatResources,
} from '../src/composer/portable'

const all = habitatResourcePaths(undefined, 'anime-code')
const resourceSize = Object.fromEntries(all.map((path) => [path, 4]))
const index = Buffer.from(JSON.stringify(resourceSize)).toString('base64')
const template =
  '<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1">' +
  '<meta name="forma-resource-scope" content="1"><meta name="forma-resource-sizes" content="' +
  index +
  '">' +
  '<meta name="forma-resource-bytes" content="9999"></head>' +
  '<script type="application/json" id="portable">null</script>' +
  '<script type="application/json" id="forma-world-resources">null</script>'
const resources = Object.fromEntries(all.map((path) => [path, new Uint8Array([1, 2, 3])]))
const extract = (html: string) =>
  JSON.parse(html.match(/id="forma-world-resources">([^<]*)<\/script>/)![1]) as Record<string, string>

test('declared coastal world retains its room, actor, fallbacks and materials without other rooms', async () => {
  const { spec } = await assembleAssets(parseWorldIR(sample))
  const { session, skin } = openHabitat(spec)
  const snapshot = saveHabitat(session, skin)
  const required = requiredHabitatResources(snapshot, template)
  for (const path of [
    '/habitat/walnut.webp',
    '/habitat/oak.webp',
    '/plugins/material-matsynth/matsynth.wasm',
    '/plugins/actor-anime-code/pilot.glb',
    '/plugins/actor-anime-code/pistol.glb',
    '/plugins/actor-anime-code/coat.webp',
    '/plugins/actor-anime-code/legs.png',
    '/plugins/actor-turntable/companion.json',
  ])
    assert.ok(required.includes(path), path)
  for (const path of [
    '/habitat/lin.fgp',
    '/habitat/lin.webp',
    '/habitat/jiangnan-study.ktx2',
    '/habitat/modern-studio.ktx2',
    '/plugins/actor-vrm/atelier.vrm',
  ])
    assert.ok(!required.includes(path), path)
  const html = packageHabitat(snapshot, template, resources)
  assert.equal(estimateScopedHabitatBytes(template, snapshot), Buffer.byteLength(html))
  assert.deepEqual(Object.keys(extract(html)), required)
  assert.throws(() => packageHabitat(snapshot, template, {}), /离线应用缺少资源/)
  const recipient = html
    .replace(/(id="portable">)[^<]*/, '$1null')
    .replace(/(id="forma-world-resources">)[^<]*/, '$1null')
  const second = packageHabitat(snapshot, recipient, resources)
  assert.equal(estimateScopedHabitatBytes(recipient, snapshot), Buffer.byteLength(second))
  assert.deepEqual(Object.keys(extract(second)), required)
})

test('legacy and selected indoor actors retain their declared resources', () => {
  const { session, skin } = openHabitat(personal)
  const snapshot = saveHabitat(session, skin)
  const required = requiredHabitatResources(snapshot, template)
  for (const path of [
    '/habitat/lin.fgp',
    '/habitat/lin.webp',
    '/habitat/wardrobe.webp',
    '/habitat/jiangnan-study.ktx2',
    '/habitat/modern-studio.ktx2',
  ])
    assert.ok(required.includes(path), path)
  assert.ok(!required.includes('/plugins/actor-anime-code/pilot.glb'))
  const html = packageHabitat(snapshot, template, resources)
  assert.equal(estimateScopedHabitatBytes(template, snapshot), Buffer.byteLength(html))
  const old = template.replace('<meta name="forma-resource-scope" content="1">', '')
  assert.equal(estimateScopedHabitatBytes(old, snapshot), undefined)
  assert.deepEqual(requiredHabitatResources(snapshot, old), habitatResourcePaths())
})

test('declared actor fallback graph is finite and preserves the exact selected dependency list', () => {
  const paths = scopedHabitatResources({
    skin: 'coastal-valley',
    actor: 'anime-code',
    widgets: ['assembly'],
  })
  assert.equal(new Set(paths).size, paths.length)
  assert.ok(paths.includes('/plugins/actor-turntable/companion.json'))
  assert.ok(!paths.includes('/plugins/actor-vrm/atelier.vrm'))
  assert.equal(typeof readWorldResource, 'function')
})

test('custom local VRM estimate includes the replacement and its separately recoverable stock', async () => {
  const { vrmExportSizes, withStockVrm } = await import('../src/habitat/portable-vrm')
  const actor = 'vrm'
  const input = { ...personal, character: { ...personal.character, actor } }
  const { session, skin } = openHabitat(input)
  const snapshot = saveHabitat(session, skin)
  const key = '/plugins/actor-vrm/atelier.vrm'
  const stock = new Uint8Array([1, 2, 3])
  const replacement = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
  const size = vrmExportSizes(template, stock, replacement)
  const player = withStockVrm(template, stock)
  const result = packageHabitat(snapshot, player, { ...resources, [key]: replacement })
  assert.equal(
    estimateScopedHabitatBytes(template, snapshot, { path: key, ...size }),
    Buffer.byteLength(result),
  )
  assert.equal(
    Buffer.from(extract(result)[key], 'base64').toString('hex'),
    Buffer.from(replacement).toString('hex'),
  )
})

test('selected Sculta widget retains verified geometry and material service on export', () => {
  const input = {
    ...structuredClone(personal),
    meta: { ...personal.meta, skin: 'coastal-valley' },
    character: { ...personal.character, actor: 'anime-code' },
    widgets: [{ id: 'pot', type: 'forge', config: { design: 'espresso-pot' } }],
  }
  const { session, skin } = openHabitat(input)
  const snapshot = saveHabitat(session, skin)
  const paths = requiredHabitatResources(snapshot, template)
  for (const path of [
    '/plugins/forge-sculta/espresso-pot.glb',
    '/plugins/forge-sculta/espresso-pot.json',
    '/plugins/forge-sculta/espresso-pot.quad.png',
    '/plugins/material-matsynth/matsynth.wasm',
    '/plugins/material-matsynth/source.zip',
  ])
    assert.ok(paths.includes(path), path)
  const exported = packageHabitat(snapshot, template, resources)
  assert.equal(estimateScopedHabitatBytes(template, snapshot), Buffer.byteLength(exported))
})

test('a room declaring no baked lightmap does not carry a decoder or unused lightmaps', () => {
  const paths = scopedHabitatResources({ skin: 'night-atelier', actor: 'anime-code', widgets: [] })
  assert.ok(paths.includes('/habitat/art.webp'))
  assert.ok(!paths.includes('/habitat/basis.wasm.gzip'))
  assert.ok(!paths.some((path) => path.endsWith('.ktx2')))
})

test('baked rooms keep their Basis decoder and paired lightmaps, including a forged widget', () => {
  for (const skin of ['jiangnan-study', 'modern-studio']) {
    const paths = scopedHabitatResources({ skin, actor: 'anime-code', widgets: ['forge'] })
    assert.equal(paths.filter((p) => p === '/habitat/basis.wasm.gzip').length, 1)
    for (const lightmap of ['jiangnan-study', 'modern-studio'])
      assert.ok(paths.includes('/habitat/' + lightmap + '.ktx2'))
  }
})

test('an explicitly selected splat player includes the switchable actor in its resource closure', async () => {
  const { habitatPlayerPaths } = await import('../src/composer/portable')
  const selection = { skin: 'night-atelier', widgets: [] }
  const optional = '/plugins/actor-splat-gnm/selfcheck.spz'
  const standard = '<meta name="forma-resource-scope" content="1">'
  const splat = standard + '<script type="application/json" id="forma-splat-companion">null</script>'
  assert.ok(!habitatPlayerPaths(standard, 'lin', selection).includes(optional))
  assert.ok(habitatPlayerPaths(splat, 'lin', selection).includes(optional))
})

test('direct widget-only startup agrees with the full World IR compiler', async () => {
  for (const raw of [sample, speaker]) {
    const ir = parseWorldIR(raw)
    const before = structuredClone(ir)
    assert.deepEqual(compileWidgetWorld(ir), (await assembleAssets(ir)).spec)
    assert.deepEqual(ir, before)
  }
})
