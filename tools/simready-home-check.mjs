/** Run against loopback Vite. Synthetic unless --real is explicitly requested.
 * The real journey requires the CLI's verified mug, and never downloads it. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { tsImport } from 'tsx/esm/api'
import { instrumentGL, instrumentLifetime, waitForHabitat, measureQuiet } from './habitat-gpu-check.mjs'
import { readSimreadyCache } from './simready-local.mjs'

const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5173')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
const real = process.argv.includes('--real')
const ci = process.argv.includes('--ci')
const slug = real ? 'dishware_mug_a01' : 'appliance_kettle_electric_a01'
const uri = 'asset://nvidia-simready/' + slug + '@1'
const out = resolve(
  ci
    ? 'test-results/simready-home'
    : 'deliverables/Habitat-Q4C2B-Polish/' + (real ? 'simready' : 'synthetic'),
)
await mkdir(out, { recursive: true })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const file = real
  ? await readSimreadyCache(slug)
  : {
      bytes: (await tsImport('../tests/simready-fixture.ts', import.meta.url)).syntheticGlb(),
      size: [0.115, 0.14, 0.09],
    }
assert.ok(file, '请先运行 node tools/habitat.mjs assets fetch ' + uri)
const hash = sha(file.bytes)
const endpoint = '/api/simready/' + slug + '/model.glb'
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: [
    '--mute-audio',
    ...(process.env.FORMA_CI_SWIFTSHADER === '1'
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : []),
  ],
})
const report = {
  chrome: browser.version(),
  real,
  uri,
  bytes: file.bytes.length,
  sha256: hash,
  pages: {},
  errors: [],
  samples: {},
  quiet: {},
  exports: {},
}

async function open(id, url) {
  const offline = url.startsWith('file:')
  const p = await browser.newPage({
    viewport: ci ? { width: 1080, height: 720 } : { width: 1440, height: 900 },
    locale: 'zh-CN',
    offline,
    acceptDownloads: true,
  })
  const log = (report.pages[id] = { offline, http: 0, localModels: 0, external: 0 })
  p.setDefaultTimeout(ci ? 90000 : 25000)
  const issue = (e) => {
    const text = id + ' ' + String(e).slice(0, 500)
    report.errors.push(text)
    console.error(text)
  }
  p.on('console', (msg) => {
    if (msg.type() === 'error' || /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(msg.text()))
      issue(msg.text())
  })
  p.on('pageerror', issue)
  p.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    log.http++
    if (offline || new URL(r.url()).origin !== base.origin) {
      log.external++
      issue('unexpected HTTP ' + r.url())
    }
    if (new URL(r.url()).pathname === endpoint) log.localModels++
    else if (r.url().includes('/api/')) issue('unexpected API ' + r.url())
  })
  p.on('response', (r) => {
    if (r.status() >= 400) issue(r.status() + ' ' + r.url())
  })
  if (!real && !offline)
    await p.route(base.origin + endpoint, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'model/gltf-binary',
        body: file.bytes,
        headers: { 'X-Forma-SHA256': hash, 'X-Forma-Size': JSON.stringify(file.size) },
      }),
    )
  await instrumentLifetime(p)
  await instrumentGL(p)
  await p.goto(url)
  await homeReady(p)
  return p
}
async function homeReady(p) {
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
}
async function sample(p, key, mounted = true) {
  if (mounted)
    await p.waitForFunction(
      () => Object.values(window.__habitat.stage.widgets).some((w) => w?.phase === 'ready' && w?.foot),
      null,
      { polling: 100 },
    )
  await waitForHabitat(p)
  const data = (report.samples[key] = await p.evaluate((uri) => {
    const { spec, stage, bill, pluginErrors, revision } = window.__habitat
    const widget = spec.widgets.find((w) => w.asset === uri)
    const gl = document.querySelector('#scene').getContext('webgl2')
    return {
      revision,
      widget,
      model: widget && stage.widgets[widget.id],
      coords: widget && stage.coords['widget/' + widget.id],
      handles: { ...window.liveGL },
      bill,
      pluginErrors,
      glError: gl.getError(),
      metrics: stage.metrics,
    }
  }, uri))
  assert.equal(!!data.widget, mounted)
  assert.equal(data.glError, 0)
  assert.deepEqual(data.pluginErrors, [])
  assert.deepEqual(data.bill, { input: 0, output: 0, unknown: 0, calls: 0 })
  assert.equal(await p.isVisible('#simready-credit'), mounted)
  if (mounted) {
    assert.equal(data.widget.config.sha256, hash)
    assert.ok(data.model.triangles > 0)
    assert.ok(data.model.size.every((n, i) => Math.abs(n - data.widget.size[i]) < 1e-6))
    assert.match(await p.innerText('#simready-credit'), /NVIDIA SimReady Assets \(CC BY 4\.0\)/)
    assert.ok(
      (await p.getByRole('link', { name: slug }).getAttribute('href')).endsWith('/tree/main/' + slug),
    )
  }
  if (!ci) {
    await p.mouse.move(4, 4)
    await p.locator('#feedback').waitFor({ state: 'hidden' })
    await p.screenshot({ path: resolve(out, key + '.png') })
  }
  return data
}
async function inspect(p, key, data) {
  const canvas = await p.locator('#scene').boundingBox()
  assert.ok(data.coords.visible)
  await p.mouse.click(canvas.x + data.coords.x, canvas.y + data.coords.y)
  await p.mouse.move(4, 4)
  const next = await sample(p, key)
  assert.equal(next.revision, data.revision)
  assert.ok(
    Math.abs(next.coords.x - canvas.width / 2) < 1 && Math.abs(next.coords.y - canvas.height / 2) < 1,
  )
}
async function download(p, name) {
  await p.click('#export')
  const [transfer] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  const path = resolve(out, name + '.html')
  await transfer.saveAs(path)
  const html = await readFile(path, 'utf8')
  const read = (key) => JSON.parse(html.match(new RegExp('id="' + key + '">([^<]+)<'))[1])
  const files = read('forma-world-resources')
  const snapshot = read('portable')
  const key = uri + '#' + hash
  assert.deepEqual(
    Object.keys(files).filter((k) => k.startsWith('asset://')),
    [key],
  )
  assert.equal(sha(Buffer.from(files[key], 'base64')), hash)
  assert.equal(snapshot.worldIR.objects.filter((o) => o.asset === uri).length, 1)
  assert.doesNotMatch(JSON.stringify(snapshot), /\.local\/|apiKey|sharedMemory|earned|\.usda/)
  report.exports[name] = {
    bytes: Buffer.byteLength(html),
    sha256: sha(html),
    resources: Object.keys(files).length,
  }
  return pathToFileURL(path).href + '?diagnostics'
}
try {
  const p = await open('author', base.origin + '/habitat.html?diagnostics#co-built-home')
  // The first edit initializes the host's secondary set of shadow VAOs.
  // Warm the empty room, then compare identical time, lens and camera.
  for (const time of ['dusk', 'day']) {
    await p.click('[data-time="' + time + '"]')
    await waitForHabitat(p)
  }
  const before = await sample(p, 'baseline', false)
  await p.click('#assets-open')
  await p.selectOption('#asset-source', 'nvidia-simready')
  await p.fill('#asset-search', slug)
  await p.locator('[data-uri="' + uri + '"]').click()
  if (!ci) await p.screenshot({ path: resolve(out, 'picker.png') })
  assert.equal(report.pages.author.localModels, 0)
  await p.click('#simready-install')
  const placed = await sample(p, 'mounted')
  assert.deepEqual(placed.widget.size, file.size)
  assert.equal(placed.revision, before.revision + 1)
  assert.ok(placed.handles.Buffer > before.handles.Buffer)
  await p.click('#undo')
  const undone = await sample(p, 'undo', false)
  assert.equal(Object.keys(undone.handles).length, 10)
  assert.deepEqual(undone.handles, before.handles)
  await p.click('#redo')
  const redone = await sample(p, 'redo')
  assert.deepEqual(redone.widget, placed.widget)
  await inspect(p, 'inspect', redone)
  report.quiet.mounted = await measureQuiet(p)
  await p.reload()
  await homeReady(p)
  const reopened = await sample(p, 'restored')
  assert.deepEqual(reopened.widget, placed.widget)
  if (!ci) {
    await p.click('#inspect')
    await p.waitForSelector('#estimate[data-bytes]', { state: 'attached' })
    report.estimate = Number(await p.getAttribute('#estimate', 'data-bytes'))
    await p.click('#hide')
  }
  const url = await download(p, 'SimReady-Home')
  if (!ci) assert.equal(report.estimate, report.exports['SimReady-Home'].bytes)
  assert.equal(
    report.pages.author.localModels,
    1,
    'reload and export should read the verified IndexedDB copy',
  )
  await p.close()
  const recipient = await open('recipient', url)
  const loaded = await sample(recipient, 'offline')
  await inspect(recipient, 'offline-inspect', loaded)
  report.quiet.offline = await measureQuiet(recipient)
  // A second, uncached URI must fail locally without publishing a new revision.
  await recipient.click('#assets-open')
  await recipient.selectOption('#asset-source', 'nvidia-simready')
  await recipient.fill('#asset-search', 'accessory_eyeglasses_a01')
  await recipient.click('#simready-install')
  const missing =
    'node tools/habitat.mjs assets fetch asset://nvidia-simready/accessory_eyeglasses_a01@1'
  await recipient.locator('.hub-detail .hub-note').filter({ hasText: missing }).waitFor()
  assert.equal(await recipient.evaluate(() => window.__habitat.revision), loaded.revision)
  if (!ci) await recipient.screenshot({ path: resolve(out, 'uncached.png') })
  await recipient.keyboard.press('Escape')
  await recipient.locator('#sheet').waitFor({ state: 'hidden' })
  if (!ci) {
    await recipient.click('#world-open')
    const ir = JSON.parse(await recipient.inputValue('#world-ir'))
    const ref = ir.objects.find((o) => o.asset === uri)
    ref.size = [0.16, 0.13, 0.12]
    await recipient.fill('#world-ir', JSON.stringify(ir, null, 2))
    await recipient.click('#world-compile')
    await recipient.locator('#sheet').waitFor({ state: 'hidden' })
    const resized = await sample(recipient, 'resized')
    assert.deepEqual(resized.widget.size, ref.size)
    await recipient.click('#undo')
    assert.deepEqual((await sample(recipient, 'resized-undo')).widget.size, file.size)
    await recipient.click('#redo')
    await sample(recipient, 'resized-redo')
    const reexport = await download(recipient, 'SimReady-Remix')
    const fresh = await open('remix', reexport)
    assert.deepEqual((await sample(fresh, 'remix')).widget.size, ref.size)
    await fresh.close()
  }
  await recipient.close()
  for (const page of Object.values(report.pages)) if (page.offline) assert.equal(page.http, 0)
  assert.deepEqual(report.errors, [])
  console.log(
    'SimReady Chrome',
    report.chrome,
    real ? 'verified cache' : 'synthetic',
    report.pages,
    report.quiet,
    report.exports,
  )
} finally {
  await writeFile(resolve(out, 'measurements.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
}
