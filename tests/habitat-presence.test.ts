import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { parseHTML } from 'linkedom'
import { presence } from '../src/habitat/presence'
import type { ActorPerformance } from '../src/plugins/types'
import { physicsLayer } from '../src/habitat/physics-layer'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { publicHub } from '../tools/world-compiler'
import workshop from '../examples/habitat/living-mechanics.world.json'
import type { HabitatStage } from '../src/habitat/stage'

test('single owner replaces, follows moving targets, expires and rejects stale follow-up', () => {
  let time = 1,
    x = 1,
    requests = 0
  const seen: (ActorPerformance | null)[] = []
  const p = presence(
    () => time,
    () => new THREE.Vector3(x, 2, 3),
    (cue) => seen.push(cue),
    () => requests++,
  )
  p.cue(
    { id: 'pour', targetId: 'teapot', intent: 'look', durationMs: 5000 },
    { id: 'risk', targetId: 'cup', intent: 'point' },
  )
  assert.deepEqual(seen[0]!.target!()?.toArray(), [1, 2, 3])
  x = 4
  assert.deepEqual(seen[0]!.target!()?.toArray(), [4, 2, 3])
  p.cue({ id: 'pour', intent: 'look' })
  assert.equal(seen.length, 1)
  p.step(2, true)
  p.cue({ id: 'new', intent: 'react', durationMs: 1000 })
  assert.equal(seen[0]!.target!(), undefined)
  p.step(2.1, false)
  assert.equal(p.diagnostics(), null)
  assert.deepEqual(
    seen.map((c) => c?.id ?? null),
    ['pour', 'new', null],
  )
  time = 4
  p.cue({ id: 'pour2', intent: 'look' }, { id: 'risk2', intent: 'point' })
  p.step(4.2, true)
  p.step(4.3, false)
  assert.equal(p.diagnostics()?.id, 'risk2')
  p.clear()
  p.step(20, false)
  assert.equal(p.active(), false)
  assert.equal(requests, 3)
})

test('clicking the workshop cup uses the real physics gate and closing a filled oven reacts', async () => {
  const dom = parseHTML(
    '<div id="feedback"></div><dialog id="sheet"></dialog><button id="close"></button><div id="physics-panel"></div>',
  )
  Object.assign(globalThis, { document: dom.document, window: dom.window })
  const { physicsPanel } = await import('../src/habitat/physics-panel')
  const { spec } = await assembleAssets(
    parseWorldIR({
      ...workshop,
      world: { ...workshop.world, character: { ...workshop.world.character, actor: 'lin' } },
    }),
    publicHub,
  )
  const session = openHabitat(spec).session
  const layer = physicsLayer(session, () => {})
  layer.sync(spec)
  const cues: { id: string; line?: string; partName?: string }[] = []
  const host = {
    physics: () => layer.read(),
    cue: (cue: { id: string; line?: string; partName?: string }) => cues.push(cue),
    playPhysics: () => layer.sync(readHabitat(session.current).spec),
  } as unknown as HabitatStage
  const panel = physicsPanel(
    () => session,
    () => host,
    () => {},
  )
  assert.equal(panel.pick('cup', 'body'), false)
  assert.equal(session.canUndo, false)
  assert.equal(cues[0].line, '请先打开箱门')
  assert.equal(cues[0].partName, 'door_handle')
  panel.pick('oven', 'door_handle')
  panel.pick('cup', 'body')
  panel.pick('oven', 'door_handle')
  assert.equal(readHabitat(session.current).facts.oven_slot_closed, 1)
  assert.equal(cues.at(-1)?.id, 'door-warm:oven')
  layer.dispose()
})

test('project warning and completion dispatch performances through panel events', async () => {
  const { default: island } = await import('../examples/habitat/project-island.world.json')
  const dom = parseHTML(
    '<div id="feedback"></div><dialog id="sheet"></dialog><button id="close"></button><div id="project-panel"></div>',
  )
  Object.assign(globalThis, { document: dom.document, window: dom.window })
  const option = function (this: HTMLOptionElement, text: string, value: string) {
    const e = dom.document.createElement('option')
    e.textContent = text
    e.value = value
    return e
  }
  Object.assign(globalThis, { Option: option })
  const select = dom.document.createElement('select')
  Object.getPrototypeOf(select).add = function (entry: Element) {
    this.append(entry)
  }
  Object.defineProperty(Object.getPrototypeOf(select), 'value', {
    configurable: true,
    get() {
      return this.getAttribute('data-value') ?? ''
    },
    set(value) {
      this.setAttribute('data-value', value)
    },
  })
  const { projectPanel } = await import('../src/habitat/project-panel')
  const fixture = {
    ...island,
    world: { ...island.world, character: { ...island.world.character, actor: 'lin' } },
  }
  const { spec } = await assembleAssets(parseWorldIR(fixture), publicHub)
  const session = openHabitat(spec).session
  const cues: { id: string; targetId?: string; line?: string }[] = []
  let after: { id: string; targetId?: string } | null | undefined
  let playing = false
  const host = {
    cue: (cue: (typeof cues)[number], next?: typeof after) => {
      cues.push(cue)
      after = next
    },
    focusProject: () => {},
    interactionBusy: () => false,
  } as unknown as HabitatStage
  let panel: ReturnType<typeof projectPanel>
  const refresh = () => panel.render(readHabitat(session.current), true)
  panel = projectPanel(
    () => session,
    () => host,
    refresh,
    () => {
      playing = true
    },
  )
  refresh()
  dom.document.getElementById('risk-focus')!.click()
  assert.equal(cues[0].targetId, 'visual')
  assert.match(cues[0].line!, /延期/)
  dom.document.getElementById('project-advance')!.click()
  assert.equal(playing, true)
  assert.equal(cues.at(-1)?.targetId, 'teapot')
  assert.equal(after?.targetId, 'mobile')
  assert.equal(readHabitat(session.current).projects!.find((p) => p.id === 'visual')!.atRisk.length, 0)
  assert.equal(session.undo(), true)
  assert.equal(readHabitat(session.current).projects!.find((p) => p.id === 'visual')!.atRisk.length, 1)
})
