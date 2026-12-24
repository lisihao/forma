/** Local camera test. An animation-frame interval includes JS scheduling, rendering
 * and any wait for vsync. It is not a GPU timer or a system power measurement. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, platform, release } from 'node:os'
import { join } from 'node:path'

const target = new URL(
  'studio.html?world&fresh&diagnostics&offline&persist=off',
  process.env.FORMA_URL ?? 'http://127.0.0.1:5350/',
)
if (target.origin !== 'http://127.0.0.1:' + target.port || target.username || target.password)
  throw Error('仅限本机')
const out = process.env.FORMA_OUT ?? 'test-results/world-bench'
await mkdir(out, { recursive: true })
const viewport = { width: 1280, height: 800 }
for (const cpu of [false, true]) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--mute-audio', ...(cpu ? ['--disable-webgl', '--disable-gpu', '--disable-3d-apis'] : [])],
  })
  try {
    const p = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.url().includes('/api/')) errors.push('unexpected model or other service request')
    })
    const start = Date.now()
    await p.goto(target.href, { waitUntil: 'domcontentloaded' })
    await p.waitForFunction(() => !!window.__studio?.figures.length, null, { timeout: 60000 })
    await p.evaluate(() => window.__studio.ready())
    const readyMs = Date.now() - start
    await p.waitForFunction(() => window.__studio.figures.every((f) => !f.live), null, {
      timeout: 60000,
    })
    const result = await p.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      const sample = async (n) => {
        const times = [],
          start = window.__studio.draws
        let prior = await frame()
        for (let i = 0; i < n; i++) {
          document.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: i % 8 < 4 ? 'ArrowLeft' : 'ArrowRight',
              bubbles: true,
            }),
          )
          const now = await frame()
          times.push(now - prior)
          prior = now
        }
        const draws = window.__studio.draws - start
        times.sort((a, b) => a - b)
        const ms = times.reduce((a, b) => a + b, 0)
        return {
          draws,
          frames: n,
          ms: +ms.toFixed(1),
          fps: +((n * 1000) / ms).toFixed(1),
          p50ms: +times[Math.floor(n * 0.5)].toFixed(1),
          p95ms: +times[Math.floor(n * 0.95)].toFixed(1),
        }
      }
      const canvas = document.querySelector('#space canvas'),
        backend = window.__studio.backend
      const start = window.__studio.draws
      await new Promise((r) => setTimeout(r, 1000))
      const idle = window.__studio.draws - start
      const warmup = await sample(8)
      const runs = []
      for (let i = 0; i < 3; i++) runs.push(await sample(32))
      return { backend, buffer: [canvas.width, canvas.height], idleDrawsPerSecond: idle, warmup, runs }
    })
    const row = {
      viewport,
      chrome: browser.version(),
      system: [platform(), release(), cpus()[0].model],
      readyMs,
      ...result,
      errors,
    }
    console.log(JSON.stringify(row))
    await writeFile(join(out, cpu ? 'cpu.json' : 'gpu.json'), JSON.stringify(row, null, 2) + '\n')
    assert.equal(row.backend, cpu ? 'cpu' : 'gpu')
    assert.deepEqual(errors, [])
    assert.ok(row.runs.every((r) => r.draws >= 32))
    assert.equal(row.idleDrawsPerSecond, 0)
  } finally {
    await browser.close()
  }
}
