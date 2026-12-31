// Reproducible production cold-load benchmark. Supply a frozen build with --root.
// Gzip totals describe completed response bodies at the stated milestone.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, realpath, mkdir, writeFile } from 'node:fs/promises'
import { extname, relative, resolve, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const value = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const root = await realpath(resolve(value('--root', 'dist')))
const label = value('--label', 'after')
const only = value('--world', '')
assert.match(label, /^[a-z0-9-]+$/)
const output = resolve('test-results/startup-benchmark', label)
await mkdir(output, { recursive: true })
const types = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.opus': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}
const cache = new Map()
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost')
    assert.ok(u.pathname.startsWith('/forma/'))
    const decoded = decodeURIComponent(u.pathname.slice('/forma/'.length)) || 'index.html'
    const file = await realpath(resolve(root, decoded))
    assert.ok(!relative(root, file).startsWith('..'))
    let packed = cache.get(file)
    if (!packed) {
      const raw = await readFile(file),
        zip = gzipSync(raw, { level: 6 })
      packed = { raw, zip, useGzip: zip.length < raw.length }
      cache.set(file, packed)
    }
    const compressed = packed.useGzip && /gzip/.test(req.headers['accept-encoding'] ?? '')
    const body = compressed ? packed.zip : packed.raw
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch {
    res.writeHead(404).end('not found')
  }
})
await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
const origin = 'http://127.0.0.1:' + server.address().port + '/forma/'
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const hash = (data) => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const files = ['habitat.html', 'forma-habitat-runtime.html', 'plugins/actor-anime-code/pilot.glb']
const fingerprint = Object.fromEntries(
  await Promise.all(files.map(async (file) => [file, hash(await readFile(join(root, file)))])),
)
const report = {
  label,
  root,
  fingerprint,
  source: git('rev-parse', 'HEAD'),
  workingTreeDirty: !!git('status', '--porcelain'),
  browser: browser.version(),
  platform: process.platform + '-' + process.arch,
  profile: {
    downloadBytesPerSecond: 65000,
    uploadBytesPerSecond: 65000,
    latencyMs: 200,
    viewport: [1440, 900],
    dpr: 1,
    cacheDisabled: true,
    encoding: 'gzip level 6 when smaller',
  },
  methodology:
    'Fresh context per world. Navigation start to first correct, visible assembly and rendered frame. Verify a step mutation and undo. Actor/full world means anime-code guide.ready and coastal mapped. Bytes are completed response bodies before first UI, actor/full world, and after network drain; wire includes CDP header bytes. First UI is a readiness upper bound, not a proof of the browser critical path.',
  cases: [],
}
const cases = [
  { world: 'seaside-residence', widget: 'villa', steps: 10 },
  { world: 'seaside-speaker', widget: 'soundbox', steps: 5 },
]

async function run(c) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  const session = await page.context().newCDPSession(page)
  const requests = new Map(),
    errors = []
  await session.send('Network.enable')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 200,
    downloadThroughput: 65000,
    uploadThroughput: 65000,
  })
  session.on('Network.requestWillBeSent', (e) => {
    if (!/^https?:/.test(e.request.url)) return
    requests.set(e.requestId, {
      url: e.request.url,
      start: performance.now(),
      done: null,
      status: null,
      body: 0,
      wire: 0,
      compressed: false,
    })
  })
  session.on('Network.responseReceived', (e) => {
    const r = requests.get(e.requestId)
    if (!r) return
    r.status = e.response.status
    r.compressed =
      String(
        e.response.headers['content-encoding'] ?? e.response.headers['Content-Encoding'] ?? '',
      ).toLowerCase() === 'gzip'
    r.body = Number(e.response.headers['content-length'] ?? e.response.headers['Content-Length'] ?? 0)
  })
  session.on('Network.loadingFinished', (e) => {
    const r = requests.get(e.requestId)
    if (r) {
      r.done = performance.now()
      r.wire = e.encodedDataLength
    }
  })
  session.on('Network.loadingFailed', (e) => {
    const r = requests.get(e.requestId)
    if (r) {
      r.done = performance.now()
      r.failure = e.errorText
    }
  })
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await instrumentGL(page)
  await instrumentLifetime(page)
  page.setDefaultTimeout(180000)
  const start = performance.now()
  await page.goto(origin + 'habitat.html?diagnostics#' + c.world, {
    waitUntil: 'commit',
    timeout: 180000,
  })
  let actorTime
  const actorPromise = page
    .waitForFunction(() => window.__habitat?.stage?.guide?.ready === true, null, {
      polling: 100,
      timeout: 180000,
    })
    .then(() => {
      actorTime = performance.now()
    })
  await page.waitForFunction(
    ({ world, widget, steps }) => {
      const h = window.__habitat
      const tray = document.querySelector('#assembly-toggle')
      const visible = tray && tray.getBoundingClientRect().width > 0 && !tray.closest('[hidden]')
      const m = h?.stage?.metrics
      const w = h?.stage?.widgets?.[widget]
      return (
        h?.mode === 'space' &&
        h.spec?.meta?.id === world &&
        m?.frames > 0 &&
        w?.progress === steps &&
        w?.total === steps &&
        w?.triangles > 0 &&
        visible &&
        window.__matsynth?.phase !== 'loading'
      )
    },
    c,
    { polling: 100, timeout: 180000 },
  )
  const first = performance.now()
  console.log('First rendered', c.world, Math.round(first - start), 'ms')
  const bodyBy = (time) =>
    [...requests.values()]
      .filter((r) => r.done !== null && r.done <= time)
      .reduce((n, r) => n + r.body, 0)
  const requestBy = (time) => [...requests.values()].filter((r) => r.start <= time).length
  const firstState = await page.evaluate(
    ({ widget }) => ({
      widget: window.__habitat.stage.widgets[widget],
      metrics: window.__habitat.stage.metrics,
      outdoor: window.__habitat.stage.outdoor,
      guide: window.__habitat.stage.guide,
    }),
    c,
  )
  await writeFile(
    join(output, c.world + '-progress.json'),
    JSON.stringify(
      {
        world: c.world,
        firstCorrectRenderMs: Math.round(first - start),
        requestsInitiatedAtFirst: requestBy(first),
        bodyBytesCompletedAtFirst: bodyBy(first),
        firstState,
      },
      null,
      2,
    ) + '\n',
  )
  // The user can change progress on this exact first scene.
  await page.selectOption('#assembly-step', String(c.steps - 1))
  await page.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps - 1,
    c,
    { timeout: 20000 },
  )
  await page.click('#undo')
  await page.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps,
    c,
    { timeout: 20000 },
  )
  const usable = performance.now()
  await Promise.all([
    actorPromise,
    page.waitForFunction(() => window.__habitat?.stage?.outdoor?.mapped === true, null, {
      polling: 100,
      timeout: 180000,
    }),
  ])
  const full = performance.now()
  console.log('Full scene', c.world, Math.round(full - start), 'ms')
  await page.waitForLoadState('networkidle', { timeout: 180000 })
  const drained = performance.now()
  await waitForHabitat(page)
  await page.mouse.move(1, 1)
  await page.waitForTimeout(150)
  const snapshot = await page.evaluate(() => ({
    guide: window.__habitat.stage.guide,
    outdoor: window.__habitat.stage.outdoor,
    metrics: window.__habitat.stage.metrics,
    errors: window.__habitat.pluginErrors,
    handles: window.liveGL,
  }))
  assert.deepEqual(snapshot.errors, [])
  await page.screenshot({ path: join(output, c.world + '.png'), scale: 'css' })
  const idle = await measureQuiet(page)
  // Export traffic is measured separately so it cannot inflate startup.
  const startupRequests = [...requests.values()].map((r) => ({ ...r }))
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  await page.click('#export')
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 180000 }),
    page.click('#share-download'),
  ])
  const file = join(output, c.world + '.html')
  await download.saveAs(file)
  const offlineBytes = (await readFile(file)).byteLength
  const all = startupRequests.map((r) => ({
    ...r,
    startMs: Math.round(r.start - start),
    doneMs: r.done === null ? null : Math.round(r.done - start),
    start: undefined,
    done: undefined,
  }))
  const summary = {
    world: c.world,
    firstCorrectRenderMs: Math.round(first - start),
    firstActionUndoMs: Math.round(usable - start),
    actorReadyMs: Math.round(actorTime - start),
    actorAndGroundReadyMs: Math.round(full - start),
    networkDrainedMs: Math.round(drained - start),
    requestsInitiatedAtFirst: requestBy(first),
    bodyBytesCompletedAtFirst: bodyBy(first),
    requestsInitiatedAtFull: requestBy(full),
    bodyBytesCompletedAtFull: bodyBy(full),
    requestsTotal: all.length,
    bodyBytesTotal: all.reduce((n, r) => n + r.body, 0),
    wireBytesTotal: all.reduce((n, r) => n + r.wire, 0),
    failures: all.filter((r) => r.failure || r.status >= 400),
    firstState,
    snapshot,
    idle,
    offlineBytes,
    errors,
    requests: all,
  }
  await page.close()
  const offline = await browser.newPage({
    offline: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  await instrumentGL(offline)
  await instrumentLifetime(offline)
  const offlineHttp = [],
    offlineErrors = []
  offline.on('request', (r) => {
    if (/^https?:/.test(r.url())) offlineHttp.push(r.url())
  })
  offline.on('pageerror', (e) => offlineErrors.push(e.message))
  await offline.goto(pathToFileURL(file).href + '?diagnostics')
  await offline.waitForFunction(
    ({ world, widget, steps }) =>
      window.__habitat?.spec?.meta?.id === world &&
      window.__habitat?.stage?.widgets?.[widget]?.progress === steps,
    c,
    { timeout: 90000 },
  )
  await offline.waitForFunction(
    () =>
      window.__habitat?.stage?.guide?.ready === true &&
      window.__habitat?.stage?.outdoor?.mapped === true,
    null,
    { polling: 100, timeout: 90000 },
  )
  await offline.selectOption('#assembly-step', String(c.steps - 1))
  await offline.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps - 1,
    c,
  )
  await offline.click('#undo')
  await offline.waitForFunction(
    ({ widget, steps }) => window.__habitat?.stage?.widgets?.[widget]?.progress === steps,
    c,
  )
  summary.offline = {
    http: offlineHttp.length,
    errors: offlineErrors,
    idle: await measureQuiet(offline),
    undo: true,
  }
  assert.deepEqual(offlineHttp, [])
  assert.deepEqual(offlineErrors, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(summary.failures, [])
  assert.ok(
    all.every((r) => r.url.startsWith(origin)),
    'unexpected external startup request',
  )
  await offline.close()
  return summary
}
try {
  const selected = only ? cases.filter((c) => c.world === only) : cases
  assert.ok(selected.length, 'unknown world')
  for (const c of selected) {
    console.log('Starting cold', c.world, label)
    const result = await run(c)
    report.cases.push(result)
    console.log(
      'Measured',
      JSON.stringify({
        world: result.world,
        first: result.firstCorrectRenderMs,
        action: result.firstActionUndoMs,
        actorAndGround: result.actorAndGroundReadyMs,
        requests: result.requestsTotal,
        bodyBytes: result.bodyBytesTotal,
        offlineBytes: result.offlineBytes,
      }),
    )
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  }
} finally {
  await browser.close()
  await new Promise((ok) => server.close(ok))
}
