import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const target = new URL(
  'studio.html?fresh&diagnostics&offline&persist=off',
  process.env.FORMA_URL || 'http://127.0.0.1:5350/',
)
assert.equal(target.hostname, '127.0.0.1')
const out = resolve('test-results/studio/experiment')
await mkdir(out, { recursive: true })
const rows = []
for (const width of [1440, 390, 960]) {
  const cpu = width === 960
  const b = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [],
  })
  try {
    const settings = {
      viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'zh-CN',
      isMobile: width === 390,
      hasTouch: width === 390,
    }
    const p = await b.newPage(settings)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.url().includes('/api/')) errors.push('unexpected service request')
    })
    await p.goto(target.href, { waitUntil: 'networkidle' })
    const act = async (t, page = p) => (width === 390 ? page.locator(t).tap() : page.locator(t).click())
    const snap = async (page = p) =>
      page.evaluate(() => {
        const a = window.__studio
        return {
          score: a.reading,
          feasible: a.assessment?.feasible,
          status: a.status,
          measures: [...document.querySelectorAll('.pin b')].map((n) => n.textContent),
          best: a.result?.best,
          actions: a.state.layout.objects.map((s) => s.fields),
        }
      })
    const capture = async (label) => {
      await p.screenshot({ path: out + '/' + label + '-' + width + '.png' })
      if (width === 1440 && process.argv.includes('--docs'))
        await p.screenshot({ path: 'docs/studio-' + label + '.jpg', quality: 92 })
    }
    await act('#examples')
    await p.getByText('混合实验台', { exact: true }).click()
    assert.equal((await snap()).status, 'preview')
    await act('#adopt')
    assert.deepEqual((await snap()).measures, ['0 kg', '0 kg', '20 °C'])
    const slider = p.locator('[data-meter="i1"]'),
      rect = await slider.boundingBox()
    assert.ok(rect)
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
      start = await p.evaluate(() => window.__studio.revision)
    const rise = await p.evaluate(() => {
      const a = window.__studio
      return (a.projectPart('i1', 'a', 0, 0.235, 0).y - a.projectPart('i1', 'a', 0, 1.835, 0).y) * 0.5
    })
    if (width === 390) {
      const session = await p.context().newCDPSession(p)
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      for (let i = 1; i <= 8; i++)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: point.x, y: point.y - (rise * i) / 8 }],
        })
      await p.waitForFunction(
        () => document.querySelector('[data-meter="i1"]').getAttribute('aria-valuenow') === '4',
      )
      assert.equal(await p.evaluate(() => window.__studio.revision), start)
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await session.detach()
    } else {
      await p.mouse.move(point.x, point.y)
      await p.mouse.down()
      await p.mouse.move(point.x, point.y - rise, { steps: 8 })
      assert.equal(await slider.getAttribute('aria-valuenow'), '4')
      assert.equal(await p.evaluate(() => window.__studio.revision), start)
      await p.mouse.up()
    }
    await p.waitForFunction(() => window.__studio.state.layout.objects[0].fields.a === 4)
    assert.equal(await p.evaluate(() => window.__studio.revision), start + 1)
    assert.equal((await snap()).measures[2], '60 °C')
    await act('#undo')
    assert.deepEqual((await snap()).measures, ['0 kg', '0 kg', '20 °C'])
    if (width !== 390) {
      await p.mouse.move(point.x, point.y)
      await p.mouse.down()
      await p.mouse.move(point.x, point.y - rise, { steps: 6 })
      await p.keyboard.press('Escape')
      await p.mouse.up()
      assert.deepEqual((await snap()).measures, ['0 kg', '0 kg', '20 °C'])
    }
    await act('[data-instance=i1]')
    await act('[aria-label=增加]')
    assert.equal((await snap()).measures[2], '40 °C')
    await act('[aria-label=取消选择]')
    await act('[data-instance=i3]')
    assert.equal(await p.locator('#selection input').count(), 0)
    await act('[aria-label=取消选择]')
    await act('#solve')
    const initial = await snap()
    assert.equal(initial.status, 'preview')
    assert.deepEqual(initial.measures, ['4 kg', '4 kg', '44 °C'])
    assert.equal(initial.feasible, true)
    assert.equal(initial.score, 1)
    await act('#adopt')
    await capture('mix')
    await act('#related button:has-text("容器初温")')
    await p.locator('#panel input').fill('60')
    await act('#panel button:has-text("重新求解")')
    assert.deepEqual((await snap()).measures, ['0 kg', '0 kg', '60 °C'])
    await act('#adopt')
    assert.equal(await p.evaluate(() => window.__studio.project.examples === undefined), true)
    await act('#solve')
    await act('#adopt')
    const revised = await snap()
    assert.deepEqual(revised.measures, ['2 kg', '4 kg', '45 °C'])
    assert.equal(revised.score, 0)
    assert.ok(revised.feasible)
    await capture('mix-updated')
    await act('#undo')
    await act('#undo')
    assert.deepEqual((await snap()).measures, initial.measures)
    await act('#redo')
    await act('#redo')
    assert.deepEqual((await snap()).measures, revised.measures)
    await act('#file')
    const pending = p.waitForEvent('download')
    await p.getByText('导出独立应用', { exact: true }).click()
    const file = out + '/mix-' + width + '.html'
    await (await pending).saveAs(file)
    const opened = await b.newPage({ ...settings, offline: true })
    opened.on('request', (r) => {
      if (r.url().startsWith('http')) errors.push('network')
    })
    opened.on('pageerror', (e) => errors.push(e.message))
    await opened.goto(pathToFileURL(file).href + '?diagnostics')
    await opened.waitForSelector('.pin')
    assert.deepEqual((await snap(opened)).measures, revised.measures)
    await act('[data-instance=i1]', opened)
    await act('[aria-label=增加]', opened)
    assert.equal((await snap(opened)).measures[2], '48.888889 °C')
    assert.deepEqual(errors, [])
    rows.push({ width, cpu, initial, revised, offline: true })
    console.log('PASS', width, initial.measures, '->', revised.measures, 'and offline replay')
  } finally {
    await b.close()
  }
}
await writeFile(out + '/checked.json', JSON.stringify(rows, null, 2))
