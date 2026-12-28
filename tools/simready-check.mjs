/** After build: exercise the static site and an exported file in installed Chrome.
 * --online additionally loads two real HF previews. No USD or texture requests. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'

const online = process.argv.includes('--online')
const output = resolve('.local/simready-check')
await mkdir(output, { recursive: true })
const file = resolve(output, 'export.html')
await writeFile(
  file,
  execFileSync(process.execPath, ['tools/habitat.mjs', 'pack', 'examples/habitat/hello-world.json'], {
    maxBuffer: 40_000_000,
  }),
)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const site = await servePages()
const report = { chrome: browser.version(), previews: [], offlineRequests: 0 }
const kettle = 'asset://nvidia-simready/appliance_kettle_electric_a01@1'
try {
  for (const offline of [false, true]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      locale: 'zh-CN',
      offline,
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const page = await context.newPage()
    const errors = [],
      external = []
    context.on('request', (r) => {
      if (!/^https?:/.test(r.url())) return
      if (offline) report.offlineRequests++
      if (!r.url().startsWith(site.url)) external.push(new URL(r.url()).pathname)
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text().slice(0, 300))
    })
    await page.goto(offline ? pathToFileURL(file).href : site.url + 'habitat.html#assets')
    if (offline) await page.click('#assets-open')
    else {
      await page.waitForSelector('#asset-install')
      assert.deepEqual(await page.locator('#asset-source option').allTextContents(), [
        '全部',
        'Forma 公共库',
        'NVIDIA SimReady',
        '我的本地库',
      ])
    }
    const capture = (label) => page.screenshot({ path: resolve(output, label + '.png'), scale: 'css' })
    async function preview() {
      await page.getByRole('button', { name: '联网预览' }).click()
      const img = page.locator('.hub-external-media img')
      await img.waitFor({ timeout: 35_000 })
      report.previews.push(
        await img.evaluate((i) => ({
          src: i.getAttribute('src'),
          width: i.naturalWidth,
          height: i.naturalHeight,
        })),
      )
    }
    await page.selectOption('#asset-source', 'nvidia-simready')
    const cards = page.locator('.hub-card')
    const range = page.locator('.hub-connections')
    assert.equal(await cards.count(), 24)
    assert.match(await range.innerText(), /^1–24 \/ [\d,]+ 项$/)
    await page.getByLabel('下一页').click()
    assert.match(await range.innerText(), /^25–48/)
    await page.getByLabel('上一页').click()
    await page.locator('[data-uri="asset://nvidia-simready/accessory_eyeglasses_a01@1"]').click()
    assert.deepEqual(external, [])
    if (!offline && online) await preview()
    if (!offline) await capture('browse')
    const beforeSearch = external.length
    await page.selectOption('#asset-category', 'kitchen')
    await page.fill('#asset-search', 'kettle')
    const uri = page.locator('.hub-detail code').first()
    assert.equal(await uri.textContent(), kettle)
    assert.equal(await page.locator('#asset-install').count(), 0)
    assert.equal(external.length, beforeSearch)
    const command = 'node tools/habitat.mjs assets fetch ' + kettle
    assert.equal(await page.locator('.hub-command').textContent(), command)
    if (offline) {
      assert.equal(
        await page.locator('.hub-external-media button, .hub-link, .asset-hub img').count(),
        0,
      )
      await capture('offline')
    } else {
      if (online) await preview()
      await capture('search')
      for (const [name, value] of [
        ['复制 URI', kettle],
        ['复制拉取命令', command],
      ]) {
        await page.getByRole('button', { name }).click()
        await page.getByText('已复制' + name.slice(2), { exact: true }).waitFor()
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), value)
      }
      assert.ok(
        (await page.locator('.hub-link').getAttribute('href')).endsWith(
          '/tree/main/appliance_kettle_electric_a01',
        ),
      )
    }
    await page.fill('#asset-search', '电水壶')
    assert.equal(await cards.count(), 1)
    assert.equal(await uri.textContent(), kettle)
    if (!offline) {
      await page.setViewportSize({ width: 390, height: 844 })
      await capture('phone')
      assert.ok(
        await page
          .locator('.hub-remote-actions button')
          .evaluateAll(
            (buttons) => buttons.length === 2 && buttons.every((b) => b.scrollWidth <= b.clientWidth),
          ),
      )
      assert.ok(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    await page.fill('#asset-search', 'unknown_missing_asset_123')
    assert.equal(await cards.count(), 0)
    assert.equal(await page.locator('.hub-command').count(), 0)
    assert.ok(external.every((p) => !/\.usd[ac]?$|\/Textures\/|\/payloads\//i.test(p)))
    assert.deepEqual(errors, [])
    await context.close()
  }
  assert.equal(report.offlineRequests, 0)
  assert.deepEqual(site.errors, [])
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await site.close()
}
