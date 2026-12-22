import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const target = new URL(process.env.FORMA_PLACES_URL || 'http://127.0.0.1:5350/places.html')
if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Expected an HTTP(S) page URL')
const output = 'test-results/places/check'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const context = await browser.newContext({
  viewport: { width: 1344, height: 832 },
  deviceScaleFactor: 1,
  acceptDownloads: true,
})
const page = await context.newPage()
page.setDefaultTimeout(12000)
const errors = [],
  requests = [],
  completed = []
let step = 'startup'
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
await context.route('**/*', async (route) => {
  const request = route.request(),
    url = new URL(request.url())
  if (url.origin !== target.origin) {
    requests.push('external request blocked')
    return route.abort()
  }
  if (url.pathname === '/api/places/engine')
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"local":false}' })
  if (url.pathname.startsWith('/api/')) {
    requests.push('API request blocked: ' + url.pathname)
    return route.abort()
  }
  return route.continue()
})
const action = (name) => page.locator(`[data-action="${name}"]:visible`).first()
const click = async (name) => action(name).click()
const idle = async () => {
  await page.waitForFunction(() => window.places?.idle, null, { timeout: 60000 })
}
const snapshot = () => page.evaluate(() => window.places.snapshot())
const item = async (id) => (await snapshot()).items.find((i) => i.id === id)
const complete = (name) => {
  completed.push(name)
  console.log('PASS', name)
}
const waitView = async (view) =>
  page.waitForFunction((view) => window.places?.status.view === view, view, { timeout: 30000 })
function containsData(actual, expected) {
  if (expected === null || typeof expected !== 'object') return assert.deepEqual(actual, expected)
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual))
    assert.equal(actual.length, expected.length)
    return expected.forEach((value, i) => containsData(actual[i], value))
  }
  assert.ok(actual && typeof actual === 'object')
  for (const [key, value] of Object.entries(expected)) containsData(actual[key], value)
}
async function locate(id) {
  await click('stuff')
  await page.locator(`[data-action="locate"][data-id="${id}"]`).click()
  await idle()
  assert.equal(await page.evaluate(() => window.places.selectedId), id)
}
async function download(actionName, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(actionName)])
  const path = join(output, name)
  await file.saveAs(path)
  return readFile(path)
}
try {
  await page.goto(target.href, { waitUntil: 'domcontentloaded' })
  await idle()
  assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2')), null)
  assert.equal((await snapshot()).title, '潮汐陶坊')
  complete('isolated browser and disabled WebGL2')

  step = 'select actual rendered object pixel'
  const pixel = await page.evaluate(() => {
    const app = window.places,
      canvas = app.capture,
      box = canvas.getBoundingClientRect(),
      f = app.stage.painter.displayed
    const owner = f.names.indexOf('jar')
    if (owner < 0) throw Error('rendered owner not found')
    const points = []
    for (let y = 8; y < f.h - 8; y += 4)
      for (let x = 8; x < f.w - 8; x += 4) {
        const i = y * f.w + x
        if (f.owner[i] !== owner || !f.depth[i]) continue
        const cx = box.left + ((x + 0.5) * box.width) / f.w,
          cy = box.top + ((y + 0.5) * box.height) / f.h
        if (app.root.elementFromPoint(cx, cy) === canvas) points.push({ x: cx, y: cy })
      }
    if (!points.length) throw Error('no unobstructed visible pixels for the vessel')
    return points[Math.floor(points.length / 2)]
  })
  await page.mouse.click(pixel.x, pixel.y)
  await page.waitForFunction(() => window.places.selectedId === 'jar')
  complete('click actual vessel pixel')

  step = 'shape and history'
  await click('shape')
  await waitView('shape')
  await idle()
  const before = await item('jar')
  const capacity = page.locator('.vesselData .stat').filter({ hasText: '内腔容量' }).locator('strong')
  const beforeCapacity = await capacity.innerText()
  const grip = page.locator('[data-grip="height"]:visible'),
    bounds = await grip.boundingBox()
  assert.ok(bounds, 'height grip must be visible')
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - 50, { steps: 12 })
  await page.mouse.up()
  await idle()
  const changed = await item('jar'),
    afterCapacity = await capacity.innerText()
  assert.notEqual(changed.vessel.height, before.vessel.height)
  assert.notEqual(afterCapacity, beforeCapacity)
  await click('undo')
  await idle()
  assert.equal((await item('jar')).vessel.height, before.vessel.height)
  await click('redo')
  await idle()
  assert.equal((await item('jar')).vessel.height, changed.vessel.height)
  complete('drag vessel contour, capacity, undo and redo')

  step = 'STL export'
  const stl = await download('stl', 'vessel.stl')
  assert.ok(stl.length > 84)
  const count = stl.readUInt32LE(80)
  assert.ok(count > 0)
  assert.equal(stl.length, 84 + 50 * count)
  for (let i = 0; i < count; i++)
    for (let j = 0; j < 12; j++) assert.ok(Number.isFinite(stl.readFloatLE(84 + i * 50 + j * 4)))
  complete('export parseable binary STL')

  step = 'pick and place vessel'
  await click('finish')
  await waitView('room')
  await idle()
  const positionBefore = await item('jar')
  await click('pick')
  assert.ok(await action('drop').isVisible())
  const canvas = page.locator('canvas.scene'),
    box = await canvas.boundingBox()
  let placed = false
  for (let y = 0.58; y <= 0.82 && !placed; y += 0.04)
    for (let x = 0.25; x <= 0.75 && !placed; x += 0.05) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y)
      const hint = await page.locator('.pickbar small').innerText()
      if (hint.startsWith('放在')) {
        await click('drop')
        placed = true
      }
    }
  assert.ok(placed, 'no valid drop surface found')
  await idle()
  assert.equal(await action('drop').count(), 0)
  const positionAfter = await item('jar')
  assert.notDeepEqual(
    [positionAfter.surface, positionAfter.x, positionAfter.z],
    [positionBefore.surface, positionBefore.x, positionBefore.z],
  )
  complete('pick and place through the visible controls')

  step = 'lamp switch'
  await locate('lamp')
  const lampBefore = (await item('lamp')).lit
  await click('switch')
  await idle()
  assert.equal((await item('lamp')).lit, !lampBefore)
  complete('select and switch lamp')

  step = 'export old data'
  await click('developer')
  const old = await download('export-world', 'old-world.json')
  const oldWorld = JSON.parse(old.toString('utf8'))
  assert.equal(oldWorld.title, '潮汐陶坊')
  assert.equal(oldWorld.items.find((i) => i.id === 'lamp').lit, !lampBefore)
  await click('close')
  complete('export existing world data')

  step = 'library read borrow and saved reload'
  await click('places')
  await page.locator('[data-action="world"][data-name="林间借阅室"]').click()
  await idle()
  await locate('lake')
  await click('read')
  await waitView('read')
  await idle()
  const firstPage = await page.locator('.pages').innerText()
  await click('next')
  await idle()
  assert.notEqual(await page.locator('.pages').innerText(), firstPage)
  await click('borrow')
  await idle()
  assert.equal((await item('lake')).loaned, true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await idle()
  assert.equal((await snapshot()).title, '林间借阅室')
  assert.equal((await item('lake')).loaned, true)
  await click('bag')
  await page.locator('[data-action="return"]').first().click()
  await idle()
  assert.equal(!!(await item('lake')).loaned, false)
  complete('turn pages, borrow, reload saved space and return')

  step = 'developer shop example'
  await click('developer')
  await click('shop-example')
  await click('run')
  await idle()
  assert.equal((await snapshot()).title, '桌边小店')
  await click('stuff')
  const id = (await snapshot()).items[0].id
  await page.locator(`[data-action="locate"][data-id="${id}"]`).click()
  await idle()
  await page.locator('[data-action="invoke"][data-label="订一只"]').click()
  await idle()
  assert.equal((await snapshot()).state.orders, 1)
  complete('run developer shop and invoke its action')

  step = 'import old data'
  await click('developer')
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'old-world.json', mimeType: 'application/json', buffer: old })
  await click('run')
  await idle()
  const restored = await snapshot()
  assert.equal(restored.title, '潮汐陶坊')
  assert.equal(restored.items.find((i) => i.id === 'lamp').lit, !lampBefore)
  assert.equal(restored.items.find((i) => i.id === 'jar').vessel.height, changed.vessel.height)
  containsData(restored, oldWorld)
  complete('import exported world data')

  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify(
      { status: 'passed', browser: browser.version(), completed, webgl2: false, errors, requests },
      null,
      2,
    ) + '\n',
  )
  console.log('PASS complete')
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify(
      { status: 'failed', step, error: String(error), completed, errors, requests },
      null,
      2,
    ) + '\n',
  )
  console.error('FAILED', step, error)
  process.exitCode = 1
} finally {
  await context.close()
  await browser.close()
}
