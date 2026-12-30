/** Compare the same World IR and S0 facade on real Chrome backends.
 * Start the project's Vite server at 127.0.0.1:5527 before running. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const origin = 'http://127.0.0.1:5527'
const output = resolve('test-results/atelier-backends')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const sha = (input) => createHash('sha256').update(input).digest('hex')
await mkdir(output, { recursive: true })
const report = {
  started: new Date().toISOString(),
  source: git('rev-parse', 'HEAD'),
  workingTreeDirty: Boolean(git('status', '--porcelain')),
  worldSha256: sha(await readFile('examples/habitat/seaside-atelier.world.json')),
  platform: process.platform + '-' + process.arch,
  node: process.version,
  method:
    'Same World IR, S0 widget, desk, camera, lighting, materials, 1280x800, DPR 1. CPU submission time excludes independent GPU completion.',
  scope:
    'Controlled desk and two facades only. The coastal valley GLSL sky and the full application are not included.',
  pages: {},
  errors: [],
}
let browser
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;background:#d8ddd9}canvas{display:block;width:1280px;height:800px}</style>
</head><body><canvas id="comparison"></canvas>
<script type="module" src="/tools/atelier-backends.ts"></script></body></html>`

async function probe(kind) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(90000)
  const result = (report.pages[kind] = {
    requests: { local: 0, external: 0 },
    warnings: [],
    errors: [],
  })
  const fail = (message) => {
    const text = String(message).slice(0, 1200)
    result.errors.push(text)
    report.errors.push(kind + ' ' + text)
  }
  page.on('console', (message) => {
    if (message.type() === 'error') fail('console ' + message.text())
    else if (message.type() === 'warning') result.warnings.push(message.text().slice(0, 1200))
  })
  page.on('pageerror', (error) => fail(error.stack ?? error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) fail(response.status() + ' ' + response.url())
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      result.requests.external++
      fail('external request blocked ' + url.origin + url.pathname)
      return route.abort('blockedbyclient')
    }
    result.requests.local++
    if (url.pathname === '/__atelier_compare__')
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
    return route.continue()
  })
  await page.addInitScript(() => {
    const counts = (window.__bench = { raf: 0, callbacks: 0, glDraws: 0, gpuSubmits: 0 })
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      counts.raf++
      return raf((time) => {
        counts.callbacks++
        callback(time)
      })
    }
    for (const name of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
      'drawRangeElements',
    ]) {
      const original = WebGL2RenderingContext.prototype[name]
      if (!original) continue
      WebGL2RenderingContext.prototype[name] = function (...args) {
        counts.glDraws++
        return original.apply(this, args)
      }
    }
    if (typeof GPUQueue !== 'undefined') {
      const original = GPUQueue.prototype.submit
      GPUQueue.prototype.submit = function (...args) {
        counts.gpuSubmits++
        return original.apply(this, args)
      }
    }
  })
  try {
    await page.goto(origin + '/__atelier_compare__?backend=' + kind)
    await page.waitForFunction(
      () => ['ready', 'error'].includes(window.__atelierBackends?.status),
      null,
      { polling: 100, timeout: 90000 },
    )
    const status = await page.evaluate(() => ({
      status: window.__atelierBackends.status,
      error: window.__atelierBackends.error,
    }))
    if (status.status !== 'ready') throw Error(status.error ?? 'Backend did not initialize')
    result.measurements = await page.evaluate(() => window.__atelierBackends.result)
    assert.equal(result.measurements.backend.actual, kind === 'webgpu' ? 'WebGPU' : 'WebGL2')
    assert.equal(result.measurements.materialStatus.phase, 'ready')
    assert.equal(result.measurements.assembly.ai, null)
    assert.equal(result.measurements.worldId, 'seaside-atelier')
    assert.equal(result.measurements.config.length, 2)
    assert.ok(result.measurements.materialsOnMeshes.maps > 0, 'Matsynth maps were not bound')
    const image = await page.locator('#comparison').screenshot({ path: join(output, kind + '.png') })
    result.screenshot = { bytes: image.length, sha256: sha(image) }
    // Screenshot and polling happen before the timed interval.
    const before = await page.evaluate(() => window.__atelierBackends.idle())
    await page.waitForTimeout(1100)
    const after = await page.evaluate(() => window.__atelierBackends.idle())
    result.idle = Object.fromEntries(Object.keys(before).map((key) => [key, after[key] - before[key]]))
    result.idle.windowMs = 1100
    assert.equal(result.idle.frames, 0, 'application rendered during idle interval')
    if (kind === 'webgpu') {
      result.publicStop = await page.evaluate(() => window.__atelierBackends.stopPublicLoop())
      assert.equal(result.publicStop.callback, null)
      const stoppedBefore = await page.evaluate(() => window.__atelierBackends.idle())
      await page.waitForTimeout(1100)
      const stoppedAfter = await page.evaluate(() => window.__atelierBackends.idle())
      result.publicStop.idle = Object.fromEntries(
        Object.keys(stoppedBefore).map((key) => [key, stoppedAfter[key] - stoppedBefore[key]]),
      )
      result.publicStop.idle.windowMs = 1100
    }
    result.disposal = await page.evaluate(() => window.__atelierBackends.dispose())
    assert.equal(result.disposal.rootChildren, 0)
    assert.equal(result.disposal.disposed, true)
    assert.equal(result.requests.external, 0)
    assert.deepEqual(result.errors, [])
  } catch (error) {
    await page.screenshot({ path: join(output, kind + '-failure.png') }).catch(() => {})
    result.failure = String(error?.stack ?? error)
    report.errors.push(kind + ' ' + result.failure)
    throw error
  } finally {
    await page.close()
  }
}

async function compareImages() {
  const images = await Promise.all(
    ['webgl2', 'webgpu'].map(async (name) =>
      (await readFile(join(output, name + '.png'))).toString('base64'),
    ),
  )
  const page = await browser.newPage()
  try {
    const result = await page.evaluate(async ([left, right]) => {
      async function pixels(base64) {
        const image = new Image()
        image.src = 'data:image/png;base64,' + base64
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d', { willReadFrequently: true })
        context.drawImage(image, 0, 0)
        return { canvas, context, data: context.getImageData(0, 0, canvas.width, canvas.height).data }
      }
      const a = await pixels(left),
        b = await pixels(right)
      if (a.canvas.width !== b.canvas.width || a.canvas.height !== b.canvas.height)
        throw Error('Screenshot dimensions differ')
      const w = a.canvas.width,
        h = a.canvas.height
      const diff = a.context.createImageData(w, h)
      const sum = [0, 0, 0],
        sumA = [0, 0, 0],
        sumB = [0, 0, 0],
        sqA = [0, 0, 0],
        sqB = [0, 0, 0]
      const regions = {
        full: { rect: [0, 0, w, h], sum: [0, 0, 0], lumaOver3: 0 },
        facade: { rect: [245, 220, 1015, 625], sum: [0, 0, 0], lumaOver3: 0 },
      }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const at = (y * w + x) * 4
          const delta = [0, 1, 2].map((c) => Math.abs(a.data[at + c] - b.data[at + c]))
          for (let c = 0; c < 3; c++) {
            const av = a.data[at + c],
              bv = b.data[at + c]
            sum[c] += delta[c]
            sumA[c] += av
            sumB[c] += bv
            sqA[c] += av * av
            sqB[c] += bv * bv
            diff.data[at + c] = Math.min(255, delta[c] * 4)
          }
          diff.data[at + 3] = 255
          const lumaOver3 = Math.round(delta[0] * 0.299 + delta[1] * 0.587 + delta[2] * 0.114) > 3
          for (const region of Object.values(regions)) {
            const [x0, y0, x1, y1] = region.rect
            if (x < x0 || x >= x1 || y < y0 || y >= y1) continue
            for (let c = 0; c < 3; c++) region.sum[c] += delta[c]
            if (lumaOver3) region.lumaOver3++
          }
        }
      const count = w * h
      const stddev = (sums, squares) =>
        sums.map((v, c) => Math.sqrt(Math.max(0, squares[c] / count - (v / count) ** 2)))
      const stats = Object.fromEntries(
        Object.entries(regions).map(([key, region]) => {
          const [x0, y0, x1, y1] = region.rect,
            n = (x1 - x0) * (y1 - y0)
          const meanRgb = region.sum.map((v) => v / n)
          return [
            key,
            {
              rect: region.rect,
              meanAbsoluteErrorRgb: meanRgb,
              meanAbsoluteError: meanRgb.reduce((a, b) => a + b, 0) / 3,
              lumaOver3Fraction: region.lumaOver3 / n,
            },
          ]
        }),
      )
      a.context.putImageData(diff, 0, 0)
      return {
        pixels: [w, h],
        regions: stats,
        webglStddevRgb: stddev(sumA, sqA),
        webgpuStddevRgb: stddev(sumB, sqB),
        note: 'The x4 difference image amplifies differences fourfold. Fixed facade crop is in screen pixels. This is an image comparison, not a perceptual quality score.',
        image: a.canvas.toDataURL('image/png').split(',')[1],
      }
    }, images)
    await writeFile(join(output, 'difference-x4.png'), Buffer.from(result.image, 'base64'))
    delete result.image
    return result
  } finally {
    await page.close()
  }
}
try {
  browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-webgpu', '--mute-audio'],
  })
  report.chrome = browser.version()
  await probe('webgl2')
  await probe('webgpu')
  const left = report.pages.webgl2.measurements
  const right = report.pages.webgpu.measurements
  assert.deepEqual(left.config, right.config, 'World IR lowered into different widget configs')
  assert.deepEqual(left.camera, right.camera, 'camera changed')
  assert.deepEqual(left.viewport, right.viewport, 'viewport changed')
  assert.deepEqual(left.light, right.light, 'lighting changed')
  assert.deepEqual(left.parts, right.parts, 'widget geometry or part identities differ')
  report.imageDifference = await compareImages()
  assert.ok(
    report.imageDifference.webglStddevRgb.some((v) => v > 5),
    'WebGL screenshot appears blank',
  )
  assert.ok(
    report.imageDifference.webgpuStddevRgb.some((v) => v > 5),
    'WebGPU screenshot appears blank',
  )
  report.outcome = 'passed'
  console.log(
    JSON.stringify(
      {
        output,
        chrome: report.chrome,
        webgl: {
          backend: left.backend,
          cpu: left.cpuSubmissionMs,
          render: left.renderInfo,
          idle: report.pages.webgl2.idle,
        },
        webgpu: {
          backend: right.backend,
          cpu: right.cpuSubmissionMs,
          render: right.renderInfo,
          idle: report.pages.webgpu.idle,
        },
        imageDifference: report.imageDifference,
      },
      null,
      2,
    ),
  )
} catch (error) {
  report.outcome = 'failed'
  report.failure = String(error?.stack ?? error)
  console.error(report.failure)
  process.exitCode = 1
} finally {
  report.finished = new Date().toISOString()
  await browser?.close()
  await writeFile(join(output, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
}
