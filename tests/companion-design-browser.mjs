/** Real Chrome / synthetic vision fixture. Start the local Forma dev server first:
 * FORMA_URL=http://127.0.0.1:5569 node tests/companion-design-browser.mjs
 * No external service or real image is used. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { tsImport } from 'tsx/esm/api'
import { instrumentGL, instrumentLifetime, measureQuiet } from '../tools/habitat-gpu-check.mjs'

const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5569')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'loopback server required')
const { createDesignBrief } = await tsImport('../src/habitat/design-brief.ts', import.meta.url)
const observation = {
  description: '合成立面测试',
  roof: 'flat',
  storeys: 2,
  windows: 4,
  doors: 1,
  widthRatio: 1.6,
  wallColour: 'beige',
  uncertainty: '合成图像，无真实背面信息',
}
const draft = createDesignBrief(observation, {}, {})
const fixture = {
  ...draft,
  evidence: {
    model: 'synthetic-fixture',
    vision: false,
    elapsedMs: 0,
    usage: { input: 0, output: 0, cached: 0 },
    observation,
  },
}
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const failures = [],
  external = []
async function open() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(30000)
  await instrumentLifetime(p)
  await instrumentGL(p)
  p.on('pageerror', (error) => failures.push(error.message))
  p.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== base.origin)
      external.push(request.url())
  })
  await p.route('**/api/design', async (route) => {
    const request = route.request().postDataJSON()
    if (request.op === 'status')
      return route.fulfill({ status: 200, json: { depth: false, apple: false, sample: false } })
    if (request.op === 'brief') {
      // A finite response delay represents work in progress, not an AI result.
      await new Promise((done) => setTimeout(done, 3500))
      try {
        await route.fulfill({ status: 200, json: fixture })
      } catch {
        /* cancelled by the user */
      }
      return
    }
    await route.fulfill({ status: 200, json: {} })
  })
  await p.goto(new URL('/habitat.html?diagnostics#seaside-residence', base).href)
  await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  const original = await p.evaluate(() => window.__habitat.stage.guide.root)
  await p.click('#design-open')
  await p.selectOption('#design-provider', 'building')
  const png = await p.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const g = canvas.getContext('2d')
    g.fillStyle = '#ddccaa'
    g.fillRect(0, 0, 32, 32)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await p
    .locator('#design-file')
    .setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await p.check('#design-consent')
  await p.waitForSelector('#design-submit:enabled')
  await p.click('#design-submit')
  return { p, original }
}
try {
  const { p, original } = await open()
  await p.waitForFunction(() => window.__habitat?.stage?.workTask?.motion === 'observing')
  const reached = await p.evaluate(() => window.__habitat.stage.guide.root)
  assert.ok(
    Math.hypot(reached[0] - original[0], reached[2] - original[2]) > 0.2,
    'actor must actually walk',
  )
  await p.waitForFunction(() => window.__habitat.stage.workTask?.surface?.touches > 0)
  const sampled = await p.evaluate(() => window.__habitat.stage.workTask.surface)
  assert.ok(sampled.nearest <= 0.008)
  await p.waitForSelector('#design-accept:enabled')
  await p.waitForFunction(
    () =>
      window.__habitat.stage.workTask?.targetId === 'building' &&
      window.__habitat.stage.guide?.point > 0.5,
  )
  const pointing = await p.evaluate(() => ({
    task: window.__habitat.stage.workTask,
    cue: window.__habitat.stage.metrics.presence,
    parts: window.__habitat.stage.widgets.building.parts,
  }))
  assert.equal(pointing.task.surface, undefined)
  assert.equal(pointing.cue.intent, 'point')
  assert.equal(pointing.cue.targetId, pointing.task.targetId)
  assert.equal(pointing.cue.partName, pointing.task.partName)
  assert.ok(pointing.parts.includes(pointing.task.partName) && pointing.cue.target?.length === 3)
  await p.selectOption('#design-roof', 'gable')
  await p.click('#design-revise')
  await p.waitForFunction(
    () =>
      window.__habitat.stage.workTask?.phase === 'adopted' &&
      window.__habitat.stage.workTask?.partName === 'roof' &&
      window.__habitat.stage.guide?.point > 0.5,
  )
  const changed = await p.evaluate(() => window.__habitat.stage.metrics.presence)
  assert.equal(changed.partName, 'roof')
  assert.ok(changed.target?.length === 3)
  const quietReview = await measureQuiet(p)
  await p.click('#design-accept')
  await p.waitForFunction(() => window.__habitat?.stage?.workTask === null)
  const quietComplete = await measureQuiet(p)
  const restored = await p.evaluate(() => window.__habitat.stage.guide.root)
  assert.ok(Math.hypot(restored[0] - original[0], restored[2] - original[2]) < 0.01)
  await p.close()

  const cancel = await open()
  await cancel.p.waitForFunction(() => window.__habitat?.stage?.workTask?.motion === 'approach')
  await cancel.p.click('#design-stop')
  await cancel.p.waitForFunction(() => window.__habitat?.stage?.workTask === null)
  const quietCancel = await measureQuiet(cancel.p)
  const cancelledAt = await cancel.p.evaluate(() => window.__habitat.stage.guide.root)
  assert.ok(Math.hypot(cancelledAt[0] - cancel.original[0], cancelledAt[2] - cancel.original[2]) < 0.01)
  await cancel.p.close()
  assert.deepEqual(failures, [])
  assert.deepEqual(external, [])
  console.log(
    JSON.stringify(
      {
        source: 'synthetic-fixture',
        sampled,
        walkedMetres: Math.hypot(reached[0] - original[0], reached[2] - original[2]),
        target: pointing.cue.target,
        revisedPart: changed.partName,
        quietReview,
        quietComplete,
        quietCancel,
        failures,
        external,
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
