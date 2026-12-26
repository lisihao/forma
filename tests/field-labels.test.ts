import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeProjectedAnnotation, type Box2 } from '../src/spatial/annotation'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const viewport = { x: 0, y: 0, w: 320, h: 300 }
const point = (x: number, y: number, visible = true) => ({ x, y, visible })
const intersects = (a: Box2, b: Box2) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
const inside = (a: Box2, b: Box2) =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h

test('unobstructed projected labels keep the old upper and lower anchors', () => {
  const anchor = point(120, 120),
    end = point(120, 125),
    size = { w: 56, h: 30 }
  assert.deepEqual(placeProjectedAnnotation(viewport, anchor, end, size, -1, 10, []), {
    x: 92,
    y: 95,
    w: 56,
    h: 30,
  })
  assert.deepEqual(placeProjectedAnnotation(viewport, anchor, end, size, 1, 10, []), {
    x: 92,
    y: 115,
    w: 56,
    h: 30,
  })
})

test('only overlap moves a label, choosing the nearest rectangle on the preferred side', () => {
  const anchor = point(100, 100),
    size = { w: 40, h: 20 },
    upper = point(100, 96)
  const preferred = { x: 80, y: 80, w: 40, h: 20 }
  const distant = { x: 120, y: 100, w: 40, h: 20 }
  assert.deepEqual(
    placeProjectedAnnotation(viewport, anchor, upper, size, -1, 10, [distant]),
    preferred,
  )
  const moved = placeProjectedAnnotation(viewport, anchor, upper, size, -1, 10, [preferred])!
  assert.ok(!intersects(moved, preferred))
  assert.ok(moved.y <= preferred.y)
  assert.ok(inside(moved, viewport))
  assert.equal((moved.x - preferred.x) ** 2 + (moved.y - preferred.y) ** 2, 400)
})

test('falls back across the preferred side if that region is full', () => {
  const small = { x: 0, y: 0, w: 40, h: 80 }
  const block = { x: 0, y: 0, w: 40, h: 30 }
  const placed = placeProjectedAnnotation(
    small,
    point(20, 20),
    point(20, 20),
    { w: 40, h: 20 },
    -1,
    0,
    [block],
  )!
  assert.deepEqual(placed, { x: 0, y: 30, w: 40, h: 20 })
  assert.equal(
    placeProjectedAnnotation(small, point(20, 20), point(20, 20), { w: 40, h: 20 }, -1, 0, [small]),
    undefined,
  )
})

test('clamps labels at edges, but hides offscreen attachments and oversized labels', () => {
  const size = { w: 64.2, h: 28.4 }
  assert.deepEqual(placeProjectedAnnotation(viewport, point(-20, -20), point(0, 0), size, -1, 10, []), {
    x: 0,
    y: 0,
    w: 65,
    h: 29,
  })
  assert.deepEqual(
    placeProjectedAnnotation(viewport, point(400, 400), point(320, 300), size, 1, 10, []),
    { x: 255, y: 271, w: 65, h: 29 },
  )
  assert.equal(
    placeProjectedAnnotation(viewport, point(50, 50), point(-0.1, 50), size, -1, 10, []),
    undefined,
  )
  assert.equal(
    placeProjectedAnnotation(viewport, point(50, 50, false), point(50, 50), size, -1, 10, []),
    undefined,
  )
  assert.equal(
    placeProjectedAnnotation(viewport, point(50, 50), point(50, 50), { w: 321, h: 20 }, -1, 10, []),
    undefined,
  )
  assert.throws(() =>
    placeProjectedAnnotation(viewport, point(NaN, 50), point(50, 50), size, -1, 10, []),
  )
})

test('ten projected labels with varied widths remain separated in a compact viewport', () => {
  const occupied: Box2[] = []
  for (let i = 0; i < 10; i++) {
    const direction = i < 5 ? -1 : 1
    const anchor = point(80 + (i % 5) * 24, 100 + Math.floor(i / 5) * 28)
    const label = placeProjectedAnnotation(
      viewport,
      anchor,
      anchor,
      { w: i % 2 ? 64 : 80, h: 30 },
      direction,
      10,
      occupied,
    )
    assert.ok(label)
    assert.ok(inside(label, viewport))
    assert.ok(occupied.every((other) => !intersects(other, label)))
    occupied.push(label)
  }
})

// Run with FORMA_FIELD_TOUCH_TEST=1 against a local Forma server. This checks
// actual pointer routing and layout, which the pure geometry tests cannot.
// Each viewport runs a complete interaction sequence. Give it its own
// deadline so a slow software renderer on one page cannot starve the other.
for (const width of [320, 390])
  test(
    `five-column labels remain tappable after touch orbit and camera controls at ${width}px`,
    {
      skip: !process.env.FORMA_FIELD_TOUCH_TEST,
      timeout: 90000,
    },
    async () => {
      const target = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5527')
      if (
        target.protocol !== 'http:' ||
        target.hostname !== '127.0.0.1' ||
        target.username ||
        target.password
      )
        throw Error('需要本机服务')
      const brief = JSON.parse(
        readFileSync(new URL('../examples/field/brief.json', import.meta.url), 'utf8'),
      )
      delete brief.prompt
      brief.plan.columns = 5
      brief.slots.splice(4, 0, [])
      brief.slots.push([])
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
          deviceScaleFactor: 1,
          isMobile: true,
          hasTouch: true,
        })
        const errors: string[] = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.goto(new URL('/field.html?fresh&diagnostics', target).href)
        await page.waitForFunction(() => !!(window as any).__field?.inspection)
        await page.locator('#files').click()
        await page.locator('#upload').setInputFiles({
          name: 'five.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(brief)),
        })
        await page.getByRole('button', { name: '采用导入' }).click()
        const client = await page.context().newCDPSession(page)
        const actions: [string, () => Promise<void>][] = [
          ['initial', async () => {}],
          [
            'zoom',
            async () => {
              await page.locator('#in').tap()
            },
          ],
          [
            'orbit',
            async () => {
              const box = await page.locator('#three').boundingBox()
              assert.ok(box)
              const x = box.x + 5,
                y = box.y + box.height * 0.35
              const before = await page.evaluate(() => (window as any).__field.inspection.yaw)
              await client.send('Input.dispatchTouchEvent', {
                type: 'touchStart',
                touchPoints: [{ x, y }],
              })
              for (let i = 1; i <= 8; i++)
                await client.send('Input.dispatchTouchEvent', {
                  type: 'touchMove',
                  touchPoints: [{ x: x + 10 * i, y: y + 2 * i }],
                })
              await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
              await page.waitForTimeout(250)
              assert.notEqual(
                await page.evaluate(() => (window as any).__field.inspection.yaw),
                before,
                '实际触摸应旋转视角',
              )
            },
          ],
          [
            'top',
            async () => {
              await page.locator('#above').tap()
            },
          ],
          [
            'restore',
            async () => {
              await page.locator('#fit').tap()
            },
          ],
        ]
        for (const [name, action] of actions) {
          await action()
          await page.waitForTimeout(200)
          const state = await page.evaluate(() => ({
            spec: (window as any).__field.spec as { slots: string[][] },
            scene: document.querySelector('#three')!.getBoundingClientRect().toJSON() as DOMRect,
            labels: Array.from(
              document.querySelectorAll<HTMLButtonElement>('.dock-label:not([hidden])'),
            ).map((p) => ({
              slot: Number(p.dataset.slot),
              box: p.getBoundingClientRect().toJSON() as DOMRect,
            })),
          }))
          assert.equal(state.labels.length, 10, `${width} ${name} 显示十个标签`)
          for (const [i, a] of state.labels.entries()) {
            assert.ok(
              a.box.left >= state.scene.left - 0.1 &&
                a.box.right <= state.scene.right + 0.1 &&
                a.box.top >= state.scene.top - 0.1 &&
                a.box.bottom <= state.scene.bottom + 0.1,
              `${width} ${name} 标签不得被截断`,
            )
            for (const b of state.labels.slice(i + 1))
              assert.ok(
                a.box.right <= b.box.left + 0.1 ||
                  a.box.left >= b.box.right - 0.1 ||
                  a.box.bottom <= b.box.top + 0.1 ||
                  a.box.top >= b.box.bottom - 0.1,
                `${width} ${name} 标签不得重叠`,
              )
          }
          for (const a of state.labels) {
            const node = page.locator(`.dock-label[data-slot="${a.slot}"]`),
              box = await node.boundingBox()
            assert.ok(box)
            const x = box.x + box.width / 2,
              y = box.y + box.height / 2
            const hit = await page.evaluate(
              ([x, y]) =>
                document.elementFromPoint(x, y)?.closest<HTMLElement>('.dock-label')?.dataset.slot,
              [x, y],
            )
            assert.equal(hit, String(a.slot), `${width} ${name} 标签未被其它控件遮挡`)
            const id = state.spec.slots[a.slot].at(-1)
            await page.touchscreen.tap(x, y)
            if (!id) {
              const label = `${a.slot < 5 ? 'A' : 'B'}${(a.slot % 5) + 1}`
              assert.equal(await page.locator('#selection strong').count(), 0)
              assert.match(
                (await page.locator('#toast').textContent()) ?? '',
                new RegExp(`^${label} 是空位`),
              )
            } else {
              assert.ok(
                (await page.locator('#selection strong').innerText()).endsWith(' ' + id),
                `${width} ${name} 选择了对应物件`,
              )
              await page.getByRole('button', { name: '取消选择' }).tap()
              await page.locator('#area').scrollIntoViewIfNeeded()
            }
          }
        }
        assert.deepEqual(errors, [])
        await page.close()
      } finally {
        await browser.close()
      }
    },
  )
