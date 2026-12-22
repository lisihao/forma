import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const target = process.env.FORMA_PLACES_URL || 'http://127.0.0.1:5350/places.html'
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(target).hostname))
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const page = await browser.newPage({ viewport: { width: 1344, height: 832 } })
await page.route('**/api/places/engine', (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: '{"local":false}' }),
)
try {
  await page.goto(target)
  const idle = () => page.waitForFunction(() => window.places?.idle, null, { timeout: 60000 })
  await idle()
  await page.locator('[data-item="jar"]').click()
  await page.locator('[data-action="shape"]').click()
  await idle()
  await page.evaluate(() => {
    window.previewChanges = 0
    window.addEventListener('forma:change', () => window.previewChanges++)
  })
  const read = () =>
    page.evaluate(() => ({
      revision: window.places.place.revision,
      changes: window.previewChanges,
      body: window.places.snapshot().items.find((i) => i.id === 'jar').vessel,
      preview: window.places.stage.previewBody('jar'),
      capacity: window.places.root.querySelector('.vesselData .stat strong').textContent,
    }))
  const readAfterDestroy = () =>
    page.evaluate(() => ({ revision: window.places.place.revision, changes: window.previewChanges }))
  const drag = async () => {
    const b = await page.locator('[data-grip="height"]').boundingBox()
    assert.ok(b)
    const x = b.x + b.width / 2,
      y = b.y + b.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y - 50, { steps: 12 })
  }
  const start = await read()
  const rejection = await page.evaluate(() => {
    const item = window.places.snapshot().items.find((i) => i.id === 'jar')
    try {
      window.places.stage.previewShape(
        'jar',
        { ...item.vessel, height: 4 },
        window.places.place.revision,
      )
      return ''
    } catch (error) {
      return error.message
    }
  })
  assert.ok(rejection)
  assert.equal((await read()).revision, start.revision)
  assert.equal((await read()).changes, start.changes)
  assert.equal((await read()).preview, undefined)
  console.log('PASS invalid candidate preserves the validation error')
  await drag()
  const during = await read()
  assert.equal(during.revision, start.revision)
  assert.equal(during.changes, start.changes)
  assert.deepEqual(during.body, start.body)
  assert.notEqual(during.preview.height, start.body.height)
  assert.notEqual(during.capacity, start.capacity)
  await page.mouse.up()
  await idle()
  const committed = await read()
  assert.equal(committed.revision, start.revision + 1)
  assert.equal(committed.changes, start.changes + 1)
  assert.equal(committed.body.height, during.preview.height)
  assert.equal(committed.preview, undefined)
  console.log('PASS pointer move is a preview; release commits and notifies once')
  await page.locator('[data-action="undo"]:visible').first().click()
  await idle()
  assert.deepEqual((await read()).body, start.body)
  await page.locator('[data-action="redo"]:visible').first().click()
  await idle()
  assert.deepEqual((await read()).body, committed.body)
  console.log('PASS single undo and redo')
  const beforeKey = await read()
  await page.locator('[data-grip="height"]').focus()
  await page.keyboard.press('ArrowUp')
  await idle()
  const afterKey = await read()
  assert.equal(afterKey.revision, beforeKey.revision + 1)
  assert.equal(afterKey.changes, beforeKey.changes + 1)
  assert.ok(afterKey.body.height > beforeKey.body.height)
  console.log('PASS keyboard micro-adjustment commits once')
  for (const cancel of ['pointercancel', 'lostpointercapture', 'Escape', 'host']) {
    const before = await read()
    await drag()
    if (cancel === 'pointercancel')
      await page
        .locator('[data-grip="height"]')
        .dispatchEvent('pointercancel', { pointerId: 1, bubbles: true })
    else if (cancel === 'lostpointercapture')
      await page.locator('[data-grip="height"]').evaluate((el) => el.releasePointerCapture(1))
    else if (cancel === 'Escape') await page.keyboard.press('Escape')
    else await page.evaluate(() => window.places.patch([['name', 'jar', 'New jar']], 'host update'))
    await page.mouse.up()
    await idle()
    const after = await read()
    assert.deepEqual(after.body, before.body, cancel)
    assert.equal(after.preview, undefined, cancel)
    assert.equal(after.revision, before.revision + Number(cancel === 'host'), cancel)
    assert.equal(after.changes, before.changes + Number(cancel === 'host'), cancel)
    console.log('PASS ' + cancel + ' discards preview')
  }
  const beforeDestroy = await read()
  await drag()
  await page.evaluate(() => window.places.destroy())
  await page.mouse.up()
  assert.equal((await readAfterDestroy()).revision, beforeDestroy.revision)
  assert.equal((await readAfterDestroy()).changes, beforeDestroy.changes)
  console.log('PASS destroy discards preview')

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  await mobileContext.route('**/api/places/engine', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"local":false}' }),
  )
  const mobile = await mobileContext.newPage()
  await mobile.goto(target)
  const mobileIdle = () => mobile.waitForFunction(() => window.places?.idle, null, { timeout: 60000 })
  await mobileIdle()
  await mobile.locator('[data-action="menu"]:visible').first().tap()
  await mobile.getByRole('button', { name: '物件', exact: true }).tap()
  await mobile.locator('[data-action="locate"][data-id="jar"]').tap()
  await mobileIdle()
  await mobile.locator('[data-action="shape"]:visible').first().tap()
  await mobileIdle()
  await mobile.evaluate(() => {
    window.previewChanges = 0
    window.addEventListener('forma:change', () => window.previewChanges++)
  })
  const mobileRead = () =>
    mobile.evaluate(() => ({
      revision: window.places.place.revision,
      changes: window.previewChanges,
      body: window.places.snapshot().items.find((i) => i.id === 'jar').vessel,
      preview: window.places.stage.previewBody('jar'),
    }))
  const beforeTouch = await mobileRead()
  const box = await mobile.locator('[data-grip="height"]').boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  const cdp = await mobileContext.newCDPSession(mobile)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 40 }] })
  const duringTouch = await mobileRead()
  assert.equal(duringTouch.revision, beforeTouch.revision)
  assert.equal(duringTouch.changes, 0)
  assert.notEqual(duringTouch.preview.height, beforeTouch.body.height)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await mobileIdle()
  const afterTouch = await mobileRead()
  assert.equal(afterTouch.revision, beforeTouch.revision + 1)
  assert.equal(afterTouch.changes, 1)
  assert.equal(afterTouch.body.height, duringTouch.preview.height)
  await mobileContext.close()
  console.log('PASS touch preview and release commit')
} finally {
  await browser.close()
}
