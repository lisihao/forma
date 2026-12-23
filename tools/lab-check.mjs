/** Playwright operating the public UI. No app hooks. Both headless GPU and
 * disabled-GPU paths, and the offline single file, use this same flow. */
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const file = process.argv.includes('--file')
const root = file
  ? pathToFileURL('deliverables/Forma/Forma-Lab.html')
  : new URL('lab.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (!file && (root.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(root.hostname)))
  throw Error('需要本机服务地址')
const out = 'test-results/lab/' + (file ? 'standalone' : 'built')
await mkdir(out, { recursive: true })
const report = []
async function exercise(cpu) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  page.setDefaultTimeout(11000)
  const name = cpu ? 'cpu' : 'auto',
    issues = [],
    events = []
  const loc = (s) => page.locator(s)
  const wait = () =>
    page.waitForFunction(
      () =>
        document.querySelector('#busy').hidden &&
        document.querySelector('#stage').dataset.phase === 'clear' &&
        document.querySelector('#surface canvas')?.getAttribute('aria-busy') !== 'true',
    )
  const shot = async (id) =>
    page.screenshot({ path: out + '/' + name + '-' + id + '.jpg', quality: 93 })
  const click = (s) => loc(s).click()
  const read = async (s) => loc(s).innerText()
  const press = (text) => loc('#panel').getByRole('button', { name: text, exact: true }).click()
  const selection = async (title) => {
    await click('#samples')
    await page.getByRole('button', { name: title }).click()
    await wait()
  }
  const query = async (text) => {
    await loc('#prompt').fill(text)
    await loc('#prompt').press('Enter')
    await wait()
  }
  const readout = () => read('#reading')
  const scene = async (key) => {
    await click('nav [data-scene=' + key + ']')
    await wait()
  }
  const drag = async (selector, dx, dy) => {
    const b = await loc(selector).boundingBox()
    assert.ok(b, selector)
    const x = b.x + b.width / 2,
      y = b.y + b.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 9 })
    await page.mouse.up()
    await wait()
  }
  const pass = (s) => {
    console.log('PASS', name, s)
    events.push(s)
  }
  let delayed, release
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push('HTTP ' + r.status() + ' ' + r.url().slice(0, 90))
  })
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (['http:', 'https:'].includes(u.protocol)) {
      if (file || u.origin !== root.origin) {
        issues.push('unexpected network request')
        return route.abort()
      }
      if (u.pathname === '/api/models/status') return route.fulfill({ json: { available: true } })
      if (u.pathname.startsWith('/api/')) {
        if (delayed && u.pathname === '/api/models/author') {
          delayed(route)
          return
        }
        issues.push('unexpected inference')
        return route.abort()
      }
    }
    return route.continue()
  })
  try {
    await page.goto(root.href)
    await wait()
    const actual = await loc('#surface canvas').getAttribute('data-backend')
    if (cpu) assert.equal(actual, 'cpu')
    if (!cpu && process.argv.includes('--require-gpu')) assert.equal(actual, 'gpu')
    assert.equal(await readout(), '11.49')
    await shot('gallery')
    const initialBuffer = await loc('#surface canvas').screenshot()
    await click('#turnRight')
    await wait()
    assert.ok(!initialBuffer.equals(await loc('#surface canvas').screenshot()))
    await click('#reset')
    await wait()
    const stableFrames = await loc('#stage').getAttribute('data-frames')
    await page.waitForTimeout(360)
    assert.equal(await loc('#stage').getAttribute('data-frames'), stableFrames)
    pass('initial solution, camera changes and idle stop · ' + actual)
    const first = await loc('#handle-art0').boundingBox()
    await page.mouse.click(first.x + first.width / 2, first.y - 120)
    await wait()
    assert.ok(
      (await loc('#handle-art1').isHidden()) || (await loc('#handle-art1').boundingBox()).x > 1390,
      '3D artwork pick zooms to the selected canvas',
    )
    await click('#reset')
    await wait()
    await drag('#handle-art0', 0, -40)
    assert.match(await read('#caption'), /350 lx/)
    await query('左画 300，右画 260')
    await click('#action')
    await wait()
    assert.equal(await read('#action'), '重新试算')
    await click('#undo')
    await wait()
    assert.notEqual(await readout(), '11.49')
    await click('#redo')
    await wait()
    assert.equal(await readout(), '11.49')
    await click('#action')
    await wait()
    await drag('#handle-lamp0', 207, 0)
    assert.equal(await read('#action'), '重新测量')
    assert.match(await read('#caption'), /失效/)
    await shot('moved')
    await click('#undo')
    await wait()
    assert.equal(await loc('#redo').isDisabled(), true)
    assert.equal(await read('#action'), '重新测量')
    await click('#action')
    await wait()
    assert.equal(await readout(), '18.40')
    assert.match(await read('#detail'), /重新标定/)
    pass('pick, vertical target, transaction, undo/redo, changed geometry and measurements')
    await selection(/每幅多留/)
    assert.equal(await readout(), '11.76')
    assert.match(await read('#handle-lamp0'), /56%/)
    await selection(/521 lx/)
    assert.match(await read('#caption'), /还差 1 lx/)
    assert.equal(await read('#action'), '调整目标')
    await selection(/平方响应/)
    assert.equal(await readout(), '100')
    await selection(/两盏灯互相影响/)
    assert.equal(await readout(), '10')
    await click('#action')
    await wait()
    assert.equal(await readout(), '11.49')
    pass('grid, reserve, one-lux deficit and two model failures')
    await click('#openDesk')
    await shot('desk')
    await loc('summary:has-text("交给编程代理")').click()
    await press('载入错误示例')
    await press('独立验算')
    assert.ok(await page.getByRole('button', { name: '采用这份模型' }).isDisabled())
    assert.match(await read('#body .fail'), /反例/)
    await press('恢复当前程序')
    await press('独立验算')
    await press('采用这份模型')
    await wait()
    await click('#openDesk')
    await press('生成新指标')
    await loc('[aria-label=指标表达式]').fill('power * 8 * 3600 / 1000 * 0.8')
    await press('独立试算')
    assert.match(await read('#body .fail'), /样本/)
    await loc('[aria-label=指标表达式]').fill('power * 8 * 0.8 / 1000')
    await press('独立试算')
    await press('放进画廊')
    assert.match(await read('#caption'), /0\.0735/)
    await query('左画 500，右画 260')
    assert.equal(await readout(), '18.40')
    assert.match(await read('#caption'), /0\.1178/)
    pass('agent import, counterexample, checked readout and local reuse')
    if (!file) {
      await click('#device')
      const intercepted = new Promise((resolve) => {
        delayed = resolve
      })
      await loc('#prompt').fill('左画 380，右画 220')
      await click('#send')
      const route = await intercepted
      await drag('#handle-art1', 0, -32)
      const current = await readout()
      release = () =>
        route.fulfill({
          json: {
            available: true,
            usage: { input: 51, output: 24, cached: 0 },
            targets: { left: 380, right: 220 },
          },
        })
      await release()
      delayed = undefined
      await page.waitForFunction(() => !document.querySelector('#send').disabled)
      assert.equal(await readout(), current)
      assert.match(await read('#toast'), /丢弃旧回复/)
      await click('#device')
      pass('a delayed model reply cannot replace a later gesture')
    }
    await scene('clock')
    assert.equal(await readout(), '21.576')
    await shot('clock')
    await click('#action')
    await page.waitForTimeout(720)
    assert.ok(Number(await loc('#stage').getAttribute('data-frames')) > 3)
    await click('#action')
    await wait()
    await query('每分钟 90 拍，摆角 30 度')
    assert.match(await read('#caption'), /90 BPM/)
    const prev = await readout()
    await query('每分钟 120 拍，摆角 150 度')
    assert.equal(await readout(), prev)
    await scene('trail')
    assert.equal(await readout(), '5')
    await shot('trail')
    await selection(/临界情况/)
    assert.equal(await readout(), '1')
    await selection(/65.1/)
    assert.equal(await readout(), '217')
    await selection(/出发时已不足/)
    assert.equal(await readout(), '不足')
    await click('#undo')
    assert.equal(await readout(), '217')
    await click('#action')
    await page.waitForTimeout(320)
    assert.equal(await read('#action'), '暂停演示')
    await click('#action')
    await click('#openDesk')
    await loc('#body summary:has-text("表面点")').click()
    const example = loc('#body details').filter({ has: loc('#slope') })
    await loc('#gain').fill('10')
    assert.match(await example.locator('.result').innerText(), /场值为 10，.*0\.707 m/)
    await loc('#slope').fill('0')
    assert.match(await example.locator('.result').innerText(), /距离为 \+1 m/)
    await click('#close')
    pass('nonlinear clock, domain refusal, held-out trail and field scale')
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: width === 768 ? 1024 : width === 390 ? 844 : 640 })
      await scene('gallery')
      await selection(/画廊开场/)
      await page.waitForTimeout(310)
      await wait()
      const overflowing = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'header button, #console button, #labels button, #stage .stage-group',
          ),
        )
          .filter((b) => b.offsetWidth > 0)
          .filter((b) => {
            const r = b.getBoundingClientRect()
            return r.left < -0.5 || r.right > innerWidth + 0.5
          })
          .map((b) => b.id || b.className),
      )
      assert.deepEqual(overflowing, [], 'layout at ' + width + ': ' + overflowing)
      await shot('gallery-' + width)
      await click('#conditions')
      await page.getByLabel('左画目标（lx）').fill('350')
      await press('生成预览')
      await wait()
      assert.match(await read('#caption'), /350 lx/)
      for (const name of ['clock', 'trail']) {
        await scene(name)
        await shot(name + '-' + width)
        assert.ok(
          await page.evaluate(() =>
            [...document.querySelectorAll('#labels button')].every((b) => {
              const rect = b.getBoundingClientRect()
              return (
                rect.left >= 0 &&
                rect.right <= innerWidth &&
                rect.width > 0 &&
                b.style.visibility !== 'hidden'
              )
            }),
          ),
          name + ' controls at ' + width + ' px',
        )
      }
    }
    pass('768, 390 and 320 px screens')
    assert.deepEqual(issues, [])
    report.push({ name, actual, events })
  } catch (e) {
    console.error(
      'UI',
      await page
        .locator('body')
        .innerText()
        .then((s) => s.slice(-550)),
      issues,
    )
    await shot('failure')
    throw e
  } finally {
    await browser.close()
  }
}
await exercise(false)
await exercise(true)
await writeFile(out + '/results.json', JSON.stringify(report, null, 2))
