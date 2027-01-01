import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { appearanceSchema, readAesthetic, readLook, writeLook } from '../src/composer/appearance'
import { aestheticPatch, aestheticSpec, applyPatch, bind, bound, verdict } from '../src/aesthetic/core'
import {
  finishPlan,
  finishSpec,
  finishValues,
  gnrBinding,
  hoseMenu,
  lipMenu,
  resolveFinish,
} from '../plugins/actor-gnm-real/finish'
import { exposeFinishes, recipePlugin, activeRecipes } from '../plugins/actor-gnm-real/recipes'
import { enumFields } from '../src/plugins/ai-manifest'
import { PluginRuntime, plugins } from '../src/plugins/catalog'
import recipes from '../tools/aesthetic/installed'

test('versioned schemas, strict extension binding, atomic edits and stale guards', async () => {
  const base = finishSpec()
  const before = JSON.stringify(base)
  assert.equal(
    (z.toJSONSchema(aestheticSpec, { io: 'input' }).properties as Record<string, { const?: string }>)
      .format.const,
    'forma.aesthetic-spec/1',
  )
  assert.equal(
    (z.toJSONSchema(aestheticPatch, { io: 'input' }).properties as Record<string, { const?: string }>)
      .format.const,
    'forma.aesthetic-patch/1',
  )
  const plan = await finishPlan(undefined, { lipFinish: 'matte', hosiery: 'silk40' })
  const { spec, unavailable } = applyPatch(base, plan.patch, gnrBinding)
  assert.equal(spec.revision, base.revision + 1)
  assert.deepEqual(unavailable, ['nailBed', 'openBack'])
  assert.throws(() => applyPatch(spec, plan.patch, gnrBinding), /版本/)
  const edit = plan.patch.set[0]
  for (const op of [
    edit,
    { ...edit, key: 'target' },
    { ...edit, id: 'absent' },
    { ...plan.patch.set[1], value: 'arbitrary' },
  ])
    assert.throws(() => applyPatch(base, { ...plan.patch, set: [edit, op] }, gnrBinding))
  assert.throws(() =>
    bind({ ...base, extensions: { other: { required: true, version: 9, params: {} } } }, gnrBinding),
  )
  assert.throws(() =>
    bind({ ...base, relations: [{ ...base.relations[0], b: 'nailBed' }] }, gnrBinding),
  )
  assert.throws(() =>
    aestheticSpec.parse({ ...base, views: [{ ...base.views[0], target: 'nowhere' }] }),
  )
  assert.equal(before, JSON.stringify(base))
})

test('old appearance and unrelated namespaces survive; only a verified, scalar pin is allowed', async () => {
  const old = { iris: '#001122', adapterData: { other: { parameters: { x: 1 } } } }
  assert.deepEqual(appearanceSchema.parse(old), old)
  const { appearance, ref } = await finishPlan(old, {
    lipFinish: 'gloss',
    tint: '#b23150',
    hosiery: 'sheer15',
  })
  assert.equal(readLook(appearance, 'gnm-real').lips, '#b23150')
  assert.equal(appearance.iris, old.iris)
  assert.deepEqual(appearance.adapterData?.other, old.adapterData.other)
  assert.deepEqual(readAesthetic(writeLook(appearance, { hair: '#122334' }, 'gnm-real')), ref)
  assert.deepEqual(Object.keys(ref).sort(), ['specSha256', 'specUri'])
  const withPin = (parameters: Record<string, string>) => ({
    adapterData: { 'aesthetic-v1': { parameters } },
  })
  assert.throws(() => appearanceSchema.parse(withPin({ ...ref, text: 'unsupported' })))
  assert.throws(() => appearanceSchema.parse(withPin({ ...ref, specUri: 'https://invalid.example' })))
  await assert.rejects(resolveFinish(withPin({ ...ref, specSha256: '0'.repeat(64) })))
  await resolveFinish(appearance)
  assert.equal(finishValues(finishSpec(appearance)).hosiery, 'sheer15')
  assert.equal(
    createHash('sha256')
      .update(readFileSync('public/plugins/actor-gnm-real/gnm-bg3-pack.bin'))
      .digest('hex'),
    gnrBinding.meshDigest,
  )
})

test('three lip treatments and four weights preserve the unedited channel', async () => {
  for (const lipFinish of lipMenu.options)
    for (const hosiery of hoseMenu.options) {
      const r = await finishPlan(undefined, { lipFinish, hosiery, lustre: 'pearl' })
      const v = finishValues(finishSpec(r.appearance))
      assert.equal(v.hosiery, hosiery)
      assert.equal(v.lipFinish, lipFinish)
    }
  const current = await finishPlan(undefined, { lipFinish: 'gloss' })
  const next = await finishPlan(current.appearance, { hosiery: 'opaque80' })
  assert.equal(finishValues(finishSpec(next.appearance)).lipFinish, 'gloss')
})

test('S0 advertises enum choices, sends only a preview, and removes disabled/uninstalled data recipes', async (t) => {
  const rt = new PluginRuntime()
  const release = exposeFinishes(() => ({ evening: true }))
  t.after(() => {
    release()
    rt.dispose()
  })
  const tools = plugins.aiManifest().flatMap((g) => g.tools)
  const entry = tools.find((v) => v.id === 'aesthetic.paint')!
  assert.equal(entry.plan, 'enums')
  const fields = enumFields(entry.inputSchema)
  assert.deepEqual(
    fields.map((f) => f.key),
    ['lipFinish', 'hosiery'],
  )
  assert.throws(() => enumFields({ properties: { other: { type: 'string' } } }))
  const host = {
    allows: (scope: string) => scope === 'preview',
    effect: (id: string, input: unknown) => ({ id, input }),
  }
  assert.deepEqual(await plugins.invokeTool(entry.id, { lipFinish: 'keep', hosiery: 'silk40' }, host), {
    id: 'aesthetic.preview',
    input: { hosiery: 'silk40' },
  })
  const extra = {
    id: 'guest-berry',
    format: 'forma.aesthetic-recipe/1',
    author: 'tests',
    title: '莓红',
    description: '测试配色',
    changes: { tint: '#8d2741' },
  }
  assert.throws(() => recipePlugin({ ...extra, action: 'unexpected' }))
  for (const recipe of [...recipes, extra]) {
    const ext = recipePlugin(recipe)
    assert.ok(rt.install(ext))
    const tool = activeRecipes(rt)[0].tool
    assert.ok(rt.aiManifest().some((g) => g.tools.some((t) => t.id === tool)))
    assert.deepEqual(await rt.invokeTool(tool, {}, host), {
      id: 'aesthetic.preview',
      input: recipe.changes,
    })
    assert.ok(rt.disable(ext.id))
    assert.deepEqual(rt.aiManifest(), [])
    assert.ok(rt.enable(ext.id))
    assert.ok(rt.uninstall(ext.id))
    assert.deepEqual(activeRecipes(rt), [])
    assert.deepEqual(rt.aiManifest(), [])
    console.log(recipe.title, 'preview, disable, uninstall OK')
  }
  assert.deepEqual(rt.errors, [])
})

test('coverage is an upper bound; missing data, wrong frame and uncertain readings never pass', () => {
  assert.equal(bound(10, 4, 3, 0.5), 'rebuild-surface')
  assert.equal(bound(10, 8, 3, 0.5), 'inspect-occlusion')
  assert.equal(bound(10, 9, 8, 0.5), 'check-rim-and-continuity')
  assert.equal(bound(10, 8, 9, 0.5), 'unknown')
  const g = finishSpec().assertions[0],
    m = { ...g, poseKey: 'same', frameKey: 'one', n: 1000, error: 0.001, value: 0.01 }
  assert.equal(verdict(g, m, 'one', 'same'), 'pass')
  assert.equal(verdict(g, m, 'two', 'same'), 'unknown')
  assert.equal(verdict(g, { ...m, n: 0 }, 'one', 'same'), 'unknown')
  assert.equal(verdict(g, { ...m, value: 0.02 }, 'one', 'same'), 'unknown')
  assert.equal(verdict(g, { ...m, value: 0.03 }, 'one', 'same'), 'fail')
})
