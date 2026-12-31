// npm run build && node tools/design/verify-studio.mjs. No Gmail, external requests or model.
import { servePages } from '../pages-static.mjs'
import { chromium } from 'playwright-core'
import {
  waitForHabitat,
  measureQuiet,
  instrumentGL,
  instrumentLifetime,
} from '../habitat-gpu-check.mjs'
import { writeFile, mkdir, readFile, stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const dir = resolve('test-results/partner/studio')
await mkdir(dir, { recursive: true })
const site = await servePages(),
  base = site.url
const b = await chromium.launch({ channel: 'chrome' }),
  errors = [],
  calls = []
const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
p.setDefaultTimeout(16000)
p.on('pageerror', (e) => {
  console.log('pageerror', e.message)
  errors.push(e.message)
})
p.on('request', (r) => {
  if (/^https?:/.test(r.url()) && (!r.url().startsWith(base) || r.url().includes('/api/')))
    calls.push(r.url())
})
const click = (id) => p.click('#' + id)
const shot = async (name, delay = 145) => {
  if (delay) await p.waitForTimeout(delay)
  await p.screenshot({ path: dir + '/' + name + '.png' })
}
const dl = async (id, name) => {
  const got = p.waitForEvent('download')
  await click(id)
  const path = dir + '/' + name
  await (await got).saveAs(path)
  console.log('save', name, (await stat(path)).size)
}
const state = () => p.evaluate(() => window.__habitat.spec.widgets[0].config)
const stable = async () => {
  await p.waitForTimeout(260)
  await waitForHabitat(p)
}
try {
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.goto(base + 'habitat.html?diagnostics#seaside-residence')
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.mapped,
  )
  await stable()
  await shot('00-home')
  await click('studio-brief')
  await p.waitForSelector('.studio-mail img')
  await shot('01-brief')
  await click('studio-sample')
  await p.waitForSelector('#studio-stop')
  await p.waitForFunction(() => window.__habitat.stage.workTask?.surface?.touches >= 3)
  const hand = await p.evaluate(() => window.__habitat.stage.workTask)
  assert.ok(hand.surface.nearest <= 0.008)
  console.log('hand', hand)
  await shot('02-review', 255)
  await click('studio-gallery')
  await p.waitForSelector('[data-template]')
  await shot('03-gallery', 340)
  await p.click('[data-template="asset://forma/cove@1"]')
  await p.waitForSelector('.template-workbench progress')
  await shot('04-build', 1560)
  await p.waitForSelector('#template-accept:enabled')
  await shot('05-preview', 680)
  await click('template-accept')
  await stable()
  await shot('06-model')
  let installed = await state()
  assert.equal(installed.template.via, 'store_imported')
  await click('undo')
  assert.notDeepEqual(await state(), installed)
  await click('redo')
  assert.deepEqual(await state(), installed)
  await click('studio-brief')
  await shot('07-advice')
  await click('studio-edit')
  // Reuse the independently metered design delta shipped with the public
  // library, not a new model request. The runtime matches the geometry hash.
  await p.click('[data-shared-change]')
  await p.waitForSelector('#template-compare')
  await shot('07-structure-preview', 700)
  await click('template-compare')
  await shot('07-structure-before', 350)
  await click('template-compare')
  await shot('07-structure-after', 350)
  await click('template-accept')
  const expanded = await state()
  assert.equal(expanded.design.steps.length, installed.design.steps.length + 3)
  assert.equal(expanded.design.parameters.length, installed.design.parameters.length + 2)
  await click('undo')
  assert.deepEqual(await state(), installed)
  await click('redo')
  assert.deepEqual(await state(), expanded)
  await click('studio-brief')
  await click('studio-edit')
  await p.fill('#template-revise-brief', '把临海露台伸出改为 2.3 米')
  await click('template-revise-run')
  await p.waitForSelector('#template-compare')
  await shot('08-revise', 600)
  await click('template-compare')
  assert.equal(await p.isDisabled('#template-accept'), true)
  await click('template-compare')
  await click('template-accept')
  const revised = await state()
  console.log(revised.design.parameters.map((z) => z.initial))
  assert.equal(revised.design.parameters.find((x) => x.key === 'deck').initial, 2.3)
  await click('undo')
  assert.deepEqual(await state(), expanded)
  await click('redo')
  assert.deepEqual(await state(), revised)
  await click('studio-brief')
  await click('studio-sunset')
  await shot('09-sun', 600)
  await click('studio-auto')
  console.log('Shade prompt', await p.inputValue('#intent-prompt'))
  await click('intent-plan')
  await p.waitForSelector('#intent-panel[data-phase=preview]')
  console.log('result', await p.innerText('#intent-result'))
  await shot('09-verify', 700)
  await click('intent-accept')
  await p.waitForSelector('#intent-panel[data-authorized=true]')
  const initialAngle = (await state()).values.fins
  assert.equal(initialAngle, 15)
  await p.fill('#intent-time', '17:45')
  await p.locator('#intent-time').blur()
  await p.waitForFunction(() => window.__habitat.spec.widgets[0].config.values.fins === 20)
  console.log('Changed automatically', (await state()).values)
  await shot('09-adaptive', 500)
  await click('intent-close')
  await click('studio-brief')
  await click('studio-night')
  await shot('09-night', 1050)
  await click('studio-brief')
  await click('studio-day')
  await shot('10-day', 600)
  await click('studio-brief')
  await click('studio-enter')
  await p.waitForSelector('#room[data-interior-visit]')
  await p.keyboard.down('w')
  await p.waitForTimeout(650)
  await p.keyboard.up('w')
  await shot('11-inside', 300)
  await p.click('.interior-visit-button')
  await p.click('[data-atelier-view="desk"]')
  await shot('12-ready', 700)
  for (const [id, name] of [
    ['lite', 'Lite.html'],
    ['glb', 'Model.glb'],
    ['viewer', 'Viewer.html'],
    ['author', 'Author.html'],
  ]) {
    await click('studio-brief')
    await click('studio-hand-off')
    if (id === 'lite') await shot('13-delivery')
    await dl('studio-' + id, name)
    if (await p.isVisible('#sheet')) await click('close')
  }
  const final = await state()
  const idle = await measureQuiet(p)
  const files = {}
  for (const role of ['Author', 'Viewer', 'Lite']) {
    const url = pathToFileURL(dir + '/' + role + '.html').href + '?diagnostics'
    const q = await b.newPage({ offline: true, viewport: { width: 1440, height: 900 } })
    q.on('pageerror', (e) => errors.push(e.message))
    q.on('request', (r) => {
      if (/^https?:/.test(r.url())) calls.push(r.url())
    })
    await q.goto(url)
    if (role === 'Lite') {
      await q.waitForFunction(
        () => window.__assemblyView?.asset?.triangles > 0 && window.__matsynth?.phase === 'ready',
      )
      assert.equal(await q.locator('canvas').count(), 1)
    } else {
      await q.waitForFunction(
        () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.mapped,
      )
      await waitForHabitat(q)
      const read = () => q.evaluate(() => window.__habitat.spec.widgets[0].config)
      assert.deepEqual(await read(), final)
      if (role === 'Author') {
        await q.click('#atelier-open')
        await q.locator('#atelier-louver_tilt').press('End')
        assert.notDeepEqual(await read(), final)
        await q.click('#atelier-close')
        await q.click('#undo')
        assert.deepEqual(await read(), final)
      } else assert.equal(await q.isVisible('#export'), false)
    }
    await q.screenshot({ path: dir + '/offline-' + role + '.png' })
    files[role] = (await stat(dir + '/' + role + '.html')).size
    await q.close()
  }
  const glb = await readFile(dir + '/Model.glb')
  assert.equal(glb.toString('ascii', 0, 4), 'glTF')
  assert.equal(glb.readUInt32LE(8), glb.length)
  files.glb = glb.length
  console.log('idle', idle, 'errors', errors, calls, site.errors)
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })),
  )
  await p.waitForTimeout(1000)
  const after = await p.evaluate(() => window.liveGL)
  assert.equal(Object.keys(after).length, 10)
  assert.ok(Object.values(after).every((x) => x === 0))
  assert.deepEqual(site.errors, [])
  const evidence = {
    browser: b.version(),
    meter: 'shared revision and local rules only',
    hand: hand.surface,
    originalSteps: installed.design.steps.length,
    revisedSteps: expanded.design.steps.length,
    initialAngle,
    afterTimeChange: 20,
    files,
    errors,
    calls,
    idle,
    after,
  }
  await writeFile(dir + '/evidence.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(evidence)
  assert.deepEqual(errors, [])
  assert.deepEqual(calls, [])
} catch (e) {
  console.log('FAIL', e.message.slice(0, 500), (await p.locator('body').innerText()).slice(-580))
  await shot('fail')
  process.exitCode = 1
} finally {
  await b.close()
  await site.close()
}
