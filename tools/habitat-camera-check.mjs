/** Capture the actual WebGL buffer, without white UI bars or postprocessing.
 * The same drag and wheel events work against the archived Phase 2 player. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { instrumentGL } from './habitat-gpu-check.mjs'
import { measureFile } from './photoreal-ruler.mjs'

const baseline = process.argv.includes('--baseline')
const directory = resolve(process.env.FORMA_CAPTURE_DIR ?? 'test-results/habitat-camera')
const file = resolve('deliverables/Habitat-Phase2/Forma-Habitat.html')
if (baseline) {
  const reference = JSON.parse(
    await readFile('docs/habitat/phase2/verified.json', 'utf8'),
  ).records.find((r) => r.filename === 'Forma-Habitat.html')
  assert.equal(
    createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
    reference.sha256,
  )
}
await mkdir(directory, { recursive: true })
const server = baseline
  ? null
  : await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
const url = baseline
  ? pathToFileURL(file).href
  : 'http://127.0.0.1:' + server.httpServer.address().port + '/habitat.html'
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const summary = { time: new Date().toISOString(), chrome: browser.version(), shots: {}, idle: {} }
const issues = []
async function capture(preset, detail = false) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: detail ? 2 : 1,
    locale: 'zh-CN',
    offline: baseline,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') {
      issues.push(m.text())
      console.error(m.text().slice(0, 1000))
    }
  })
  await instrumentGL(page)
  await page.addInitScript(() => {
    const original = window.requestAnimationFrame.bind(window)
    window.frameRequests = 0
    window.requestAnimationFrame = (callback) => {
      window.frameRequests++
      return original(callback)
    }
  })
  const ready = () =>
    page.waitForFunction(
      () =>
        window.__habitat?.stage.metrics.frames > 0 &&
        !window.__habitat.stage.animated &&
        !window.__habitat.stage.metrics.queued,
    )
  await page.goto(url + '?diagnostics')
  await ready()
  if (preset === 'clean') {
    await page.click('#camera')
    await ready()
  }
  const current = async () => page.evaluate(() => window.__habitat.stage.metrics)
  if (!baseline) assert.equal((await current()).camera, preset)
  const home = async () => {
    await page.click('#home')
    await ready()
  }
  // Preserve the first resolve on a turn as well as its settled counterpart.
  async function frame(dy = 0) {
    return page.evaluate(
      (dy) =>
        new Promise((resolve) => {
          const c = document.querySelector('#scene')
          if (dy)
            c.dispatchEvent(
              new PointerEvent('pointermove', {
                ...window.pointerOrigin,
                clientY: window.pointerOrigin.clientY + dy,
              }),
            )
          else c.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }))
          requestAnimationFrame(() => {
            const { yaw, zoom, metrics } = window.__habitat.stage
            resolve({ yaw, zoom, metrics, image: c.toDataURL('image/png').split(',')[1] })
          })
        }),
      dy,
    )
  }
  async function move(dx, dy, zoom = 1, instant = false) {
    const box = await page.locator('#scene').boundingBox()
    const x = box.x + box.width * 0.47,
      y = box.y + box.height * 0.18
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.evaluate(
      ([x, y, dx, dy, zoom, instant]) => {
        const c = document.querySelector('#scene')
        window.pointerOrigin = {
          pointerType: 'mouse',
          pointerId: 1,
          buttons: 1,
          clientX: x,
          clientY: y,
        }
        if (!instant)
          c.dispatchEvent(
            new PointerEvent('pointermove', {
              ...window.pointerOrigin,
              clientX: x + dx,
              clientY: y + dy,
            }),
          )
        for (let factor = zoom; factor > 1.00001; factor /= Math.exp(0.36)) {
          c.dispatchEvent(
            new WheelEvent('wheel', { deltaY: -Math.min(240, Math.log(factor) / 0.0015) }),
          )
        }
      },
      [x, y, dx, dy, zoom, instant],
    )
    const first = instant ? await frame(dy) : null
    await page.mouse.up()
    await ready()
    return first
  }
  async function save(name, shot) {
    const { image, ...metadata } = shot ?? (await frame())
    const key = preset + '-' + name
    const filename = resolve(directory, key + '.png')
    await writeFile(filename, Buffer.from(image, 'base64'))
    const stats = await measureFile(filename)
    summary.shots[key] = { ...metadata, stats }
    console.log(
      key,
      ...['over', 'd40', 'p5', 'p50', 'p95', 'S50', 'S90', 'darkA', 'darkB', 'hf50', 'flat'].map(
        (k) => k + '=' + stats[k]?.toFixed(2),
      ),
      metadata.metrics.ae,
    )
  }
  if (detail) {
    // Capture the portrait at native 2x, with a fixed camera and browser crop.
    // Never resize or retouch the pixels sent to the ruler.
    await move(-65, -69, 1.7)
    const box = await page.locator('#scene').boundingBox()
    const clip = { x: box.x + 61, y: box.y + 70, width: 250, height: 300 }
    const { yaw, zoom, metrics } = await page.evaluate(() => window.__habitat.stage)
    assert.equal(metrics.dpr, 2)
    await save('face', {
      yaw,
      zoom,
      metrics,
      clip,
      image: (await page.screenshot({ clip })).toString('base64'),
    })
    await context.close()
    return
  }
  const start = await current()
  await save('rain')
  await move(-65, -69, 1.7)
  await save('portrait')
  await home()
  await move(0, 180, 1.62)
  await save('desk')
  const initial = await move(0, -250, 1, true)
  await save('sweep', initial)
  await save('window')
  assert.equal((await current()).shadowUpdates, start.shadowUpdates)
  const { shots } = summary
  const stat = (name) => shots[preset + '-' + name]
  if (!baseline) {
    for (const name of ['rain', 'portrait', 'desk', 'sweep', 'window']) {
      const m = stat(name).metrics
      assert.ok(m.drawCalls > 0 && m.totalCalls === m.drawCalls)
      assert.ok(m.triangles > 10000 && m.dpr === 1)
      assert.equal(m.scatterDraws, Number(preset !== 'clean'))
      if (name !== 'sweep') assert.equal(m.ae.state, preset === 'clean' ? 'off' : 'locked')
    }
    const first = stat('sweep'),
      settled = stat('window')
    if (preset === 'handheld-real') {
      assert.equal(first.metrics.ae.state, 'metering')
      assert.equal(first.metrics.ae.ev, stat('desk').metrics.ae.ev)
      assert.ok(first.metrics.ae.ev > settled.metrics.ae.ev + 0.3)
      assert.ok(first.stats.p50 > settled.stats.p50 + 8)
      assert.ok(stat('rain').stats.d40 < 45 && stat('rain').stats.d40 > 12)
      assert.ok(stat('rain').stats.S50 > 12 && stat('rain').stats.S50 < 30)
      assert.ok(stat('rain').stats.over < 5 && stat('rain').stats.darkB < 2)
    } else assert.deepEqual(first.stats, settled.stats)
    const sample = () =>
      page.evaluate(() => ({
        at: performance.now(),
        requests: window.frameRequests,
        draws: window.draws,
        frames: window.__habitat.stage.metrics.frames,
      }))
    const a = await sample()
    await page.waitForTimeout(1050)
    const b = await sample()
    const idle = {
      ms: b.at - a.at,
      frameRequests: b.requests - a.requests,
      frames: b.frames - a.frames,
      draws: b.draws - a.draws,
    }
    assert.ok(idle.ms >= 1000)
    assert.equal(idle.draws + idle.frameRequests + idle.frames, 0)
    summary.idle[preset] = idle
  }
  await home()
  await page.click('#law')
  await page.click('#test-law')
  await page.click('#accept-law')
  await ready()
  const tile = await page.evaluate(() => window.__habitat.stage.coords['entry/camera'])
  const box = await page.locator('#scene').boundingBox()
  await page.mouse.click(box.x + tile.x, box.y + tile.y)
  await ready()
  assert.equal(await page.evaluate(() => window.__habitat.environment.weather), 1)
  await save('sun')
  await page.click('#skin')
  await ready()
  await save('modern')
  if (!baseline) {
    await page.click('#inspect')
    await ready()
    assert.equal(await page.innerText('#isp'), 'ISP ' + preset)
    const m = await current()
    await page.click('#isp')
    await ready()
    const changed = await current()
    assert.equal(changed.camera, preset === 'clean' ? 'handheld-real' : 'clean')
    assert.equal(changed.shadowUpdates, m.shadowUpdates)
    assert.equal(changed.drawCalls, 1)
    assert.equal(changed.scatterDraws, 0)
    const source = JSON.parse(await page.inputValue('#source'))
    assert.equal(source.meta.camera, changed.camera)
    source.meta.camera = 'cinema'
    await page.fill('#source', JSON.stringify(source, null, 2))
    await page.click('#preview')
    await ready()
    assert.equal((await current()).camera, 'cinema')
    await page.click('#revert')
    await ready()
    assert.equal((await current()).camera, changed.camera)
  }
  await context.close()
}
try {
  for (const preset of baseline ? ['phase2'] : ['clean', 'handheld-real']) {
    await capture(preset)
    await capture(preset, true)
  }
  if (!baseline) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
    })
    const page = await context.newPage()
    page.on('pageerror', (e) => issues.push(e.message))
    await instrumentGL(page, ['EXT_color_buffer_float'])
    await page.goto(url + '?diagnostics')
    await page.waitForFunction(
      () => window.__habitat?.stage.metrics.frames > 0 && !window.__habitat.stage.metrics.queued,
    )
    const fallback = await page.evaluate(() => window.__habitat.stage)
    assert.equal(fallback.lens, false)
    assert.ok(await page.isDisabled('#camera'))
    assert.equal(fallback.metrics.camera, 'clean')
    assert.equal(fallback.metrics.dpr, 2)
    assert.equal(fallback.metrics.ae.state, 'unavailable')
    assert.equal(
      await page.evaluate(() => document.querySelector('#scene').getContext('webgl2').getError()),
      0,
    )
    summary.fallback = fallback.metrics
    await context.close()
  }
  assert.deepEqual(issues, [])
  await writeFile(
    resolve(directory, baseline ? 'baseline.json' : 'camera.json'),
    JSON.stringify(summary, null, 2) + '\n',
  )
} finally {
  await browser.close()
  await server?.close()
}
