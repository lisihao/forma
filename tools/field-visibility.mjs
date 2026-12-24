/** Reproduce the occlusion check with real mouse and touch events. The
 * diagnostic projection supplies points, never actions or expected cargo. */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { studyTasks } from '../src/field/study.ts'
import { deckGeometry, frameDeck, framingDistance } from '../src/field/deck-geometry.ts'

const root = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350')
if (root.hostname !== '127.0.0.1' || root.protocol !== 'http:' || root.username || root.password)
  throw Error('请使用本机服务')
const out = process.env.FORMA_OUT || 'test-results/field-visibility'
await mkdir(out, { recursive: true })
const cases = studyTasks(0)
const browser = await chromium.launch({ channel: 'chrome' })
const results = [],
  errors = []
try {
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [390, 844],
    [320, 720],
  ]) {
    const touch = width < 500
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      isMobile: touch,
      hasTouch: touch,
      locale: 'zh-CN',
    })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url().includes('/api/')) errors.push('Unexpected API call')
    })
    await page.goto(new URL('/field.html?fresh&diagnostics', root).href)
    await page.waitForFunction(() => !!window.__field?.inspection)
    await page.evaluate(() => document.fonts.ready)
    for (const { spec, id } of cases) {
      await page.locator('#files').click()
      await page
        .locator('#upload')
        .setInputFiles({
          name: 'sample.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(spec)),
        })
      await page.getByRole('button', { name: '采用导入' }).click()
      await page.waitForFunction(() => !document.querySelector('#sheet').open)
      const { centers, pitch } = await page.evaluate(() => window.__field.inspection)
      const bounds = await page.locator('#three').boundingBox()
      const view = frameDeck(
        deckGeometry(spec),
        framingDistance(spec.plan.columns, bounds.width / bounds.height),
      )
      assert.equal(pitch, view.pitch)
      const row = {
        width,
        height,
        id,
        pitch,
        before: view.before,
        after: view.chosen,
        centers: 0,
        markers: 0,
      }
      results.push(row)
      if (id === 'p3B') await page.screenshot({ path: join(out, width + '-view.jpg'), quality: 92 })
      for (const kind of ['centers', 'markers'])
        for (const center of centers) {
          const i = center.slot,
            expected = spec.slots[i].at(-1)
          // Tapping the lower cancel control can scroll a short screen. Use
          // the current viewport-relative projection for every new contact.
          let { x, y } = await page.evaluate((i) => window.__field.inspection.centers[i], i)
          if (kind === 'markers') {
            const b = await page.locator('.dock-label[data-slot="' + i + '"]').boundingBox()
            assert.ok(b, 'Missing marker ' + i + ' in ' + id + ' at ' + width)
            x = b.x + b.width / 2
            y = b.y + b.height / 2
          }
          const code = (i < spec.plan.columns ? 'A' : 'B') + (1 + (i % spec.plan.columns))
          if (touch) await page.touchscreen.tap(x, y)
          else await page.mouse.click(x, y)
          const actual = await page.evaluate(() => ({
            chosen: document.querySelector('#selection strong')?.textContent || '',
            toast: document.querySelector('#toast').textContent,
          }))
          const ok = expected
            ? actual.chosen.includes(code + ' · ') && actual.chosen.endsWith(' ' + expected)
            : !actual.chosen && actual.toast.startsWith(code + ' 是空位')
          if (!ok) {
            const captured = await page.evaluate(
              ([x, y]) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 100),
              [x, y],
            )
            errors.push({
              width,
              id,
              kind,
              code,
              expected,
              x,
              y,
              scrollY: await page.evaluate(() => window.scrollY),
              captured,
              actual,
            })
            if (errors.length < 5)
              await page.screenshot({ path: join(out, 'failure-' + errors.length + '.png') })
          } else row[kind]++
          if (actual.chosen) await page.getByRole('button', { name: '取消选择' }).click()
          if (touch) await page.locator('#area').scrollIntoViewIfNeeded()
        }
    }
    const bucket = results.filter((r) => r.width === width)
    const sum = (k) => bucket.reduce((n, r) => n + r[k], 0)
    console.log(width + 'px centers ' + sum('centers') + '/48, markers ' + sum('markers') + '/48')
    await page.close()
  }
} finally {
  await browser.close()
  await writeFile(join(out, 'result.json'), JSON.stringify({ results, errors }, null, 2) + '\n')
}
if (errors.length) {
  console.error(errors.slice(0, 4))
  throw Error(errors.length + ' visibility checks failed')
}
