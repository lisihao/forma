import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (base.hostname !== '127.0.0.1' || base.protocol !== 'http:' || base.username || base.password)
  throw Error('只支持本机应用')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  const errors = [],
    external = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (new URL(request.url()).hostname !== '127.0.0.1') external.push(request.url())
  })
  await page.goto(new URL('objects.html?diagnostics', base).href)
  await page.waitForFunction(() => window.__formaIdentityDiagnostics?.snapshot())
  const snapshot = () => page.evaluate(() => window.__formaIdentityDiagnostics.snapshot())
  const locate = (id, partKey) =>
    page.evaluate(
      ({ id, partKey }) => {
        const d = window.__formaIdentityDiagnostics,
          canvas = document.querySelector('#viewport canvas')
        const r = canvas.getBoundingClientRect()
        for (let y = 5; y < r.height - 5; y += 3)
          for (let x = 5; x < r.width - 5; x += 3) {
            const h = d.hit(x, y),
              target = document.elementFromPoint(r.left + x, r.top + y)
            if (h?.id === id && h.partKey === partKey && target === canvas)
              return { x: r.left + x, y: r.top + y }
          }
        return null
      },
      { id, partKey },
    )
  const point = async (id, key) => {
    const p = await locate(id, key)
    assert.ok(p, `visible selectable point missing for ${id}/${key}`)
    return p
  }
  const clickPart = async (id, key) => {
    const p = await point(id, key)
    await page.mouse.click(p.x, p.y)
    assert.deepEqual((await snapshot()).selected, { id, key })
  }
  const initial = await snapshot()
  const left = initial.parts.find((p) => p.key === 'speaker-left')
  const right = initial.parts.find((p) => p.key === 'speaker-right')
  assert.equal(left.name, right.name)
  assert.notEqual(left.key, right.key)
  assert.equal(initial.totalFen, 259800)
  assert.equal(initial.revision, initial.displayedRevision)
  await clickPart('i1', 'speaker-left')
  await clickPart('i1', 'speaker-right')

  // Rotate the camera with an actual drag starting on the empty canvas.
  const empty = await page.evaluate(() => {
    const d = window.__formaIdentityDiagnostics,
      canvas = document.querySelector('#viewport canvas')
    const r = canvas.getBoundingClientRect()
    for (let y = 150; y < r.height - 100; y += 20)
      for (let x = 300; x < r.width - 360; x += 20)
        if (!d.hit(x, y) && document.elementFromPoint(r.left + x, r.top + y) === canvas)
          return { x: r.left + x, y: r.top + y }
    return null
  })
  assert.ok(empty)
  await page.mouse.move(empty.x, empty.y)
  await page.mouse.down()
  await page.mouse.move(empty.x + 95, empty.y + 24, { steps: 8 })
  await page.mouse.up()
  await clickPart('i1', 'speaker-left')
  await clickPart('i1', 'speaker-right')

  await page.locator('#reset').click()

  // Orbit down to a grazing view along the axis of the two speakers.
  // Aim through the actual centre of the *rear* solid. The nearer housing
  // covers this pixel, so the stable key must be the front one.
  await page.mouse.move(462, 157)
  await page.mouse.down()
  await page.mouse.move(359, 85, { steps: 6 })
  await page.mouse.up()
  const ray = await page.evaluate(
    ([back, front]) => {
      const d = window.__formaIdentityDiagnostics,
        r = document.querySelector('#viewport canvas').getBoundingClientRect()
      const point = (p) => d.point('i2', p.key, p.proxy.x, p.proxy.y, p.proxy.z)
      const far = point(back),
        near = point(front)
      const pixel = { x: far.x + r.left, y: far.y + r.top }
      return {
        pixel,
        canvas: document.elementFromPoint(pixel.x, pixel.y)?.tagName,
        hit: d.hit(far.x, far.y),
        near,
        far,
        revision: d.snapshot().displayedRevision,
      }
    },
    [left, right],
  )
  assert.equal(ray.canvas, 'CANVAS')
  assert.ok(ray.near.visible && ray.far.visible && ray.near.depth < ray.far.depth)
  assert.equal(ray.hit.id, 'i2')
  assert.equal(ray.hit.partKey, right.key)
  await page.mouse.click(ray.pixel.x, ray.pixel.y)
  const inFront = await snapshot()
  assert.deepEqual(inFront.selected, { id: 'i2', key: right.key })
  assert.equal(inFront.displayedRevision, ray.revision)
  assert.deepEqual(inFront.state, initial.state)
  await page.locator('#reset').click()
  console.log('PASS same-name pair: the nearer speaker covers the projected centre of the other')

  // Chromium's touch cancellation exercises a real pointercancel rather than a DOM-dispatched event.
  const cdp = await page.context().newCDPSession(page)
  let p = await point('i1', 'speaker-left')
  const beforeCancel = await snapshot()
  const projected = () =>
    page.evaluate(
      ({ x, y, z }) => window.__formaIdentityDiagnostics.point('i1', 'speaker-left', x, y, z),
      left.proxy,
    )
  const originalPoint = await projected()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: p.x + 40, y: p.y + 20 }],
  })
  const previewPoint = await projected()
  assert.ok(
    Math.hypot(previewPoint.x - originalPoint.x, previewPoint.y - originalPoint.y) > 3,
    'touch must move the visual preview',
  )
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  const restoredPoint = await projected()
  assert.ok(
    Math.hypot(restoredPoint.x - originalPoint.x, restoredPoint.y - originalPoint.y) < 0.01,
    'cancel restores preview',
  )
  const afterCancel = await snapshot()
  assert.deepEqual(afterCancel.state, beforeCancel.state)
  assert.equal(afterCancel.revision, beforeCancel.revision)
  await page.locator('#clearSlot').click()
  await page.locator('#transfer').click()
  const linked = await snapshot()
  let index = linked.parts.findIndex((part) => part.key === 'speaker-left')
  let link = linked.state.layout.parts.find((part) => part.id === 'i1' && part.index === index)
  assert.equal(link.host, 'i2')
  assert.equal(linked.totalFen, initial.totalFen)
  const linkedPoint = await projected()
  const beforeMove = linked.state.layout.objects.find((o) => o.id === 'i2').pose.x
  await page.locator('#moveHost').click()
  const moved = await snapshot()
  const movedPoint = await projected()
  assert.ok(
    Math.hypot(movedPoint.x - linkedPoint.x, movedPoint.y - linkedPoint.y) > 1,
    'attached geometry follows host',
  )
  assert.equal(moved.state.layout.objects.find((o) => o.id === 'i2').pose.x, beforeMove + 0.25)
  assert.equal(
    moved.state.layout.parts.find((part) => part.id === 'i1' && part.index === index).host,
    'i2',
  )
  assert.equal(moved.totalFen, initial.totalFen)

  // A live touch held while a separate mouse activates a real control changes the shown revision.
  p = await point('i1', 'speaker-left')
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: p.x + 35, y: p.y + 20 }],
  })
  await page.locator('#moveHost').click()
  const beforeLate = await snapshot()
  assert.ok(beforeLate.revision > moved.revision, 'control changed revision during touch')
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  const afterLate = await snapshot()
  assert.deepEqual(afterLate.state, beforeLate.state)
  assert.equal(afterLate.revision, beforeLate.revision)
  assert.equal(afterLate.displayedRevision, afterLate.revision)

  await page.locator('#previewVersion').click()
  await page.locator('#preview').waitFor({ state: 'visible' })
  await page.locator('#accept').click()
  const v2 = await snapshot()
  assert.notEqual(v2.digest, initial.digest)
  assert.notEqual(
    v2.parts.findIndex((part) => part.key === 'speaker-left'),
    index,
  )
  index = v2.parts.findIndex((part) => part.key === 'speaker-left')
  link = v2.state.layout.parts.find((part) => part.id === 'i1' && part.index === index)
  assert.equal(link.host, 'i2')
  assert.equal(v2.totalFen, initial.totalFen)
  assert.equal(v2.revision, v2.displayedRevision)
  await page.locator('#undo').click()
  const undone = await snapshot()
  assert.equal(undone.digest, initial.digest)
  assert.equal(undone.totalFen, initial.totalFen)
  assert.equal(undone.revision, undone.displayedRevision)
  await page.locator('#redo').click()
  const redone = await snapshot()
  assert.equal(redone.digest, v2.digest)
  assert.deepEqual(redone.state, v2.state)
  assert.ok(redone.revision > v2.revision)
  assert.equal(redone.revision, redone.displayedRevision)
  await clickPart('i1', 'speaker-left')
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log(
    'asset identity: selection, camera rotation, cancellation, owner/host, revision and history passed',
  )
} finally {
  await browser.close()
}
