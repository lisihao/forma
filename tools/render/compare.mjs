/** Compare two trusted, locally exported Forma compact HTMLs. No pixel edits,
 * camera overrides in the old player, model substitutions or network loads.
 * The emitted shot is also the input to tools/render/lumen.ts. */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { Vector3, MathUtils } from 'three'
import { instrumentGL, instrumentLifetime } from '../habitat-gpu-check.mjs'

const [, , before, after, output, x = '0', y = '0'] = process.argv
assert.ok(before && after && output, 'compare.mjs before.html after.html outputDirectory [dragX dragY]')
await mkdir(output, { recursive: true })
const b = await chromium.launch({ channel: 'chrome' })
const issues = []
const measurements = []
const xyz = (point) => new Vector3(...point)
try {
  let camera, design
  for (const [name, file] of [
    ['before', before],
    ['after', after],
  ]) {
    const p = await b.newPage({ viewport: { width: 1800, height: 1320 }, offline: true })
    await instrumentGL(p)
    await instrumentLifetime(p)
    p.on('pageerror', (e) => issues.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) issues.push(r.url())
    })
    p.on('console', (m) => {
      if (m.type() === 'error') issues.push(m.text())
    })
    const url = pathToFileURL(file)
    url.search = 'diagnostics'
    if (camera) url.hash = 'camera=' + [...camera.position, ...camera.target].join(',')
    await p.goto(url.href)
    const state = () => p.evaluate(() => window.__assemblyView)
    const settle = async () => {
      await p.waitForTimeout(180)
      await p.waitForFunction(
        () =>
          window.__assemblyView?.metrics.frames > 0 &&
          document.body.dataset.material === 'ready' &&
          !window.__assemblyView.metrics.queued,
      )
    }
    await settle()
    const config = await p.evaluate(
      () => JSON.parse(document.querySelector('#assembly').textContent).config,
    )
    // Imported local instances mint a fresh template stamp per installation.
    // The complete authored design, progress, placement and parameters must agree.
    const { template: _stamp, ...actual } = config
    if (!camera) {
      design = actual
      const home = xyz((await state()).position)
      await p.click('[data-view=front]')
      await settle()
      const front = xyz((await state()).position)
      // fa96a97 publishes the eye only. Intersect its two known preset rays
      // to recover the shared centre without patching or rebuilding that HTML.
      const ray = (a, e) =>
        new Vector3().setFromSphericalCoords(1, Math.PI / 2 - e, a + MathUtils.degToRad(config.angle))
      const u = ray(0.58, 0.29),
        v = ray(0, 0.035),
        dot = u.dot(v)
      const delta = home.clone().sub(front)
      const d = (delta.dot(u) - dot * delta.dot(v)) / (1 - dot * dot)
      const target = home.addScaledVector(u, -d)
      await p.click('[data-view=home]')
      await settle()
      await p.mouse.move(830, 630)
      await p.mouse.down()
      await p.mouse.move(830 + Number(x), 630 + Number(y), { steps: 10 })
      await p.mouse.up()
      await p.mouse.move(1, 1)
      await settle()
      camera = { position: (await state()).position, target: target.toArray(), fov: 42 }
      await writeFile(
        join(output, 'shot.json'),
        JSON.stringify({ width: 1800, height: 1200, camera }, null, 2),
      )
    } else {
      assert.deepEqual(actual, design)
      const view = await state()
      assert.ok(xyz(view.position).distanceTo(xyz(camera.position)) < 1e-7)
      assert.ok(xyz(view.target).distanceTo(xyz(camera.target)) < 1e-7)
      assert.equal(view.fov, camera.fov)
      assert.ok(view.ibl)
    }
    const canvas = p.locator('canvas')
    const box = await canvas.boundingBox()
    assert.deepEqual([box.width, box.height], [1800, 1200])
    await canvas.screenshot({
      path: join(output, name + '.png'),
      style: '.zoom{display:none!important}',
    })
    const frame = await state()
    const sample = () =>
      p.evaluate(() => [window.frameRequests, window.draws, window.__assemblyView.metrics.frames])
    const start = await sample()
    await p.waitForTimeout(1100)
    const idle = (await sample()).map((v, i) => v - start[i])
    const handles = await p.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      return window.liveGL
    })
    assert.deepEqual(idle, [0, 0, 0])
    assert.equal(Object.keys(handles).length, 10)
    assert.ok(Object.values(handles).every((n) => n === 0))
    measurements.push({ name, frame, idle, handles })
    await p.close()
  }
  assert.deepEqual(issues, [])
  await writeFile(
    join(output, 'pair.json'),
    JSON.stringify({ browser: b.version(), camera, measurements, issues }, null, 2),
  )
  console.log('Same design and camera, offline, idle and released:', output)
} finally {
  await b.close()
}
