/** Browser replay of previously seen evaluation requests. No model calls. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
const root = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (root.hostname !== '127.0.0.1' || root.protocol !== 'http:' || root.username || root.password)
  throw Error('本机地址无效')
const tasks = JSON.parse(
  await readFile(new URL('../examples/studio-trial/cases-3.json', import.meta.url), 'utf8'),
)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width, height: width === 390 ? 844 : 900 },
      hasTouch: width === 390,
    })
    const p = await context.newPage(),
      errors = []
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
      if (url.origin !== root.origin || url.pathname.startsWith('/api/')) {
        errors.push(url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    await p.goto(new URL('studio.html?diagnostics&fresh&persist=off&offline', root).href)
    await p.waitForFunction(() => window.__studio?.state)
    const press = (sel) => (width === 390 ? p.locator(sel).tap() : p.locator(sel).click())
    const read = () =>
      p
        .locator('#value')
        .innerText()
        .then((s) => Number(s.replaceAll(',', '')))
    const pin = (i) => '#pins [data-instance="i' + i + '"]'
    async function ask(i, err) {
      const revision = await p.evaluate(() => window.__studio.revision)
      await p.locator('#ask').fill(tasks[i - 1].request)
      await press('#go')
      await p.waitForFunction(() => window.__studio.status !== 'awaiting')
      if (err) {
        assert.equal(await p.evaluate(() => window.__studio.status), 'idle')
        assert.match(await p.locator('#feedback').innerText(), err)
        assert.equal(await p.evaluate(() => window.__studio.revision), revision)
        return
      }
      assert.equal(
        await p.evaluate(() => window.__studio.status),
        'preview',
        'u' + i + ' ' + (await p.locator('#feedback').textContent()),
      )
      await press('#adopt')
      assert.equal(await p.evaluate(() => window.__studio.revision), revision + 1)
    }
    await ask(1)
    assert.equal(await read(), 30)
    assert.equal(await p.locator('#pins .hot').count(), 2)
    await ask(2)
    assert.equal(await read(), 390)
    assert.match(await p.locator(pin(2)).innerText(), /35 元\/人/)
    await press(pin(3))
    await p.locator('#selection input').fill('8')
    await p.locator('#selection input').press('Enter')
    assert.equal(await read(), 460)
    await press('#undo')
    assert.equal(await read(), 390)
    await ask(3)
    await press(pin(1))
    await press(pin(4))
    assert.equal(await read(), 2)
    await press(pin(1))
    assert.equal(await read(), 1)
    assert.equal(await p.locator('#selection input').count(), 0)
    await ask(4)
    await press(pin(1))
    await press(pin(3))
    assert.equal(await read(), 37)
    assert.match(await p.locator('#explain').innerText(), /剩余 3元/)
    await press(pin(2))
    assert.equal(await read(), 45)
    assert.match(await p.locator('#explain').innerText(), /超预算 5元/)
    await press(pin(1))
    assert.equal(await read(), 30)
    // Change an existing live app. An invalid stricter cap cannot discard
    // a selection to make itself pass. A later valid cap is one undo step.
    await p.locator('#ask').fill('总价不能超过25元')
    await press('#go')
    assert.equal(await read(), 30)
    assert.match(await p.locator('#feedback').innerText(), /不允许/)
    await p.locator('#ask').fill('总价不能超过40元')
    await press('#go')
    await press('#adopt')
    assert.equal(await read(), 30)
    await press(pin(1))
    assert.equal(await read(), 30)
    assert.match(await p.locator('#feedback').innerText(), /不允许/)
    await press('#undo')
    await press(pin(1))
    assert.equal(await read(), 45)
    assert.match(await p.locator('#explain').innerText(), /超预算 5元/)
    await ask(5)
    for (const i of [1, 2, 3]) {
      await press(pin(i))
      await p.locator('#selection button').filter({ hasText: '西厅' }).click()
    }
    assert.match(await p.locator('#feedback').innerText(), /最多2件/)
    assert.equal(await read(), 2)
    await ask(6)
    await press('#solve')
    assert.equal(await read(), 16)
    await press('#adopt')
    await ask(7, /人数/)
    await ask(8, /无法直接闻到/)
    assert.equal(await read(), 16)
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      width,
      'two units, selection count, soft and hard limits, optimum, unchanged on two refusals',
    )
    await context.close()
  }
} finally {
  await browser.close()
}
