import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { prepareCatalogue, catalogueWorld } from '../src/composer/catalogue-world'
import { compileWorld } from '../src/composer/world-plan'
import { readFurniture } from '../src/spatial/furniture-page'
import { StudioSession } from '../src/composer/studio'
import { requiredWorldResources } from '../src/composer/portable'

const raw = readFileSync(new URL('../examples/products.html', import.meta.url), 'utf8')
const products = () => readFurniture(raw, 'https://catalog.example.org/catalog').items
const make = () => {
  const items = products()
  return {
    items,
    selectedIds: items.slice(0, 2).map((i) => i.id),
    widthM: 9,
    depthM: 7,
    budgetYuan: 2000,
    guideName: '林岚',
  }
}

test('public catalogue retains source identity, separates missing information and budget', () => {
  const items = products()
  const saved = structuredClone(items)
  const r = prepareCatalogue(items, 2000)
  assert.deepEqual([r.ready, r.overBudget, r.incomplete], [1, 1, 1])
  assert.deepEqual(
    r.items.map((c) => c.id),
    items.map((c) => c.id),
  )
  assert.equal(r.items[0].priceFen, 129905)
  assert.equal(r.items[0].selectable, true)
  assert.equal(r.items[1].overBudget, true)
  assert.equal(r.items[1].estimatedHeight, true)
  assert.equal(r.items[2].selectable, false)
  assert.match(r.items[2].issues.join(' '), /宽度/)
  assert.match(r.items[2].issues.join(' '), /人民币价格/)
  assert.deepEqual(items, saved)
})

test('same-name products, measurements, characters and business rules share a normal scene', () => {
  const input = make()
  input.items[1].name = input.items[0].name
  const before = structuredClone(input)
  input.selectedIds.reverse()
  const { project, choices, warnings } = catalogueWorld(input)
  assert.equal(project.kind, 'script')
  assert.deepEqual(
    project.script.definition.catalogue.map((c) => c.key),
    input.items.slice(0, 2).map((c) => c.id),
  )
  assert.notEqual(
    project.script.definition.catalogue[0].key,
    project.script.definition.catalogue[1].key,
  )
  for (const [i, item] of project.script.definition.catalogue.entries()) {
    assert.deepEqual(item.appearance, {
      shape: 'exhibit',
      activeField: 'chosen',
      activeColor: 0x187749,
    })
    assert.ok(item.parts.some((p) => p.role === 'seat'))
    assert.ok(item.parts.some((p) => p.role === 'back'))
    assert.ok(
      Math.abs(Math.max(...item.parts.map((p) => p.x + p.w / 2)) - input.items[i].width! / 2) < 0.1,
    )
    assert.equal(item.priceFen, choices[i].priceFen)
  }
  assert.match(warnings.join(' '), /估计/)
  assert.match(warnings.join(' '), /缺少高度/)
  assert.match(warnings.join(' '), /超预算/)
  const app = new StudioSession(project)
  assert.equal(app.current.characters.length, 1)
  assert.equal(app.current.characters[0].name, '林岚')
  assert.equal(app.current.view().clear, true)
  assert.ok(!requiredWorldResources(app.save()).includes('/objects/forma-sofa-pbr.glb'))
  app.apply({ op: 'basket', id: 'i1', include: true })
  assert.equal(app.current.reading, 1299.05)
  const saved = app.save()
  assert.throws(() => app.apply({ op: 'basket', id: 'i2', include: true }), /预算/)
  assert.deepEqual(app.save(), saved)
  assert.ok(app.undo())
  assert.equal(app.current.state.basket.length, 0)
  assert.ok(app.redo())
  const reopened = StudioSession.reopen(JSON.parse(JSON.stringify(app.save())))
  assert.deepEqual(reopened.current.state, app.current.state)
  assert.deepEqual(reopened.current.definition.catalogue, app.current.definition.catalogue)
  assert.deepEqual(input.items, before.items)
})

test('generated upholstered cushions can be detached and undone in the same workspace', () => {
  const { project } = catalogueWorld(make())
  const app = new StudioSession(project)
  const model = app.current.definition.catalogue[0].model!
  const index = model.pieces.findIndex((p) => p.role === 'seat')
  assert.ok(index >= 0)
  app.apply({ op: 'drop', id: 'i1', index, x: 3, z: 5, yaw: 0, flat: 'auto', host: null })
  assert.equal(app.current.state.layout.parts.length, 1)
  assert.equal(app.current.state.layout.parts[0].id, 'i1')
  assert.ok(app.undo())
  assert.equal(app.current.state.layout.parts.length, 0)
  assert.ok(app.redo())
  assert.equal(app.current.state.layout.parts.length, 1)
})

test('source validation and selection fail closed without changing input', () => {
  const input = make()
  const saved = structuredClone(input)
  for (const mutate of [
    (x: any) => x.selectedIds.push(x.selectedIds[0]),
    (x: any) => (x.selectedIds = ['not-in-list']),
    (x: any) => (x.selectedIds = [x.items[2].id]),
    (x: any) => (x.budgetYuan = 1.001),
    (x: any) => (x.widthM = 1),
    (x: any) => (x.items[1].id = x.items[0].id),
    (x: any) => (x.items[0].href = 'https://127.0.0.1/private'),
    (x: any) => (x.items[0].width = Infinity),
    (x: any) => (x.items[0].unknown = 1),
  ]) {
    const x = structuredClone(saved)
    mutate(x)
    assert.throws(() => catalogueWorld(x))
  }
  assert.deepEqual(input, saved)
})

test('measured merchandise without a trusted CNY price is viewable but cannot enter the basket', () => {
  const input = make()
  input.items[0].currency = 'USD'
  const index = prepareCatalogue(input.items, input.budgetYuan)
  assert.equal(index.items[0].selectable, true)
  assert.equal(index.items[0].priceFen, undefined)
  assert.match(index.items[0].issues.join(' '), /不能加入购物篮/)
  assert.deepEqual([index.ready, index.overBudget, index.incomplete], [0, 1, 2])
  const { project, warnings } = catalogueWorld(input)
  assert.equal(project.kind, 'script')
  assert.equal(project.script.definition.catalogue[0].priceFen, undefined)
  assert.match(warnings.join(' '), /缺少价格/)
  const app = new StudioSession(project)
  assert.throws(() => app.apply({ op: 'basket', id: 'i1', include: true }), /价格|计价|标价/)
  assert.equal(app.current.state.basket.length, 0)
})

test('explicit geometry does not alter pre-existing textured GLB defaults', () => {
  const world = {
    kind: 'world',
    title: 'asset',
    widthM: 6,
    depthM: 5,
    budgetYuan: 0,
    policy: 'none',
    click: 'none',
    intervalSec: 0,
    guideName: '',
    guideRole: '',
    items: [{ name: 'sofa', asset: 'sofa', priceYuan: 0, zone: 'auto' }],
  }
  const previous = compileWorld(world)
  const parts = previous.script.definition.catalogue[0].parts
  const same = compileWorld(world, { entries: [{ parts }] })
  assert.equal(same.script.definition.catalogue[0].appearance?.assetUrl, '/objects/forma-sofa-pbr.glb')
  const geometry = compileWorld(world, { entries: [{ parts, display: 'geometry' }] })
  assert.equal(geometry.script.definition.catalogue[0].appearance?.shape, 'exhibit')
  assert.equal(geometry.script.definition.catalogue[0].appearance?.assetUrl, undefined)
})

test('a second retailer with identical names preserves identity and reacts to an obstructed passage', () => {
  const source = `<script type="application/ld+json">{
    "@context":"https://schema.org","@type":"ItemList","itemListElement":[
      {"@type":"Product","name":"Studio couch","sku":"alpha","url":"https://another.example.net/catalog/alpha",
       "offers":{"@type":"Offer","price":"19999.99","priceCurrency":"CNY"},
       "width":{"value":160,"unitCode":"CMT"},"depth":{"value":80,"unitCode":"CMT"},"height":{"value":76,"unitCode":"CMT"}},
      {"@type":"Product","name":"Studio couch","sku":"beta","url":"https://another.example.net/catalog/beta",
       "offers":{"@type":"Offer","price":"20000.01","priceCurrency":"CNY"},
       "width":{"value":180,"unitCode":"CMT"},"depth":{"value":85,"unitCode":"CMT"},"height":{"value":82,"unitCode":"CMT"}}]}
  </script>`
  const items = readFurniture(source, 'https://another.example.net/catalog').items
  const result = prepareCatalogue(items, 20000)
  assert.deepEqual(
    result.items.map((c) => [c.selectable, c.overBudget, c.priceFen]),
    [
      [true, false, 1999999],
      [true, true, 2000001],
    ],
  )
  const { project } = catalogueWorld({
    items,
    selectedIds: items.map((item) => item.id),
    widthM: 9,
    depthM: 7,
    budgetYuan: 20000,
    guideName: '小陈',
  })
  const app = new StudioSession(project)
  assert.equal(app.current.view().clear, true)
  assert.match(app.current.characters[0].currentLine, /通道通畅/)
  app.apply({ op: 'move', id: 'i1', pose: { x: 8.1, z: 3.5, yaw: 0 } })
  assert.equal(app.current.view().clear, false)
  assert.match(app.current.characters[0].currentLine, /挡住/)
  app.apply({ op: 'action', name: 'clearAisle' })
  assert.equal(app.current.view().clear, true)
  assert.ok(app.undo())
  assert.equal(app.current.view().clear, false)
  assert.ok(app.redo())
  assert.equal(app.current.view().clear, true)
  assert.notEqual(app.current.definition.catalogue[0].key, app.current.definition.catalogue[1].key)
})
