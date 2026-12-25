/** Read-only verification of existing Habitat single-file exports. */
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { waitForHabitat as ready, instrumentGL, checkLighting } from './habitat-gpu-check.mjs'

const devices = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  {
    name: 'mobile',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  },
]
const state = (page) => page.evaluate(() => window.__habitat)
const click = (page, id) => page.locator('#' + id).click()

/** Each item is independently opened offline. No output files are written. */
export async function verifyOffline(browser, directory) {
  const items = []
  for (const file of ['With-Rule.html', 'Sprint-Board.html']) {
    for (const device of devices) {
      const item = {
        file,
        device: device.name,
        viewport: device.viewport,
        requestedDpr: device.deviceScaleFactor,
        checks: [],
        httpRequests: 0,
        modelRequests: 0,
        scriptErrors: 0,
      }
      items.push(item)
      const context = await browser.newContext({
        ...device,
        locale: 'zh-CN',
        offline: true,
        acceptDownloads: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      page.on('pageerror', () => item.scriptErrors++)
      page.on('console', (message) => {
        if (message.type() === 'error') item.scriptErrors++
      })
      context.on('request', (request) => {
        const url = new URL(request.url())
        if (url.protocol === 'http:' || url.protocol === 'https:') item.httpRequests++
        if (url.pathname.startsWith('/api/')) item.modelRequests++
      })
      await context.route(/^https?:/, (route) => route.abort())
      await instrumentGL(page)
      await page.addInitScript(() => {
        // Count WebGL handles, not an estimated VRAM total. Weak sets do
        // not pin deleted or unreachable allocations during the probe.
        window.liveGL = {}
        const proto = WebGL2RenderingContext.prototype
        for (const key of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer']) {
          const live = new WeakSet()
          const create = proto['create' + key],
            remove = proto['delete' + key]
          window.liveGL[key] = 0
          proto['create' + key] = function (...args) {
            const handle = create.apply(this, args)
            if (handle) {
              live.add(handle)
              window.liveGL[key]++
            }
            return handle
          }
          proto['delete' + key] = function (handle) {
            if (live.delete(handle)) window.liveGL[key]--
            return remove.call(this, handle)
          }
        }
        window.frameRequests = 0
        const original = window.requestAnimationFrame.bind(window)
        window.requestAnimationFrame = (callback) => {
          window.frameRequests++
          return original(callback)
        }
      })
      const check = async (name, run) => {
        try {
          const details = await run()
          item.checks.push({ name, passed: true, ...(details === undefined ? {} : { details }) })
        } catch (error) {
          // Avoid leaking local paths or user data through the returned receipt.
          const message = String(error?.message ?? error)
            .replace(/file:\/\/[^\s)\]]+/g, '[file]')
            .replace(/(?:\/[^\s:()[\]]+){2,}/g, '[path]')
            .slice(0, 500)
          item.checks.push({ name, passed: false, error: error?.name ?? 'Error', message })
        }
      }
      try {
        await check('open', async () => {
          await page.goto(pathToFileURL(join(resolve(directory), file)).href + '?diagnostics')
          await ready(page)
          const s = await state(page)
          assert.equal(s.status, 'idle')
          const personal = file === 'With-Rule.html'
          assert.equal(s.spec.meta.id, personal ? 'personal-study' : 'sprint-board')
          assert.equal(s.facts.spent, personal ? 11400 : 25)
          const m = s.stage.metrics
          assert.equal(m.dpr, Math.min(2, device.deviceScaleFactor))
          assert.equal(m.camera, 'handheld-real')
          assert.equal(m.ae.state, 'locked')
          assert.equal(s.bill.calls, 0)
          return {
            domain: s.spec.meta.id,
            skin: s.stage.skin,
            spent: s.facts.spent,
            drawCalls: m.sceneCalls,
            lastFrameCalls: m.totalCalls,
            triangles: m.sceneTriangles,
            camera: m.camera,
            ae: m.ae,
            dpr: m.dpr,
            pixels: m.pixels,
          }
        })
        if (!item.checks[0].passed) continue
        await check('texture-uploads', async () => {
          const lighting = await checkLighting(page)
          const uploads = await page.evaluate(() => window.uploads)
          const format = { ASTC: 0x93b0, BC7: 0x8e8c, ETC2: 0x9278, RGBA8: 0x1908 }[lighting.format]
          const levels = Array.from({ length: 12 }, (_, level) => {
            const width = 2048 >> level
            const bytes = lighting.format === 'RGBA8' ? width ** 2 * 4 : Math.ceil(width / 4) ** 2 * 16
            const upload = uploads.find(
              (u) =>
                u.level === level &&
                u.width === width &&
                u.bytes === bytes &&
                (u.format === format || (lighting.format === 'RGBA8' && u.format === 0x8058)),
            )
            assert.ok(upload, 'missing texture mip level ' + level)
            return { level, width, bytes: upload.bytes }
          })
          assert.equal(
            levels.reduce((sum, u) => sum + u.bytes, 0),
            lighting.uploadBytesPerMap,
          )
          return {
            format: lighting.format,
            levels,
            uploadBytesPerMap: lighting.uploadBytesPerMap,
            supported: lighting.supported,
          }
        })
        await check('idle', async () => {
          await ready(page)
          const sample = () =>
            page.evaluate(() => ({
              at: performance.now(),
              draws: window.draws,
              frames: window.__habitat.stage.metrics.frames,
              requests: window.frameRequests,
            }))
          const a = await sample()
          await page.waitForTimeout(1100)
          const b = await sample()
          const details = {
            ms: b.at - a.at,
            draws: b.draws - a.draws,
            frames: b.frames - a.frames,
            frameRequests: b.requests - a.requests,
          }
          assert.ok(details.ms >= 1000)
          assert.equal(details.draws, 0)
          assert.equal(details.frames, 0)
          assert.equal(details.frameRequests, 0)
          return details
        })
        await check('export-estimate', async () => {
          if (await page.isHidden('#inspector')) await click(page, 'inspect')
          await page.waitForSelector('#estimate[data-bytes]')
          const estimate = Number(await page.getAttribute('#estimate', 'data-bytes'))
          const [download] = await Promise.all([page.waitForEvent('download'), click(page, 'pack')])
          const stream = await download.createReadStream()
          let bytes = 0
          for await (const chunk of stream) bytes += chunk.length
          assert.equal(bytes, estimate)
          await click(page, 'hide')
          await ready(page)
          const width = await page.locator('#scene').evaluate((c) => c.clientWidth)
          assert.equal(width, device.viewport.width)
          return { estimate, bytes, restoredWidth: width }
        })
        await check('primary-item-and-undo', async () => {
          await ready(page)
          const before = await state(page)
          const entry = before.spec.ledger.find(
            (r) => r.id === (file === 'With-Rule.html' ? 'camera' : 'report'),
          )
          assert.ok(entry)
          const point = before.stage.coords['entry/' + entry.id]
          assert.ok(point?.visible)
          const box = await page.locator('#scene').boundingBox()
          assert.ok(box)
          if (device.hasTouch) await page.touchscreen.tap(box.x + point.x, box.y + point.y)
          else await page.mouse.click(box.x + point.x, box.y + point.y)
          await ready(page)
          const changed = await state(page)
          assert.equal(changed.spec.ledger.find((r) => r.id === entry.id).included, !entry.included)
          assert.equal(changed.facts.spent, file === 'With-Rule.html' ? 4600 : 17)
          assert.equal(changed.environment.weather, 1)
          if (file === 'With-Rule.html') assert.equal(changed.environment.fruitCount, 1)
          await click(page, 'undo')
          await ready(page)
          assert.deepEqual((await state(page)).archive, before.archive)
          assert.deepEqual((await state(page)).workspace, before.workspace)
          return {
            input: device.hasTouch ? 'touch' : 'click',
            before: before.facts.spent,
            after: changed.facts.spent,
            environment: changed.environment,
          }
        })
        await check('camera-and-skin', async () => {
          const before = await state(page)
          await click(page, 'camera')
          await ready(page)
          const camera = await state(page)
          assert.notEqual(camera.stage.metrics.camera, before.stage.metrics.camera)
          await click(page, 'undo')
          await ready(page)
          assert.deepEqual((await state(page)).archive, before.archive)
          assert.deepEqual((await state(page)).workspace, before.workspace)
          await click(page, 'skin')
          await ready(page)
          const skin = await state(page)
          assert.notEqual(skin.stage.skin, before.stage.skin)
          assert.deepEqual(skin.archive, before.archive)
          assert.deepEqual(skin.workspace, before.workspace)
          return { camera: camera.stage.metrics.camera, skin: skin.stage.skin }
        })
        await check('skin-round-trips', async () => {
          const history = []
          for (let i = 0; i < 6; i++) {
            await click(page, 'skin')
            await ready(page)
            const sample = await page.evaluate(() => ({
              skin: window.__habitat.stage.skin,
              ...window.liveGL,
              error: document.querySelector('#scene').getContext('webgl2').getError(),
            }))
            assert.equal(sample.error, 0)
            history.push(sample)
          }
          // Both skins are warm by the second round trip. Compare like for like.
          assert.deepEqual(history.slice(2, 4), history.slice(4))
          return history
        })
        await check('domain-switch', async () => {
          const before = await state(page)
          const task = before.spec.tasks[0]
          assert.ok(task, 'no task available for switch and restore')
          await click(page, device.hasTouch ? 'toggle-view' : 'table')
          await page.locator('#tasks-table tbody tr').first().locator('input[type=checkbox]').click()
          const edited = await state(page)
          assert.equal(edited.spec.tasks.find((t) => t.id === task.id).done, !task.done)
          await click(page, 'enter')
          await click(page, 'choose-domain')
          await page
            .locator('.domain-list button')
            .nth(before.domain === 0 ? 1 : 0)
            .click()
          await ready(page)
          assert.notEqual((await state(page)).domain, before.domain)
          await click(page, 'choose-domain')
          await page.locator('.domain-list button').nth(before.domain).click()
          await ready(page)
          const after = await state(page)
          assert.equal(after.domain, before.domain)
          assert.deepEqual(after.archive, edited.archive)
          assert.deepEqual(after.workspace, edited.workspace)
          await click(page, 'undo')
          await ready(page)
          assert.deepEqual((await state(page)).archive, before.archive)
          assert.deepEqual((await state(page)).workspace, before.workspace)
        })
      } finally {
        await check('offline-and-script-errors', async () => {
          assert.equal(item.httpRequests, 0)
          assert.equal(item.modelRequests, 0)
          assert.equal(item.scriptErrors, 0)
          return {
            httpRequests: item.httpRequests,
            modelRequests: item.modelRequests,
            scriptErrors: item.scriptErrors,
          }
        })
        await context.close()
      }
    }
  }
  return {
    browser: browser.version(),
    items,
    passed: items.every((item) => item.checks.every((check) => check.passed)),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  try {
    const report = await verifyOffline(browser, process.argv[2] ?? 'test-results/habitat-tables')
    console.log(JSON.stringify(report, null, 2))
    if (!report.passed) process.exitCode = 1
  } finally {
    await browser.close()
  }
}
