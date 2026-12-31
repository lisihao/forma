import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { githubStore } from '../src/assets-hub/store'
import { creationPrompt, revisionPrompt, buildStrongTemplate } from '../tools/design/strong-template'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { changedPackage, projection, reviseDesign } from '../src/world-ir/design-change'
import {
  instantiateTemplate,
  templateHash,
  verifyTemplatePackage,
} from '../src/world-ir/design-template'
import { interiorVisit } from '../src/habitat/interior-visit'
const library = githubStore(async (path) =>
  JSON.parse(readFileSync('public' + path, 'utf8')),
).templates!
const published = () => library.search({ source: 'ai_generated' })
const patch = {
  format: 'forma.design-change/1',
  summary: '增加可调尺寸的构件',
  removeSteps: [],
  removeParameters: [],
  removeComponents: [],
  parameters: [
    { key: 'lip', label: '台面', min: 0.08, max: 0.16, initial: 0.1, step: 0.01, unit: 'm' },
  ],
  components: [{ id: 'edge_trim', title: '饰条', parameters: ['lip'] }],
  steps: [
    {
      id: 'detail_trim',
      title: '收边',
      pieces: [{ component: 'edge_trim', size: ['lip', 0.01, 0.01], at: [0, 1, 0], finish: 'oak' }],
    },
  ],
}
const generation = {
  model: 'mock',
  calls: 1,
  elapsedMs: 1,
  vision: false,
  usage: { input: 123, output: 456, cached: 0 },
}
test('catalog carries distinct metered designs with usable components and accessible rooms', async () => {
  const rows = await published()
  assert.ok(rows.length >= 3)
  assert.ok(new Set(rows.map((r) => r.category)).size >= 3)
  let visited = 0
  for (const row of rows) {
    const item = await library.fetch(row)
    assert.equal(item.via, 'store_imported')
    assert.ok(row.generation!.usage.output > 0)
    const { config, geometry } = instantiateTemplate(item.pkg.template)
    assert.ok(geometry.pieces >= 10)
    assert.ok(config.design.parameters.length >= 3)
    if (config.design.enterable) {
      assert.ok(interiorVisit(config))
      visited++
    }
  }
  assert.ok(visited >= 2)
})
test('the Codex route requires an explicit public brief and projects only assembly geometry', async () => {
  const { pkg } = await library.fetch((await published())[0])
  const { config } = instantiateTemplate(pkg.template)
  config.design.parameters[0].label = 'PRIVATE_NOTE'
  config.design.steps[0].title = 'CUSTOMER_NAME'
  const approved = { publicBrief: '加一道护栏', approved: true, provider: 'codex' }
  assert.throws(() => creationPrompt({ ...approved, approved: false }))
  assert.throws(() => creationPrompt({ ...approved, image: 'pixels' }))
  assert.throws(() => creationPrompt({ ...approved, publicBrief: 'password=example' }))
  const clean = projection(config)
  const { prompt } = revisionPrompt({ ...approved, blueprint: clean })
  assert.doesNotMatch(prompt, /PRIVATE_NOTE|CUSTOMER_NAME|本机作者|@1|sourceFile|imageData/)
  assert.throws(() => revisionPrompt({ ...approved, blueprint: config }))
  const { format, title, style, category, tags, slots, assembly } = pkg.template
  const data = { format, title, style, category, tags, slots, assembly }
  const created = await buildStrongTemplate({ data, generation }, 'Tester')
  assert.equal(created.template.source, 'ai_generated')
  assert.deepEqual(created.template.generation, generation)
  await assert.rejects(buildStrongTemplate({ data: { ...data, generation }, generation }, 'Tester'))
})
test('a delta can add and remove independent editable geometry, without clobbering a current edit', async () => {
  const { pkg } = await library.fetch((await published())[0])
  const { config } = instantiateTemplate(pkg.template)
  const p = config.design.parameters[0]
  config.values[p.key] = p.initial === p.min ? p.max : p.min
  const before = structuredClone(config)
  const base = await templateHash(projection(config))
  const out = await changedPackage(config, 'Test', { base, patch, generation })
  assert.deepEqual(config, before)
  const { config: after } = instantiateTemplate((await verifyTemplatePackage(out.pkg)).pkg.template)
  assert.equal(compileAssembly(after).values[p.key], config.values[p.key])
  assert.deepEqual(compileAssembly(after).steps.slice(0, -1), compileAssembly(before).steps)
  assert.equal(after.design.steps.length, before.design.steps.length + 1)
  assert.ok(after.template?.slots.some((s) => s.key === 'lip'))
  assert.deepEqual(
    compileAssembly(assemblySchema.parse({ ...after, values: { lip: 0.14 } })).steps.at(-1)!.pieces[0]
      .size,
    [0.14, 0.01, 0.01],
  )
  const remove = {
    ...patch,
    parameters: [],
    steps: [],
    components: [],
    removeSteps: ['detail_trim'],
    removeComponents: ['edge_trim'],
    removeParameters: ['lip'],
  }
  assert.deepEqual(
    compileAssembly(reviseDesign(after, remove).revised).steps,
    compileAssembly(before).steps,
  )
  assert.throws(() => reviseDesign(after, { ...remove, removeSteps: [] }))
  assert.throws(() => reviseDesign(before, { ...patch, run: 'alert(1)' }))
  assert.throws(() => reviseDesign(before, { ...patch, steps: [...patch.steps, ...patch.steps] }))
  await assert.rejects(changedPackage(after, 'Test', { base, patch, generation }), /改变/)
})

test('recorded CLI edits can be validated offline and applied to exactly their public base', async () => {
  const fixtures = [
    ['cove', 'sunshade'],
    ['radio', 'travel'],
  ]
  for (const [key, file] of fixtures) {
    const source = (await published()).find((t) => t.uri === 'asset://forma/' + key + '@1')!
    const { pkg } = await library.fetch(source)
    const { config } = instantiateTemplate(pkg.template)
    const recorded = JSON.parse(readFileSync('examples/design/changes/' + file + '.json', 'utf8'))
    const result = await changedPackage(config, source.title, recorded)
    const revised = instantiateTemplate(result.pkg.template)
    assert.equal(revised.config.design.steps.length, 11)
    assert.equal(revised.config.design.parameters.length, config.design.parameters.length + 2)
    assert.equal(revised.template.basedOn!.uri, source.uri)
    assert.equal(revised.template.generation!.calls, 1)
    assert.equal(revised.template.source, 'ai_generated')
    if (revised.config.design.enterable) assert.ok(interiorVisit(revised.config))
  }
})
