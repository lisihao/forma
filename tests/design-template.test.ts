import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import sample from '../examples/habitat/seaside-speaker.world.json'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { habitatProject, readHabitat } from '../src/composer/habitat'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { assetIdentity } from '../src/assets-hub/uri'
import { githubStore, localStore, httpStore } from '../src/assets-hub/store'
import { describeTemplate, templateStore } from '../src/assets-hub/template-store'
import {
  instantiateTemplate,
  packTemplate,
  verifyTemplatePackage,
  templateHash,
} from '../src/world-ir/design-template'
import { originalPackage, authorVariation } from '../src/world-ir/template-author'
import { facadeTemplate } from '../src/world-ir/design-inference'
import { placeTemplate, revisePlacement } from '../src/world-ir/template-placement'
import { parseWorldIR } from '../src/world-ir/ir'
import { compactAssemblyConfigs, restoreAssemblyConfigs } from '../src/composer/assembly-archive'
import { assembleAssets } from '../src/world-ir/compiler'

const residence = () =>
  facadeTemplate({
    description: '测试立面',
    roof: 'hip',
    storeys: 2,
    windows: 8,
    doors: 2,
    widthRatio: 2,
    wallColour: 'white',
    roofTone: 'red',
    wallMaterial: 'plaster',
    terrace: 'present',
    porch: 'present',
    uncertainty: '背面未知',
  })
const publicLibrary = githubStore(async (path) =>
  JSON.parse(readFileSync('public' + path, 'utf8')),
).templates!
function memory() {
  const db = new Map<string, string>()
  const storage: Storage = {
    key: (i) => [...db.keys()][i] ?? null,
    get length() {
      return db.size
    },
    getItem: (k) => db.get(k) ?? null,
    setItem: (k, v) => db.set(k, v),
    clear: () => db.clear(),
    removeItem: (k) => db.delete(k),
  }
  return { db, local: localStore(() => storage).templates! }
}
test('a built-in declaration accepts only its declared observations and authors override estimates', () => {
  const t = residence()
  t.slots.push({
    key: 'access',
    kind: 'choice',
    parameter: 'door_angle',
    choices: [
      { label: 'open', value: 90 },
      { label: 'shut', value: 0 },
    ],
  })
  const { config } = instantiateTemplate(t, {
    observations: { width: 10, access: 'shut' },
    values: { width: 13 },
  })
  assert.equal(config.values.width, 13)
  assert.equal(config.values.door_angle, 0)
  assert.ok(compileAssembly(config).steps.some((s) => s.pieces.some((p) => p.ridge)))
  assert.equal(config.template?.source, 'builtin_rule')
  const invalid: Record<string, number | string>[] = [
    { access: 1 },
    { width: 1000 },
    { typo: 1 },
    { access: 'other' },
  ]
  for (const observations of invalid) assert.throws(() => instantiateTemplate(t, { observations }))
  assert.throws(() => instantiateTemplate({ ...t, slots: [...t.slots, t.slots[0]] }), /重复/)
  assert.throws(
    () =>
      instantiateTemplate({ ...t, slots: [{ key: 'missing', kind: 'number', parameter: 'extra' }] }),
    /未知/,
  )
  assert.throws(() => assetIdentity('asset://shop/../../file@1'))
})

test('non-data, JS, malformed geometry, forged credit, silent parameters and substituted metadata are rejected', async () => {
  const [listing] = await publicLibrary.search({
    q: '音箱',
    category: '音响',
    style: '胡桃木',
    source: 'author_supplied',
  })
  const { pkg } = await publicLibrary.fetch(listing)
  const t = pkg.template
  assert.equal((await publicLibrary.search({ q: '音箱', style: '其他' })).length, 0)
  assert.ok(
    !(await publicLibrary.search({ source: 'ai_generated' })).some((e) => e.uri === listing.uri),
  )
  assert.throws(() => instantiateTemplate({ ...t, format: 'forma.design-template/2' }))
  assert.throws(() => instantiateTemplate({ ...t, source: 'ai_generated' }))
  assert.throws(() => instantiateTemplate({ ...t, activate: 'return 1' }))
  let read = 0
  const attack = Object.defineProperty({ ...t }, 'title', {
    enumerable: true,
    get() {
      read++
      return 'not data'
    },
  })
  assert.throws(() => instantiateTemplate(attack))
  assert.equal(read, 0)
  for (const value of [
    'window.open(1)',
    'width;throw 1',
    'constructor',
    'unknown_field',
    -1,
    0,
    '1/0',
  ]) {
    const bad = structuredClone(t)
    bad.assembly.design.steps[0].pieces[0].size[0] = value
    await assert.rejects(verifyTemplatePackage({ template: bad, sha256: await templateHash(bad) }))
  }
  const stale = structuredClone(t)
  stale.assembly.design.parameters.push({
    key: 'phantom',
    label: '不存在的参数',
    initial: 1,
    min: 1,
    max: 2,
    step: 1,
    unit: 'm',
  })
  await assert.rejects(packTemplate(stale), /没有可用的几何变化/)
  const large = structuredClone(t)
  large.assembly.design.steps[0].pieces[0].repeat = 1600
  await assert.rejects(packTemplate(large), /重复|构件/)
  await assert.rejects(
    verifyTemplatePackage({ ...pkg, template: { ...t, attribution: 'someone else' } }),
    /完整性/,
  )
  const swapped = await packTemplate({ ...t, uri: 'asset://other/moved@2' })
  await assert.rejects(
    templateStore(
      async () => [listing],
      async () => swapped,
    ).fetch(listing),
    /目录/,
  )
})

test('preview and edit use the live world and stay self-contained after uninstall, save and reshare', async () => {
  const { local } = memory()
  const pkg = await packTemplate(residence())
  const installed = { pkg, via: 'builtin_rule' as const }
  await local.register!(installed)
  const { spec, ir } = await assembleAssets(parseWorldIR(sample))
  const { session, skin } = openHabitat(spec)
  const id = spec.widgets![0].id
  const before = JSON.stringify(session.current.project)
  const original = await placeTemplate(ir, spec, id, await local.fetch(describeTemplate(pkg)))
  assert.equal(original.ir.objects[0].id, id)
  assert.deepEqual(original.ir.world, ir.world)
  const approval = session.preview(session.begin(), habitatProject(original.spec))
  assert.equal(JSON.stringify(session.current.project), before)
  assert.throws(() => revisePlacement(original, id, { width: -1 }))
  assert.equal(session.approval, approval)
  const revised = revisePlacement(original, id, { width: 14 })
  const final = session.amend(approval, habitatProject(revised.spec))
  session.adopt(final)
  local.remove!(describeTemplate(pkg))
  assert.deepEqual(await local.search({}), [])
  const config = () => assemblySchema.parse(readHabitat(session.current).spec.widgets![0].config)
  assert.equal(config().values.width, 14)
  assert.notDeepEqual(revised.geometry.bounds, original.geometry.bounds)
  session.undo()
  assert.equal(JSON.stringify(session.current.project), before)
  session.redo()
  const reopened = openHabitat(
    JSON.parse(JSON.stringify(saveHabitat(session, skin, { worldIR: revised.ir }))),
  )
  const captured = assemblySchema.parse(readHabitat(reopened.session.current).spec.widgets![0].config)
  assert.equal(captured.values.width, 14)
  assert.equal((await originalPackage(captured))!.sha256, pkg.sha256)
  const fork = await packTemplate(
    authorVariation(captured, {
      title: '新住宅',
      attribution: '作者甲',
      category: '建筑',
      style: '明亮',
      license: '内部试用',
      tags: ['大窗'],
    }),
  )
  assert.equal(fork.template.assembly.design.parameters.find((p) => p.key === 'width')?.initial, 14)
  assert.equal(fork.template.basedOn?.uri, pkg.template.uri)
  assert.notEqual(fork.template.uri, pkg.template.uri)
})

test('cache pins an immutable version and checks cancellation before writing', async () => {
  const { local, db } = memory()
  const [descriptor] = await publicLibrary.search({})
  const item = await publicLibrary.fetch(descriptor)
  const job = new AbortController()
  const pending = local.register!(item, job.signal)
  job.abort()
  await assert.rejects(pending)
  assert.equal(db.size, 0)
  await local.register!(item)
  await local.register!(item)
  assert.equal(db.size, 1)
  const conflict = await packTemplate({ ...item.pkg.template, title: 'same ID, other bytes' })
  await assert.rejects(local.register!({ ...item, pkg: conflict }), /版本/)
  assert.equal((await local.fetch(descriptor)).via, 'store_imported')
  const fetch = local.fetch(descriptor)
  local.remove!(descriptor)
  await assert.rejects(fetch)
  assert.equal(db.size, 0)
})

test('explicit loopback template store receives filters only and cannot substitute a package', async () => {
  const entry = (await publicLibrary.search({}))[0]
  const { pkg } = await publicLibrary.fetch(entry)
  const routes: URL[] = []
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://127.0.0.1')
    routes.push(u)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify(u.pathname.endsWith('/search') ? [entry] : { ...pkg, sha256: '0'.repeat(64) }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const a = server.address()
    assert.ok(a && typeof a !== 'string')
    assert.throws(() => httpStore('community', 'Test', 'http://not-a-store.invalid'))
    assert.throws(() => httpStore('community', 'Test', 'https://person:password@example.invalid'))
    const market = httpStore('community', 'Test', 'http://127.0.0.1:' + a.port + '/shop').templates!
    const withPrivateField = { q: '音箱', other: 'not public' }
    await assert.rejects(market.search(withPrivateField))
    assert.equal(routes.length, 0)
    const [selected] = await market.search({ q: '音箱', source: 'author_supplied', style: '胡桃木' })
    assert.equal(selected.uri, entry.uri)
    assert.equal(routes[0].pathname, '/shop/templates/search')
    assert.equal(routes[0].searchParams.get('style'), '胡桃木')
    await assert.rejects(market.fetch(selected), /完整性/)
    assert.equal(routes[1].searchParams.get('uri'), entry.uri)
  } finally {
    server.close()
  }
})

test('new players deduplicate only exact same-instance blueprints, with no hidden store dependency', async () => {
  const { spec, ir } = await assembleAssets(parseWorldIR(sample))
  const { session, skin } = openHabitat(spec)
  const pkg = await packTemplate(residence())
  const id = spec.widgets![0].id
  const placed = await placeTemplate(ir, spec, id, { pkg, via: 'file_imported' })
  session.adopt(session.preview(session.begin(), habitatProject(placed.spec)))
  const archive = saveHabitat(session, skin, { worldIR: placed.ir })
  const copy = structuredClone(archive)
  compactAssemblyConfigs(copy.app, copy.worldIR)
  assert.ok(JSON.stringify(copy).length + 10000 < JSON.stringify(archive).length)
  assert.deepEqual(copy.worldIR, archive.worldIR)
  assert.deepEqual(openHabitat(copy).session.current.project, session.current.project)
  assert.throws(() => restoreAssemblyConfigs(copy.app, { objects: [] }), /离线装配引用/)
  assert.throws(
    () => restoreAssemblyConfigs(copy.app, { objects: [...placed.ir.objects, ...placed.ir.objects] }),
    /离线装配引用/,
  )
  restoreAssemblyConfigs(copy.app, copy.worldIR)
  assert.deepEqual(copy, archive)
  compactAssemblyConfigs(copy.app, ir)
  assert.deepEqual(copy, archive)
})
