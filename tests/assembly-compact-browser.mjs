/** Pass at least two exported compact assemblies. No server, network or GPU mocks. */
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime } from '../tools/habitat-gpu-check.mjs'
const files = process.argv.slice(2)
assert.ok(new Set(files).size >= 2, 'Pass two distinct compact HTML files')
const b = await chromium.launch({ channel: 'chrome' })
try {
  const geometries = new Set()
  for (const file of files)
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const p = await b.newPage({ viewport, offline: true, hasTouch: viewport.width < 500 })
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      p.on('request', (r) => {
        if (/^https?:/.test(r.url())) errors.push(r.url())
      })
      await instrumentGL(p)
      await instrumentLifetime(p)
      const state = () => p.evaluate(() => window.__assemblyView)
      const from = Date.now()
      await p.goto(pathToFileURL(file).href + '?diagnostics')
      await p.waitForFunction(() => window.__assemblyView?.metrics.frames > 0)
      const first = Date.now() - from
      await p.waitForFunction(
        () => document.body.dataset.material === 'ready' && !window.__assemblyView.metrics.queued,
      )
      const original = await state()
      assert.ok(original.asset.triangles > 0)
      geometries.add(original.asset.triangles)
      for (const side of ['front', 'back', 'side', 'top', 'home', 'in', 'out']) {
        const before = await state()
        await p.click('[data-view="' + side + '"]')
        await p.waitForFunction(
          (n) => window.__assemblyView.metrics.frames > n && !window.__assemblyView.metrics.queued,
          before.metrics.frames,
        )
        assert.notDeepEqual((await state()).position, before.position)
      }
      const sample = () =>
        p.evaluate(() => [window.frameRequests, window.draws, window.__assemblyView.metrics.frames])
      const last = await sample()
      await p.waitForTimeout(1100)
      assert.deepEqual(await sample(), last)
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('button[data-view]')].every((el) => {
              const r = el.getBoundingClientRect()
              return (
                r.width >= 44 &&
                r.height >= 44 &&
                el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
              )
            }),
        ),
      )
      const gl = await p.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
        return window.liveGL
      })
      assert.equal(Object.keys(gl).length, 10)
      assert.ok(
        Object.values(gl).every((n) => n === 0),
        JSON.stringify(gl),
      )
      assert.deepEqual(errors, [])
      console.log(
        file,
        viewport.width,
        (await stat(file)).size,
        first + 'ms',
        original.asset.triangles,
        'triangles',
      )
      await p.close()
    }
  assert.ok(geometries.size >= 2)
} finally {
  await b.close()
}
