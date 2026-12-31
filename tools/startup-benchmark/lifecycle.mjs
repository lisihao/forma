// The pagehide handler calls the actual application disposal, including stage.dispose().
// Run with node tools/startup-benchmark/lifecycle.mjs --root .local/startup/before --label before
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, realpath, mkdir, writeFile } from 'node:fs/promises'
import { extname, relative, resolve, join } from 'node:path'
import { chromium } from 'playwright-core'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'

const value = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const root = await realpath(resolve(value('--root', 'dist')))
const label = value('--label', 'after')
const only = value('--world', '')
const trace = process.argv.includes('--trace')
assert.match(label, /^[a-z0-9-]+$/)
const out = resolve('test-results/startup-benchmark', label)
await mkdir(out, { recursive: true })
const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.opus': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
}
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    assert.ok(path.startsWith('/forma/'))
    const file = await realpath(resolve(root, decodeURIComponent(path.slice(7)) || 'index.html'))
    assert.ok(!relative(root, file).startsWith('..'))
    const data = await readFile(file)
    res.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Content-Length': data.length,
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
const rootUrl = 'http://127.0.0.1:' + server.address().port + '/forma/'
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const report = {
  label,
  root,
  browser: browser.version(),
  platform: process.platform + '-' + process.arch,
  methodology:
    'Fresh context and zero initial GL handles per world. Wait for all assembly steps, anime actor and mapped ground, warm identical edit and undo, then dispatch non-persisted pagehide through the application handler. Wait for promise-based disposals; compare 10 tracked WebGL2 handle classes to initial zero.',
  cases: [],
  errors: [],
}
const cases = [
  { world: 'seaside-residence', widget: 'villa', steps: 10 },
  { world: 'seaside-speaker', widget: 'soundbox', steps: 5 },
]
async function run(c) {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  // Snapshot the instrumented context before the application creates a renderer.
  await p.addInitScript(() => {
    window.startupInitialGL = { ...window.liveGL }
  })
  if (trace)
    await p.addInitScript(() => {
      const proto = WebGL2RenderingContext.prototype
      window.tracedGL = {}
      for (const key of ['Texture', 'Framebuffer', 'Program']) {
        const live = new Map()
        window.tracedGL[key] = live
        const create = proto['create' + key],
          remove = proto['delete' + key]
        proto['create' + key] = function (...args) {
          const handle = create.apply(this, args)
          if (handle) live.set(handle, new Error('created ' + key).stack)
          return handle
        }
        proto['delete' + key] = function (handle) {
          live.delete(handle)
          return remove.call(this, handle)
        }
      }
    })
  await p.goto(rootUrl + 'habitat.html?diagnostics#' + c.world)
  await p.waitForFunction(
    ({ world, widget, steps }) => {
      const h = window.__habitat,
        w = h?.stage?.widgets?.[widget]
      return (
        h?.spec?.meta?.id === world &&
        h.stage?.metrics?.frames > 0 &&
        w?.progress === steps &&
        w?.total === steps &&
        w?.triangles > 0 &&
        h.stage?.guide?.ready &&
        h.stage?.outdoor?.mapped
      )
    },
    c,
    { polling: 100, timeout: 90000 },
  )
  await waitForHabitat(p)
  await p.selectOption('#assembly-step', String(c.steps - 1))
  await p.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps - 1,
    c,
  )
  await p.click('#undo')
  await p.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps,
    c,
  )
  await waitForHabitat(p)
  const before = await p.evaluate(() => ({ ...window.liveGL }))
  assert.equal(Object.keys(before).length, 10)
  const idle = await measureQuiet(p)
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })),
  )
  await p.waitForTimeout(1200)
  const after = await p.evaluate(() => ({ ...window.liveGL }))
  if (trace) {
    const stacks = await p.evaluate(() =>
      Object.fromEntries(
        Object.entries(window.tracedGL).map(([key, items]) => [key, [...items.values()]]),
      ),
    )
    await writeFile(join(out, c.world + '-stacks.json'), JSON.stringify(stacks, null, 2) + '\n')
  }
  const initial = await p.evaluate(() => ({ ...window.startupInitialGL }))
  assert.deepEqual(
    Object.keys(initial).sort(),
    Object.keys(before).sort(),
    'missing initial GL observations',
  )
  for (const [name, count] of Object.entries(initial))
    assert.equal(count, 0, 'nonzero startup handle ' + name)
  const leaks = Object.fromEntries(Object.entries(after).filter(([, count]) => count !== 0))
  const sample = { world: c.world, initial, before, after, leaks, idle, errors }
  report.cases.push(sample)
  await writeFile(join(out, 'lifecycle.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(c.world, JSON.stringify(sample))
  await p.close()
  assert.deepEqual(errors, [])
  return sample
}
try {
  const casesObserved = []
  const targets = only ? cases.filter((c) => c.world === only) : cases
  assert.ok(targets.length, 'unknown world')
  for (const c of targets) casesObserved.push(await run(c))
  const retained = casesObserved.filter((row) => Object.keys(row.leaks).length)
  assert.deepEqual(
    retained.map((row) => ({ world: row.world, leaks: row.leaks })),
    [],
    'nonzero instrumented handles 1.2 seconds after the application pagehide handler',
  )
} finally {
  await browser.close()
  await new Promise((ok) => server.close(ok))
}
