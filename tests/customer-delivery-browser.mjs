/** Run after npm run build. Real Chrome, isolated ephemeral static server, no model calls. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from '../tools/pages-static.mjs'
import { waitForHabitat } from '../tools/habitat-gpu-check.mjs'

const output = resolve('test-results/customer-delivery')
await mkdir(output, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const result = { viewerHttp: 0, authorHttp: 0, viewerStorage: [], errors: [] }
try {
  const author = await browser.newPage({
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
  })
  author.setDefaultTimeout(90000)
  author.on('pageerror', (e) => result.errors.push('online: ' + e.message))
  await author.goto(site.url + 'habitat.html?diagnostics#seaside-residence')
  await author.waitForFunction(
    () =>
      window.__habitat?.spec?.meta.id === 'seaside-residence' &&
      window.__habitat?.stage?.metrics?.frames,
  )
  await waitForHabitat(author)
  // Author opens the actual model door before delivery; closed geometry is not traversable.
  await author.click('#atelier-open')
  await author.locator('#atelier-door_angle').press('End')
  assert.equal(
    await author.evaluate(() => window.__habitat.spec.widgets[0].config.values.door_angle),
    90,
  )
  await author.click('#atelier-close')
  const save = async (selector, file) => {
    await author.click('#export')
    const [download] = await Promise.all([author.waitForEvent('download'), author.click(selector)])
    await download.saveAs(file)
  }
  const viewerFile = resolve(output, 'customer.html')
  const authorFile = resolve(output, 'author.html')
  await save('#share-customer', viewerFile)
  await save('#share-download', authorFile)
  await author.close()
  const openOffline = async (file, name) => {
    const context = await browser.newContext({ offline: true, viewport: { width: 1440, height: 900 } })
    if (name === 'viewer')
      await context.addInitScript(() => {
        window.__customerStorage = []
        const get = Storage.prototype.getItem,
          set = Storage.prototype.setItem,
          open = IDBFactory.prototype.open
        Storage.prototype.getItem = function (key) {
          window.__customerStorage.push('get:' + key)
          return get.call(this, key)
        }
        Storage.prototype.setItem = function (key, val) {
          window.__customerStorage.push('set:' + key)
          return set.call(this, key, val)
        }
        IDBFactory.prototype.open = function (...args) {
          window.__customerStorage.push('idb:' + args[0])
          return open.apply(this, args)
        }
      })
    const page = await context.newPage()
    page.setDefaultTimeout(90000)
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) result[name + 'Http']++
    })
    page.on('pageerror', (err) => result.errors.push(name + ': ' + err.message))
    await page.goto(pathToFileURL(file).href + '?diagnostics')
    await page.waitForFunction(
      () =>
        window.__habitat?.spec?.meta.id === 'seaside-residence' &&
        window.__habitat?.stage?.metrics?.frames,
    )
    await waitForHabitat(page)
    return { page, context }
  }
  const { page: viewer, context: vc } = await openOffline(viewerFile, 'viewer')
  assert.equal(await viewer.locator('meta[name="forma-delivery"]').getAttribute('content'), 'viewer/1')
  for (const id of ['export', 'inspect', 'undo', 'atelier-open', 'assembly-tray'])
    assert.equal(await viewer.locator('#' + id).isVisible(), false, id + ' visible in viewer')
  const before = await viewer.evaluate(() => window.__habitat.revision)
  await viewer.click('.interior-visit-button')
  assert.equal(await viewer.locator('#room').getAttribute('data-interior-visit'), '')
  await viewer.screenshot({ path: resolve(output, 'interior.png') })
  await viewer.click('.interior-visit-button')
  assert.equal(await viewer.locator('#room').getAttribute('data-interior-visit'), null)
  assert.equal(await viewer.evaluate(() => window.__habitat.revision), before)
  result.viewerStorage = await viewer.evaluate(() => window.__customerStorage)
  assert.deepEqual(result.viewerStorage, [], 'viewer touched local private storage')
  await viewer.click('[data-atelier-view="desk"]')
  await viewer.screenshot({ path: resolve(output, 'viewer.png') })
  await viewer.evaluate(() => {
    document.querySelector('#assembly-back').click()
    document.querySelector('#export').click()
  })
  assert.equal(
    await viewer.evaluate(() => window.__habitat.revision),
    before,
    'hidden controls mutated session',
  )
  assert.equal(
    await viewer.locator('#sheet').evaluate((d) => d.open),
    false,
    'viewer opened author export',
  )
  await vc.close()
  const mobile = await browser.newPage({
    offline: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  mobile.setDefaultTimeout(90000)
  mobile.on('request', (req) => {
    if (/^https?:/.test(req.url())) result.viewerHttp++
  })
  mobile.on('pageerror', (err) => result.errors.push('mobile: ' + err.message))
  await mobile.goto(pathToFileURL(viewerFile).href + '?diagnostics')
  await mobile.waitForFunction(() => window.__habitat?.stage?.metrics?.frames)
  await waitForHabitat(mobile)
  await mobile.locator('.interior-visit-button').tap()
  assert.equal(await mobile.locator('#room').getAttribute('data-interior-visit'), '')
  assert.equal(await mobile.locator('#outdoor').isVisible(), false)
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await mobile.locator('.interior-visit-button').tap()
  await mobile.close()
  const { page: edit, context: ec } = await openOffline(authorFile, 'author')
  assert.equal(await edit.locator('meta[name="forma-delivery"]').count(), 0)
  await edit.click('#atelier-open')
  const rev = await edit.evaluate(() => window.__habitat.revision)
  await edit.locator('#atelier-width').press('Home')
  assert.ok((await edit.evaluate(() => window.__habitat.revision)) > rev, 'author unable to edit')
  await ec.close()
  assert.equal(result.viewerHttp, 0)
  assert.equal(result.authorHttp, 0)
  assert.deepEqual(result.errors, [])
  console.log(JSON.stringify({ outcome: 'passed', ...result, output }, null, 2))
} finally {
  await browser.close()
  await site.close()
}
