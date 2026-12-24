/** Matched local HTML files, ABBA order, no network. The visible frame
 * interval includes vsync and scheduling. No GPU or facility power is inferred. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cpus, platform, release } from 'node:os'
import { startSystemLoadSample } from './system-load-sample.mjs'
const [before, after, out] = process.argv.slice(2)
if (!out) throw Error('node tools/compare-room.mjs <before.html> <after.html> <new-folder>')
const bytesHash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const files = [before, after].map((path) => {
  const buf = readFileSync(path),
    match = buf.toString().match(/id="portable">(.+?)<\/script>/)
  if (!match) throw Error('需要导出的房间应用')
  return {
    bytes: buf.length,
    sha256: bytesHash(buf),
    project: bytesHash(JSON.stringify(JSON.parse(match[1]))),
  }
})
assert.equal(files[0].project, files[1].project, '要求同一份完整应用状态')
mkdirSync(out, { recursive: false })
const probe = resolve(out, 'energy-probe')
let native = platform() === 'darwin'
if (native)
  try {
    execFileSync('cc', [
      '-std=c11',
      '-D_DARWIN_C_SOURCE',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-O2',
      'tools/places-energy.c',
      '-o',
      probe,
    ])
  } catch {
    native = false
  }
const telemetry = native && process.env.FORMA_SUPPLY === '1'
const duration = Number(process.env.FORMA_WINDOW_MS || 15000)
const scale = Number(process.env.FORMA_PIXEL_RATIO || 2)
if (!Number.isInteger(duration) || duration < 3000 || duration > 120000 || ![1, 2].includes(scale))
  throw Error('测量窗口或像素比无效')
const launch = () => chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const rows = []
const save = (name, data) =>
  writeFileSync(join(out, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const environment = {
  createdUTC: new Date().toISOString(),
  cpu: cpus()[0].model,
  platform: platform(),
  release: release(),
  node: process.version,
  scale,
  duration,
  native,
  telemetry,
  files,
  order: ['before', 'after', 'after', 'before'],
  viewport: { width: 1280, height: 800 },
  limitations:
    'Offscreen Chrome. Browser CPU time and operating-system CPU energy use processes visible at both boundaries only. Supply proxy values have undocumented units and include background work. No GPU energy or total-system watts.',
}
const round = (n) => Math.round(n * 100) / 100
async function counters(cdp) {
  const list = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter(
    (p) => Number.isSafeInteger(p.id) && p.id > 0,
  )
  const map = new Map(list.map((p) => [p.id, { type: p.type, seconds: p.cpuTime }]))
  if (native) {
    try {
      const probeData = JSON.parse(
        execFileSync(
          probe,
          list.map((p) => String(p.id)),
          { encoding: 'utf8' },
        ),
      )
      for (const q of probeData)
        if (q.ok && map.has(q.pid)) Object.assign(map.get(q.pid), { start: q.start, nj: q.energyNj })
    } catch {
      /* no partial energy reading */
    }
  }
  return map
}
function diff(a, b) {
  let cpuSeconds = 0,
    nj = 0n,
    complete = a.size === b.size,
    measured = 0
  for (const [pid, prior] of a) {
    const current = b.get(pid)
    if (
      !current ||
      current.type !== prior.type ||
      !Number.isFinite(current.seconds - prior.seconds) ||
      current.seconds < prior.seconds
    ) {
      complete = false
      continue
    }
    cpuSeconds += current.seconds - prior.seconds
    if (
      !prior.nj ||
      !current.nj ||
      prior.start !== current.start ||
      BigInt(current.nj) < BigInt(prior.nj)
    ) {
      complete = false
      continue
    }
    measured++
    nj += BigInt(current.nj) - BigInt(prior.nj)
  }
  return {
    cpuSeconds: round(cpuSeconds),
    cpuEnergyJ: complete && nj > 0n ? round(Number(nj) / 1e9) : null,
    commonCounters: measured,
    started: a.size,
    ended: b.size,
  }
}
async function phase(p, cdp, motion, tag) {
  const supply = telemetry ? startSystemLoadSample() : null
  const a = await counters(cdp)
  const metrics = await p.evaluate(
    async ({ motion, duration }) => {
      const start = performance.now(),
        draws = window.__studio.draws,
        shadows = window.__studio.lighting?.shadowPasses
      const times = []
      if (motion) {
        let prev = start
        for (let index = 0; performance.now() - start < duration; index++) {
          document.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: index % 12 < 6 ? 'ArrowLeft' : 'ArrowRight',
              bubbles: true,
            }),
          )
          await new Promise((r) => requestAnimationFrame(r))
          const now = performance.now()
          times.push(now - prev)
          prev = now
        }
      } else await new Promise((r) => setTimeout(r, duration))
      const seconds = (performance.now() - start) / 1000
      const elapsed = window.__studio.draws - draws
      times.sort((a, b) => a - b)
      return {
        seconds,
        draws: elapsed,
        frames: times.length,
        shadowUpdates: shadows === undefined ? null : window.__studio.lighting.shadowPasses - shadows,
        fps: motion ? times.length / seconds : null,
        p50ms: times[Math.floor(times.length * 0.5)] ?? null,
        p95ms: times[Math.floor(times.length * 0.95)] ?? null,
      }
    },
    { motion, duration },
  )
  const b = await counters(cdp)
  const power = supply ? await supply.stop() : null
  if (power) save('supply-' + tag, power)
  if (motion)
    assert.ok(metrics.frames > 2 && metrics.frames === metrics.draws, '每次视角变化应更新一次')
  else assert.equal(metrics.draws, 0)
  const resource = diff(a, b)
  return {
    ...Object.fromEntries(
      Object.entries(metrics).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]),
    ),
    ...resource,
    systemLoadRaw: power?.average.rawAccumulatorPerCount ?? null,
    sampleIssues: power?.validity.reasons ?? [],
  }
}
for (const [index, version] of environment.order.entries()) {
  const browser = await launch()
  try {
    environment.chrome = browser.version()
    const cdp = await browser.newBrowserCDPSession()
    const page = await browser.newPage({
      offline: true,
      viewport: environment.viewport,
      deviceScaleFactor: scale,
      locale: 'zh-CN',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push('unexpected request')
    })
    const url = pathToFileURL(resolve(version === 'before' ? before : after))
    url.search = '?offline&diagnostics'
    const t0 = performance.now()
    await page.goto(url.href)
    await page.waitForFunction(() => window.__studio?.figures.length > 0)
    await page.evaluate(() => window.__studio.ready())
    const readyMs = round(performance.now() - t0)
    await page.waitForFunction(() => window.__studio.figures.every((f) => !f.live))
    const buffer = await page.evaluate(() => {
      const c = document.querySelector('#space canvas')
      return [c.width, c.height, window.__studio.backend]
    })
    assert.equal(buffer[2], 'gpu')
    if (rows.length) assert.deepEqual(buffer, rows[0].buffer)
    await page.evaluate(async () => {
      for (let i = 0; i < 36; i++) {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: i % 12 < 6 ? 'ArrowLeft' : 'ArrowRight', bubbles: true }),
        )
        await new Promise((r) => requestAnimationFrame(r))
      }
    })
    const row = { version, buffer, readyMs }
    for (const key of index % 2 ? ['motion', 'idle'] : ['idle', 'motion']) {
      row[key] = await phase(page, cdp, key === 'motion', index + '-' + key)
      console.log(index, version, key, JSON.stringify(row[key]))
    }
    assert.deepEqual(errors, [])
    save('round-' + index, row)
    rows.push(row)
  } finally {
    await browser.close()
  }
}
save('comparison', { environment, rows })
