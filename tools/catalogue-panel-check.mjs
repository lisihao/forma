#!/usr/bin/env node
/** Browser acceptance for catalogue import. Default runs on loopback with
 * local fixtures and intercepted requests only. --live reads a public page. */
import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { studioBrowser } from './studio-browser.mjs'

const args = process.argv.slice(2)
if (
  args.some((a) => !['--file', '--live', '--callback-fixture'].includes(a)) ||
  (args.includes('--file') && (args.includes('--live') || args.includes('--callback-fixture')))
)
  throw Error('用法：node tools/catalogue-panel-check.mjs [--file | --live] [--callback-fixture]')
const fileMode = args.includes('--file')
const live = args.includes('--live')
const callbackFixture = args.includes('--callback-fixture')
const root = resolve(import.meta.dirname, '..')
const output = resolve(process.env.FORMA_OUT ?? join(root, 'test-results/catalogue-panel'))
await mkdir(output, { recursive: true })
let address
if (fileMode) {
  const file = resolve(process.env.FORMA_FILE ?? join(root, 'deliverables/Forma/Forma-World.html'))
  await access(file)
  address = pathToFileURL(file)
} else {
  address = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5350')
  if (
    address.protocol !== 'http:' ||
    address.hostname !== '127.0.0.1' ||
    address.username ||
    address.password
  )
    throw Error('只允许未认证的本机 HTTP 地址')
  address.pathname = '/studio.html'
}
address.search = '?fresh&diagnostics&offline'
const fixture = await readFile(join(root, 'examples/products.html'), 'utf8')
const expectedURL =
  'https://www.ikea.cn/cn/zh/p/stockholm-si-de-ge-er-mo-san-ren-sha-fa-xi-ge-lao-la-zi-ran-se-30245044/'
const report = {
  mode: fileMode ? 'file' : live ? 'live' : 'loopback',
  callbackFixture,
  steps: [],
  errors: [],
  requests: [],
  screenshots: [],
  complete: false,
}
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const contexts = []
async function pageFor(width, height) {
  const touch = width < 500
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    isMobile: touch,
    hasTouch: touch,
    offline: fileMode,
    acceptDownloads: true,
  })
  contexts.push(context)
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (['blob:', 'data:'].includes(url.protocol) || (fileMode && url.protocol === 'file:'))
      return route.continue()
    if (!fileMode && url.origin === address.origin && !url.pathname.startsWith('/api/'))
      return route.continue()
    if (live && url.origin === address.origin && url.pathname === '/api/home/read') {
      const body = req.postDataJSON()
      if (body.url !== expectedURL) {
        // Limit the optional live check to the named single product. Related
        // links are represented as skipped failures without contacting them.
        report.requests.push({ kind: 'blocked-related', url: body.url })
        return route.fulfill({ status: 200, json: { error: '本次只读取指定的商品页。' } })
      }
      report.requests.push({ kind: 'live', url: body.url })
      return route.continue()
    }
    report.errors.push('意外请求 ' + url.protocol + url.pathname)
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text().slice(0, 250))
  })
  await page.goto(address.href)
  await page.waitForFunction(() => !!window.__studio)
  await page.evaluate(() => document.fonts.ready)
  return { page, context, touch }
}
const snapshot = (page) =>
  page.evaluate(() => {
    const { project, state, status, revision, clear, receipts } = window.__studio
    return structuredClone({ project, state, status, revision, clear, receipts })
  })
async function step(name, run) {
  await run()
  report.steps.push(name)
  console.log('PASS', name)
}
async function shot(page, name) {
  const path = join(output, name + '.png')
  await page.screenshot({ path })
  report.screenshots.push(path)
}
async function open(page, touch = false) {
  const hit = (locator) => (touch ? locator.tap() : locator.click())
  await hit(page.locator('#file'))
  await hit(page.getByRole('button', { name: /从网页布置房间/ }))
  await page.locator('#cataloguePanel').waitFor()
}
async function sample(page, touch = false) {
  const control = page.locator('#catalogueSample')
  if (touch) await control.tap()
  else await control.click()
  await page.waitForFunction(() =>
    document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
  )
}
async function acceptPreview(page) {
  await page.waitForFunction(() => window.__studio.status === 'preview')
  if (await page.locator('#acknowledge').isVisible()) await page.locator('#acknowledge').check()
  await page.waitForFunction(() => !document.querySelector('#adopt').disabled, null, { timeout: 30000 })
  await page.locator('#adopt').click()
  await page.waitForFunction(() => window.__studio.status === 'idle')
  await page.evaluate(() => window.__studio.ready())
}
async function verifySample(page) {
  const text = await page.locator('#catalogueGroups').innerText()
  assert.match(text, /Willow sofa/)
  assert.match(text, /Cedar loveseat/)
  assert.match(text, /Maple couch/)
  assert.match(text, /缺少可信的宽度/)
  assert.match(text, /价格/)
  const rows = page.locator('.catalogueItem')
  assert.equal(await rows.count(), 3)
  assert.equal(await rows.nth(0).locator('input').isChecked(), true)
  assert.equal(await rows.nth(1).locator('input').isChecked(), true)
  assert.equal(await rows.nth(2).locator('input').isDisabled(), true)
}
try {
  const { page, context } = await pageFor(1440, 900)
  // Opening Files flushes any partial timer period. Compare the paused
  // application before the first import operation to the rejected draft.
  let before
  await step('example reads bundled catalogue and separates incomplete items', async () => {
    await open(page)
    before = await snapshot(page)
    await sample(page)
    await verifySample(page)
    await shot(page, 'catalogue')
  })
  await step('budget groups products and invalid room leaves the published world intact', async () => {
    await page.locator('#catalogueBudget').fill('2000')
    assert.match(await page.locator('#catalogueGroups').innerText(), /超出单件预算/)
    await page.locator('#catalogueWidth').fill('2')
    await page.locator('#cataloguePreview').click()
    assert.ok(await page.locator('#catalogueError').isVisible())
    assert.deepEqual(await snapshot(page), before)
    await page.locator('#catalogueWidth').fill('9')
    await page.locator('#catalogueDepth').fill('7')
    await page.locator('#catalogueGuide').fill('林岚')
    await page.locator('#cataloguePreview').click()
    assert.equal(await page.locator('#sheet').isVisible(), false)
    const preview = await snapshot(page)
    assert.equal(preview.status, 'preview')
    assert.equal(preview.revision, before.revision)
    assert.equal(preview.project.kind, 'script')
    assert.equal(preview.project.script.definition.catalogue.length, 2)
    assert.equal(preview.project.script.definition.characters[0].name, '林岚')
    assert.ok(preview.project.script.definition.catalogue.every((item) => !item.appearance.assetUrl))
    assert.ok(
      preview.project.script.definition.catalogue.every(
        (item) => item.appearance.fitAsset === '/objects/forma-sofa-pbr.glb',
      ),
    )
    await shot(page, 'preview')
    await acceptPreview(page)
    const after = await snapshot(page)
    assert.equal(after.status, 'idle')
    assert.equal(after.project.kind, 'script')
    assert.equal(after.project.script.definition.catalogue.length, 2)
    assert.notEqual(after.revision, before.revision)
  })
  await step('the generated scene keeps stable prices, basket limits and undo', async () => {
    const start = await snapshot(page)
    assert.equal(start.state.basket.length, 0)
    await page.locator('.worldPin[data-instance="i1"]').click()
    await page.getByRole('button', { name: '加入购物篮', exact: true }).click()
    assert.equal((await snapshot(page)).state.basket.length, 1)
    await page.locator('.worldPin[data-instance="i2"]').click()
    await page.getByRole('button', { name: '加入购物篮', exact: true }).click()
    assert.equal((await snapshot(page)).state.basket.length, 1)
    assert.match(await page.locator('#feedback').innerText(), /预算/)
    // Selecting i2 also toggles its declared clicked state, so that
    // successful interaction is the most recent entry in history.
    await page.locator('#undo').click()
    assert.equal((await snapshot(page)).state.basket.length, 1)
    await page.locator('#undo').click()
    assert.equal((await snapshot(page)).state.basket.length, 0)
    await page.locator('#redo').click()
    assert.equal((await snapshot(page)).state.basket.length, 1)
    await shot(page, 'world')
  })
  await step('pasted HTML supports an unpriced item without a model or website request', async () => {
    await open(page)
    await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
    await page.locator('.cataloguePaste summary').click()
    await page
      .locator('#catalogueHtml')
      .fill(fixture.replace('"priceCurrency":"CNY"', '"priceCurrency":"USD"'))
    await page.locator('#catalogueRead').click()
    await page.waitForFunction(() =>
      document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
    )
    const row = page.locator('.catalogueItem').filter({ hasText: 'Willow sofa' })
    assert.equal(await row.locator('input').isEnabled(), true)
    assert.match(await row.innerText(), /价格待核实/)
    assert.match(await row.innerText(), /不能加入购物篮/)
    await page.locator('#cataloguePreview').click()
    const preview = await snapshot(page)
    assert.equal(preview.status, 'preview')
    assert.equal(preview.project.script.definition.catalogue[0].priceFen, undefined)
    await page.locator('#discard').click()
    await page.waitForFunction(() => window.__studio.status === 'idle')
    const persisted = await snapshot(page)
    assert.equal(persisted.state.basket.length, 1)
  })
  if (!fileMode && !live) {
    await step('a delayed replaced request cannot overwrite a new choice', async () => {
      let started
      const requested = new Promise((resolve) => {
        started = resolve
      })
      let release
      const delayed = new Promise((resolve) => {
        release = resolve
      })
      await context.route('**/api/home/read', async (route) => {
        const body = route.request().postDataJSON()
        report.requests.push({ kind: 'fixture', url: body.url })
        started()
        await delayed
        await route.fulfill({ json: { url: body.url, html: fixture } }).catch(() => {})
      })
      await open(page)
      await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
      await page.locator('#catalogueRead').click()
      await requested
      await page.locator('#catalogueUrl').fill('https://second.example.org/catalog')
      await page.locator('#catalogueSample').click()
      await page.waitForFunction(() =>
        document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
      )
      release()
      await page.waitForTimeout(350)
      await verifySample(page)
      assert.equal((await snapshot(page)).status, 'idle')
      await page.locator('#catalogueCancel').click()
      await context.unroute('**/api/home/read')
    })
    await step('canceling an in-flight read keeps the prior application unchanged', async () => {
      const before = await snapshot(page)
      let started
      const requested = new Promise((resolve) => {
        started = resolve
      })
      let release
      const delayed = new Promise((resolve) => {
        release = resolve
      })
      await context.route('**/api/home/read', async (route) => {
        const body = route.request().postDataJSON()
        report.requests.push({ kind: 'fixture', url: body.url })
        started()
        await delayed
        await route.fulfill({ json: { url: body.url, html: fixture } }).catch(() => {})
      })
      await open(page)
      await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
      await page.locator('#catalogueRead').click()
      await requested
      await page.locator('#catalogueCancel').click()
      release()
      await page.waitForTimeout(350)
      assert.equal(await page.locator('#sheet').isVisible(), false)
      assert.deepEqual(await snapshot(page), before)
      await context.unroute('**/api/home/read')
    })
    await step('failed source parsing stays recoverable inside the same panel', async () => {
      await context.route('**/api/home/read', (route) => {
        const body = route.request().postDataJSON()
        report.requests.push({ kind: 'fixture', url: body.url })
        return route.fulfill({ json: { url: body.url, html: '<p>No products</p>' } })
      })
      await open(page)
      await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
      await page.locator('#catalogueRead').click()
      await page.locator('#catalogueError').waitFor()
      assert.match(await page.locator('#catalogueError').innerText(), /没有可识别的沙发商品/)
      await sample(page)
      await verifySample(page)
      await page.locator('#catalogueCancel').click()
      await context.unroute('**/api/home/read')
    })
    await step(
      'selection limit can be changed by touch or keyboard without losing product identity',
      async () => {
        const products = Array.from({ length: 9 }, (_, i) => ({
          '@type': 'Product',
          name: 'Series ' + (i + 1) + ' sofa',
          sku: 'series-' + (i + 1),
          url: 'https://catalog.example.org/products/series-' + (i + 1),
          offers: { '@type': 'Offer', price: '1000', priceCurrency: 'CNY' },
          width: { value: 140, unitCode: 'CMT' },
          depth: { value: 70, unitCode: 'CMT' },
          height: { value: 80, unitCode: 'CMT' },
        }))
        const html =
          '<script type="application/ld+json">' +
          JSON.stringify({ '@type': 'ItemList', itemListElement: products }) +
          '</script>'
        await open(page)
        await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
        await page.locator('.cataloguePaste summary').click()
        await page.locator('#catalogueHtml').fill(html)
        await page.locator('#catalogueRead').click()
        await page.waitForFunction(() =>
          document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
        )
        const first = page
          .locator('.catalogueItem')
          .filter({ hasText: 'Series 1 sofa' })
          .locator('input')
        let ninth = page.locator('.catalogueItem').filter({ hasText: 'Series 9 sofa' }).locator('input')
        assert.equal(await first.isChecked(), true)
        assert.equal(await ninth.isDisabled(), true)
        await first.focus()
        await page.keyboard.press('Space')
        assert.equal(
          await page
            .locator('.catalogueItem')
            .filter({ hasText: 'Series 1 sofa' })
            .locator('input')
            .isChecked(),
          false,
        )
        ninth = page.locator('.catalogueItem').filter({ hasText: 'Series 9 sofa' }).locator('input')
        assert.equal(await ninth.isEnabled(), true)
        await ninth.check()
        assert.match(await page.locator('#catalogueSummary').innerText(), /已选 8 \/ 8/)
        await page.locator('#catalogueCancel').click()
      },
    )
  }
  if (callbackFixture) {
    await step('callback failure keeps the dialog open and preserves the scene', async () => {
      const before = await snapshot(page)
      await page.evaluate(async () => {
        const { openCataloguePanel } = await import('/src/studio/catalogue-panel.ts')
        openCataloguePanel(() => {
          throw Error('模拟预览创建失败')
        })
      })
      await sample(page)
      await page.locator('#cataloguePreview').click()
      assert.equal(await page.locator('#sheet').evaluate((dialog) => dialog.open), true)
      assert.match(await page.locator('#catalogueError').innerText(), /模拟预览创建失败/)
      assert.deepEqual(await snapshot(page), before)
      await page.locator('#catalogueCancel').click()
    })
    await step('a delayed close event cannot dispose a replacement panel', async () => {
      await page.evaluate(async () => {
        const { openCataloguePanel } = await import('/src/studio/catalogue-panel.ts')
        openCataloguePanel(() => {})
        document.querySelector('#sheet').close()
        openCataloguePanel(() => {})
      })
      await page.waitForTimeout(100)
      await sample(page)
      await verifySample(page)
      await page.locator('#catalogueCancel').click()
    })
  }
  if (fileMode) {
    await step('standalone file never performs network access for a URL', async () => {
      await open(page)
      await page.locator('#catalogueUrl').fill('https://catalog.example.org/catalog')
      await page.locator('#catalogueRead').click()
      assert.match(await page.locator('#catalogueError').innerText(), /离线文件不能读取网页/)
      await page.locator('#catalogueCancel').click()
    })
  }
  const mobile = await pageFor(390, 844)
  await step('narrow screen keeps controls and result rows reachable', async () => {
    await open(mobile.page, true)
    await sample(mobile.page, true)
    await verifySample(mobile.page)
    assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth), 390)
    const sheet = await mobile.page.locator('#sheet').boundingBox()
    assert.ok(sheet && sheet.width <= 390)
    await shot(mobile.page, 'mobile')
    const first = mobile.page.locator('.catalogueItem').first().locator('input')
    await first.tap()
    assert.equal(
      await mobile.page.locator('.catalogueItem').first().locator('input').isChecked(),
      false,
    )
    await mobile.page.locator('#catalogueCancel').tap()
  })
  if (live) {
    await step('one approved public product page is read through the local service', async () => {
      await open(page)
      await page.locator('#catalogueUrl').fill(expectedURL)
      await page.locator('#catalogueRead').click()
      await page.waitForFunction(
        () => document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
        null,
        { timeout: 60000 },
      )
      assert.ok(report.requests.some((request) => request.kind === 'live'))
      assert.ok(await page.locator('.catalogueItem').count())
      await shot(page, 'live')
      await page.locator('#cataloguePreview').click()
      await acceptPreview(page)
      const loaded = await snapshot(page)
      assert.ok(loaded.project.script.definition.catalogue.some((item) => item.appearance.fitAsset))
      await shot(page, 'live-in-room')
      const product = loaded.project.script.definition.catalogue[0]
      assert.ok(Number.isSafeInteger(product.priceFen) && product.priceFen > 0)
      await page.locator('.worldPin').first().click()
      await page.getByRole('button', { name: '加入购物篮' }).click()
      assert.equal((await snapshot(page)).state.basket.length, 1)
      const sofa = loaded.state.layout.objects[0]
      await studioBrowser(page).drag(sofa.id, sofa.pose.x - 0.42, sofa.pose.z + 1.06, 'seat')
      const changed = await snapshot(page)
      assert.equal(changed.state.layout.parts.length, 1)
      assert.equal(changed.state.basket.length, 1)
      await shot(page, 'live-detached')
      await page.locator('#undo').click()
      assert.equal((await snapshot(page)).state.layout.parts.length, 0)
      await page.locator('#undo').click()
      assert.equal((await snapshot(page)).state.basket.length, 0)
    })
  }
  assert.deepEqual(report.errors, [])
  report.complete = true
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error)
  throw error
} finally {
  for (const context of contexts) await context.close()
  await browser.close()
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n')
}
