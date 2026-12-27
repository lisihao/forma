import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import tea from '../examples/habitat/tea-ceremony.world.json'
import { parseWorldIR, worldRuleDomains } from '../src/world-ir/ir'
import { assemblePreset } from '../src/world-ir/compiler'
import { readHabitat, widgetConfig } from '../src/composer/habitat'
import {
  openHabitat,
  previewHabitat,
  triggerTransfer,
  dispatchWidget,
} from '../src/composer/habitat-session'
import { ruleActive, verifyRule, type ForgeRule } from '../plugins/forge-sculta/proposal'

const rule = (metric: string, op: ForgeRule['op'], threshold: number) => ({
  metric,
  op,
  threshold,
  when: `${metric} ${op} ${threshold}`,
  actions: ['glow'] as ForgeRule['actions'],
  color: 'amber' as const,
  message: '',
})
function declaration() {
  const ir: any = structuredClone(tea)
  ir.objects.push({ kind: 'widget', id: 'focus', type: 'focus-dial', config: { minutes: 25 } })
  ir.objects[0].rule = rule('cup5_level', '>=', 1)
  ir.laws[0] = { ...ir.laws[0], metric: 'cup5_level', op: '>=', threshold: 1, when: 'cup5_level >= 1' }
  ir.laws.push({
    ...ir.laws[0],
    id: 'focus',
    metric: 'focus_minutes',
    op: '>=',
    threshold: 45,
    when: 'focus_minutes >= 45',
    target: 'wind',
  })
  return ir
}

test('world rules use declared domains and reject constant, undeclared and mismatched conditions', () => {
  const ir = parseWorldIR(declaration())
  const domains = worldRuleDomains(ir)
  assert.deepEqual(domains.focus_minutes, [15, 25, 45])
  assert.deepEqual(domains.cup5_level, { min: 0, max: 1 })
  assert.equal(
    verifyRule(rule('cup5_level', '>=', 1), domains).checks.some((c) => c.observed),
    true,
  )
  for (const candidate of [
    rule('cup5_level', '>', 1),
    rule('cup5_level', '>=', 0),
    rule('focus_minutes', '>', 45),
    rule('unknown', '>', 1),
    { ...rule('cup5_level', '>=', 1), when: 'cup5_level + 1 >= 1' },
  ])
    assert.throws(() => verifyRule(candidate, domains))
  assert.doesNotThrow(() => verifyRule(rule('focus_minutes', '>=', 25), domains))
  assert.doesNotThrow(() => verifyRule(rule('pending', '>', 0), domains))
  const bad = declaration()
  bad.laws[0].metric = 'missing'
  bad.laws[0].when = 'missing >= 1'
  assert.throws(() => parseWorldIR(bad))
})

test('preview, confirmation and undo read the same actual world state', async () => {
  const ir = parseWorldIR(declaration())
  const packed = JSON.parse(readFileSync('public/habitat/tea-models.json', 'utf8'))
  const { spec } = await assemblePreset(ir, packed)
  const { session } = openHabitat(spec)
  const read = () => readHabitat(session.current)
  const active = () => {
    const w = read().spec.widgets!.find((w) => w.id === 'teapot')!
    const config = widgetConfig(w, read().spec.widgets) as { app: { rule: ForgeRule } }
    return ruleActive(config.app.rule, read().facts)
  }
  assert.equal(read().facts.focus_minutes, 25)
  assert.equal(active(), false)
  for (let i = 0; i < 4; i++) assert.ok(triggerTransfer(session, 'teapot'))
  const before = session.save()
  const draft = structuredClone(read().spec)
  draft.ecs!.find((e) => e.id === 'cup5')!.container!.level = 1
  const review = previewHabitat(session, session.begin(), draft)
  assert.equal(readHabitat(session.shown).facts.cup5_level, 1)
  assert.equal(read().facts.cup5_level, 0)
  session.adopt(review)
  assert.equal(read().facts.cup5_level, 1)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.ok(triggerTransfer(session, 'teapot'))
  assert.equal(read().facts.cup5_level, 1)
  assert.equal(read().environment.weather, 1)
  assert.equal(active(), true)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.equal(active(), false)
  dispatchWidget(session, 'focus', 'cycle', 1)
  assert.equal(read().facts.focus_minutes, 45)
  assert.equal(read().environment.wind, 1)
  assert.ok(session.undo())
  assert.equal(read().facts.focus_minutes, 25)
  assert.equal(read().environment.wind, 0)
})
