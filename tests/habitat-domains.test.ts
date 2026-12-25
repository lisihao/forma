import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileHabitat, readHabitat, habitatSource } from '../src/composer/habitat'
import {
  changeTask,
  FutureBranchController,
  includeEntry,
  openHabitat,
  saveHabitat,
} from '../src/composer/habitat-session'

const fixture = (name: string) => {
  const source = readFileSync(new URL(`../examples/habitat/${name}.json`, import.meta.url), 'utf8')
  return { source, spec: JSON.parse(source) }
}

for (const scenario of [
  {
    name: 'sprint-board',
    skin: 'modern-studio',
    unit: '点',
    choice: 'report',
    task: 'api',
    spent: 25,
    reduced: 17,
    budget: 20,
    income: 20,
    surplus: -5,
    afterSurplus: 3,
    over: 5,
  },
  {
    name: 'cafe-day',
    skin: 'jiangnan-study',
    unit: '¥',
    choice: 'special',
    task: 'order_beans',
    spent: 1790,
    reduced: 1540,
    budget: 1600,
    income: 2400,
    surplus: 610,
    afterSurplus: 860,
    over: 190,
  },
] as const) {
  test(`${scenario.name}: declaration, interactive futures and workspace round trip`, () => {
    const { source, spec } = fixture(scenario.name)
    assert.ok(source.trimEnd().split('\n').length <= 50)
    assert.ok(spec.ledger.length >= 4 && spec.ledger.length <= 5)
    assert.ok(spec.tasks.length >= 2 && spec.tasks.length <= 4)
    assert.equal(spec.meta.measure.unit, scenario.unit)
    assert.equal(spec.meta.currency, undefined)
    const declaration = habitatSource(spec)
    assert.deepEqual(JSON.parse(declaration), spec)
    assert.ok(declaration.split('\n').length <= 45)
    assert.equal(spec.meta.camera, 'handheld-real')
    assert.equal(compileHabitat(spec).definition.space, scenario.name)
    const opened = openHabitat(spec),
      s = opened.session
    const view = () => readHabitat(s.current)
    assert.equal(opened.skin, scenario.skin)
    assert.equal(view().facts.spent, scenario.spent)
    assert.equal(view().facts.budget, scenario.budget)
    assert.equal(view().facts.income, scenario.income)
    assert.equal(view().facts.surplus, scenario.surplus)
    assert.equal(view().facts.over, scenario.over)
    assert.ok(view().line.includes(String(scenario.over)))
    assert.equal(view().environment.weather, 0)
    assert.ok(view().environment.scaleTilt > 0)
    assert.equal(view().environment.lampGlow, 1)
    assert.equal(view().environment.deskFog, 0.15)

    const futures = new FutureBranchController(s)
    assert.equal(futures.branches.length, 2)
    assert.deepEqual(
      futures.inspect().map((f) => f.spent),
      [scenario.spent, scenario.reduced],
    )
    assert.deepEqual(
      futures.inspect().map((f) => f.weather),
      [0, 1],
    )
    assert.equal(view().facts.spent, scenario.spent)
    futures.commit(1)
    assert.equal(view().facts.spent, scenario.reduced)
    assert.equal(s.undo(), true)
    assert.equal(view().facts.spent, scenario.spent)

    includeEntry(s, scenario.choice, false)
    assert.equal(view().facts.spent, scenario.reduced)
    assert.equal(view().facts.surplus, scenario.afterSurplus)
    assert.equal(view().facts.over, 0)
    assert.equal(view().environment.weather, 1)
    assert.ok(view().environment.scaleTilt < 0)
    assert.equal(view().environment.lampGlow, 0)
    changeTask(s, scenario.task, true)
    assert.equal(view().facts.pending, 2)
    assert.equal(view().environment.deskFog, 0)
    assert.equal(s.undo(), true)
    assert.equal(view().facts.pending, 3)
    assert.equal(view().environment.deskFog, 0.15)
    changeTask(s, scenario.task, true)
    const restored = openHabitat(saveHabitat(s, opened.skin))
    assert.deepEqual(restored.session.save(), s.save())
    assert.equal(restored.skin, scenario.skin)
    const reopened = readHabitat(restored.session.current)
    assert.equal(reopened.facts.spent, scenario.reduced)
    assert.equal(reopened.facts.pending, 2)
    assert.equal(reopened.environment.weather, 1)
    assert.equal(reopened.spec.meta.measure?.unit, scenario.unit)
  })
}
