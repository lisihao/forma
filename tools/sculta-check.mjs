/** Production acceptance, no dev imports in the browser. --native also tests
 * the installed modeler. --deliver records that browser export and its replays. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { probeSculta } from './capabilities.mjs'
import { forgeSculta } from './sculta-forge.mjs'

const deliver = process.argv.includes('--deliver')
const native = deliver || process.argv.includes('--native')
const ci = process.argv.includes('--ci')
const scratch = resolve('test-results/sculta')
const path = (name) => resolve(scratch, name)
const app = 'With-Forged-Object.html'
const sample = 'examples/habitat/forged-desk.json'
const pot = 'espresso-pot',
  pavilion = 'mini-pavilion'
const url = '/__forma/sculta'
const dir = '/plugins/forge-sculta/'
const sha = (data) => createHash('sha256').update(data).digest('hex')
const run = (...args) => execFileSync(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 })
const timeout = 60_000
const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const desktop = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }
const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: ci ? 1 : 3,
}
const records = {}
await mkdir(scratch, { recursive: true })
run('tools/sculta-examples.mjs', '--check')
for (const id of [pot, pavilion]) {
  records[id] = JSON.parse(await readFile('dist' + dir + id + '.json', 'utf8'))
  for (const suffix of ['.glb', '.quad.png', '.json'])
    assert.deepEqual(
      await readFile('dist' + dir + id + suffix),
      await readFile('public' + dir + id + suffix),
    )
}
const staticPlayer = run('tools/habitat.mjs', 'pack', sample)
await writeFile(path(app), staticPlayer)
const report = {
  date: new Date().toISOString(),
  source,
  node: process.version,
  platform: process.platform + '-' + process.arch,
  cpu: cpus()[0].model,
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  lock: sha(await readFile('package-lock.json')),
  native,
  images: {},
  runs: [],
}
if (native) {
  const probe = await probeSculta()
  assert.equal(probe.status, 'available', probe.next)
  report.executable = { version: probe.version, sha256: sha(await readFile(probe.path)) }
  const rejections = {
    illegal: ['a = no_such_primitive(1)', /unknown function/],
    open: [
      'open_sheet = sheet([[(0,0,0),(1,0,0)],[(0,1,0),(1,1,0)]],open=true)',
      /WT=false|non.manifold/,
    ],
    intersection: ['first = box(1,1,1)\nsecond = box(1,1,1)', /geometry lint failed/],
    outside: ['part = load("other.stl")', /filesystem import disabled/],
  }
  for (const [input, pattern] of Object.values(rejections))
    await assert.rejects(forgeSculta(input), pattern)
  report.nativeRejections = Object.keys(rejections)
}

// Start the actual production server, including its response headers and
// loopback checks. Use a temporary port, never a pre-existing user's service.
async function serveProduction() {
  const test = createServer()
  test.listen(0, '127.0.0.1')
  await once(test, 'listening')
  const port = test.address().port
  await new Promise((done) => test.close(done))
  const child = spawn(process.execPath, ['tools/serve.mjs'], {
    env: { ...process.env, FORMA_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const stop = async () => {
    if (child.exitCode === null && !child.signalCode) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
  }
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('Production server stopped')
      }),
    ])
    return { url: 'http://127.0.0.1:' + port + '/', close: stop }
  } catch (e) {
    await stop()
    throw e
  }
}

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
report.chrome = browser.version()
const snap = async (p, name, canvas = false) => {
  if (!deliver) return
  await waitForHabitat(p)
  await p.evaluate(() => document.fonts.ready)
  // Read the actual WebGL frame before the compositor discards its buffer.
  // Page captures keep every control. A canvas close-up omits overlay UI.
  const png = canvas
    ? Buffer.from(
        await p.evaluate(
          () =>
            new Promise((done) => {
              const c = document.querySelector('#scene')
              c.dispatchEvent(new WheelEvent('wheel', { deltaY: -110 }))
              requestAnimationFrame(() => done(c.toDataURL('image/png').split(',')[1]))
            }),
        ),
        'base64',
      )
    : await p.screenshot({ animations: 'disabled' })
  const image = execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '95', '-o', '-', '--', '-'], {
    input: png,
    maxBuffer: 24 * 1024 * 1024,
  })
  assert.ok(image.length > 15000)
  report.images[name + '.webp'] = { bytes: image.length, sha256: sha(image) }
  await writeFile(path(name + '.webp'), image)
}
const action = (id) => '[data-forge="' + id + '"]'
const desk = (p) =>
  p.evaluate(() => {
    const { stage, revision, spec, bill, pluginErrors, workspace } = window.__habitat
    return {
      revision,
      id: spec.meta.id,
      turn: spec.widgets?.[0]?.config?.turn ?? 0,
      object: stage.widgets.forge,
      position: stage.coords['widget/forge'],
      frames: stage.metrics.frames,
      shadows: stage.metrics.shadowUpdates,
      yaw: stage.yaw,
      plugins: pluginErrors,
      model: bill.calls,
      workspace: JSON.stringify(workspace),
      handles: window.liveGL,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
    }
  })
async function settled(p, expected) {
  await p.waitForFunction((digest) => {
    const w = window.__habitat?.stage?.widgets.forge
    return digest === null
      ? !w
      : w?.phase === 'ready' &&
          w.finished > 0 &&
          w.finished === w.meshes &&
          (!digest || w.digest === digest)
  }, expected)
  await waitForHabitat(p)
  const s = await desk(p)
  assert.deepEqual(s.plugins, [])
  assert.equal(s.gl, 0)
  assert.equal(s.model, 0)
  if (expected) assert.equal(s.object.digest, expected)
  return s
}
async function review(p) {
  await p.waitForFunction(() =>
    ['review', 'error'].includes(document.querySelector('.forge')?.dataset.phase),
  )
  assert.equal(
    await p.getAttribute('.forge', 'data-phase'),
    'review',
    await p.innerText(action('status')),
  )
  assert.ok(
    await p
      .locator(action('quad') + ' img')
      .evaluate((image) => image.complete && image.naturalWidth === 896),
  )
}
async function cycle(p) {
  const initial = await settled(p)
  const { x, y } = initial.position
  assert.ok(initial.position.visible)
  const bounds = await p.locator('#scene').boundingBox()
  await p.mouse.click(bounds.x + x, bounds.y + y)
  const clicked = await settled(p)
  assert.equal(clicked.revision, initial.revision + 1, 'canvas click did not edit exactly once')
  assert.equal(clicked.turn, (initial.turn + 1) % 8)
  assert.notEqual(clicked.workspace, initial.workspace)
  await p.click('#undo')
  const undone = await settled(p)
  assert.equal(undone.workspace, initial.workspace)
  await p.click('#redo')
  const redone = await settled(p)
  assert.equal(redone.workspace, clicked.workspace)
  await p.click('#undo')
  assert.equal((await settled(p)).workspace, initial.workspace)
  return { turns: [initial.turn, clicked.turn, undone.turn, redone.turn], restored: true }
}
async function orbit(p) {
  const before = await settled(p)
  const box = await p.locator('#scene').boundingBox()
  const x = box.x + box.width * 0.1,
    y = box.y + box.height * 0.58
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 42, y + 14, { steps: 8 })
  await p.mouse.up()
  const after = await settled(p)
  assert.ok(Math.abs(before.yaw - after.yaw) > 0.12)
  assert.ok(after.frames > before.frames)
  assert.equal(after.shadows, before.shadows)
  assert.equal(after.revision, before.revision)
  return { frames: after.frames - before.frames, shadowUpdates: after.shadows - before.shadows }
}

async function select(p, id) {
  const before = await desk(p)
  await p.click('[data-sample="' + id + '"]')
  await review(p)
  assert.equal(await p.locator(action('parts') + ' li').count(), records[id].parts.length)
  assert.equal(
    (await desk(p)).revision,
    before.revision,
    'merely inspecting a preview changed the workspace',
  )
}
async function place(p, id) {
  const before = await desk(p)
  await p.click(action('place'))
  const after = await settled(p, records[id].sha256.glb)
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.object.finished, records[id].parts.length)
  const expected =
    id === pot
      ? ['brushed_steel', 'mill_steel', 'oak']
      : ['brushed_steel', 'granite', 'oak', 'porcelain']
  assert.deepEqual(after.object.finishes, expected)
  return after
}

async function lifetime(p) {
  const rounds = ci ? 3 : 9
  const samples = { pot: [], pavilion: [], removed: [], disabled: [] }
  const add = (key, state) => {
    assert.equal(Object.keys(state.handles).length, 10)
    samples[key].push(state.handles)
  }
  // Compare equal states after a warm cycle, including the entire delete path.
  for (let i = 0; i <= rounds; i++) {
    await select(p, pavilion)
    add('pavilion', await place(p, pavilion))
    await p.click(action('remove'))
    add('removed', await settled(p, null))
    await select(p, pot)
    add('pot', await place(p, pot))
    await p.click('#plugins')
    const toggle = '[data-toggle="forge-sculta"]'
    const before = await desk(p)
    await p.click(toggle)
    const disabled = await settled(p, null)
    assert.equal(disabled.workspace, before.workspace)
    add('disabled', disabled)
    await p.click(toggle)
    const enabled = await settled(p, records[pot].sha256.glb)
    assert.equal(enabled.workspace, before.workspace)
    await p.click('[data-editor=forge]')
    await review(p)
  }
  for (const [key, states] of Object.entries(samples)) {
    for (const [i, s] of states.entries())
      if (i > 1) assert.deepEqual(s, states[1], key + ' WebGL inventory drift at cycle ' + i)
  }
  return { cycles: rounds + 1, stableAfterWarmup: true, samples }
}
async function download(p, name) {
  await p.click('#export')
  const [d] = await Promise.all([
    Promise.race([
      p.waitForEvent('download'),
      p.waitForSelector('#feedback.issue:not([hidden])').then(async (banner) => {
        throw Error(await banner.innerText())
      }),
    ]),
    p.click('#share-download'),
  ])
  await d.saveAs(path(name))
  return readFile(path(name))
}
async function nativeEdits(p) {
  await review(p)
  const code = p.locator('#forge-code')
  await p.waitForSelector('#forge-code:not([readonly])')
  const source = await code.inputValue()
  assert.equal(source, records[pot].source)
  const approved = await desk(p)
  await code.fill('')
  await p.waitForSelector('.forge[data-phase=error]')
  assert.equal(await p.isEnabled(action('place')), false)
  assert.equal((await desk(p)).workspace, approved.workspace)
  report.blockedInvalidEdit = true
  // A completely different assembly must go through the same gate.
  const fixture = [
    'granite_plinth = cyl(0.14,0.06,z0=0)',
    'walnut_stem = cyl(0.028,0.18,z0=0.06)',
    'brass_rim = cyl(0.105,0.02,z0=0.24)',
    'porcelain_lamp = sphere(0.1,at=(0,0,0.36))',
  ].join('\n')
  const before = await desk(p)
  await code.fill(fixture)
  await review(p)
  assert.equal((await desk(p)).revision, before.revision)
  await p.click(action('place'))
  const custom = await settled(p)
  assert.equal(custom.object.finished, 4)
  assert.deepEqual(custom.object.finishes, ['brushed_steel', 'granite', 'oak', 'porcelain'])
  report.custom = custom.object
  await p.click('#undo')
  await settled(p, records[pot].sha256.glb)
  await review(p)
  const runs = []
  for (const radius of [10, 12, 11]) {
    const before = await settled(p)
    const edited = source.replace('knob_r = 8', 'knob_r = ' + radius)
    const t = await p.evaluate((text) => {
      const area = document.querySelector('#forge-code')
      area.focus()
      const start = performance.now()
      area.value = text
      area.dispatchEvent(new Event('input', { bubbles: true }))
      const at = text.indexOf('knob_r = ')
      area.setSelectionRange(at, at + 11)
      area.scrollTop = 0
      return start
    }, edited)
    await review(p)
    const ready = await p.evaluate(() => performance.now())
    const pending = await desk(p)
    assert.equal(pending.revision, before.revision)
    assert.equal(pending.object.digest, before.object.digest)
    const compileMs = parseFloat(await p.innerText(action('time')))
    assert.ok(compileMs > 0)
    if (radius === 11) await snap(p, 'sculta-pipe-live')
    // Exclude time spent looking at the preview, including our screenshot.
    const start = await p.evaluate(() => performance.now())
    await p.click(action('place'))
    const shown = await p.evaluate(
      async (before) => {
        for (let i = 0; i < 240; i++) {
          await new Promise(requestAnimationFrame)
          const { stage, revision } = window.__habitat
          const w = stage.widgets.forge
          if (
            w?.phase === 'ready' &&
            w.digest !== before.digest &&
            w.finished === w.meshes &&
            revision === before.revision + 1 &&
            stage.metrics.frames > before.frames
          )
            return { digest: w.digest, ms: performance.now() }
        }
        throw Error('No new frame after approval')
      },
      { digest: before.object.digest, revision: before.revision, frames: before.frames },
    )
    const next = await settled(p, shown.digest)
    assert.equal(next.revision, before.revision + 1)
    const previewMs = ready - t,
      replaceMs = shown.ms - start
    runs.push({
      radius,
      compileMs,
      previewMs,
      replaceMs,
      activeMs: previewMs + replaceMs,
      digest: shown.digest,
      handles: next.handles,
    })
    console.log('Native edit:', runs.at(-1))
  }
  const last = runs.at(-1)
  assert.deepEqual(runs[1].handles, last.handles, 'native recompile leaked GL handles')
  assert.equal(new Set(runs.map((r) => r.digest)).size, runs.length)
  assert.ok(
    [...runs].sort((a, b) => a.activeMs - b.activeMs)[1].activeMs < 500,
    'median interactive edit exceeded 0.5 s',
  )
  await p.click('#undo')
  await settled(p, runs.at(-2).digest)
  await p.click('#redo')
  await settled(p, last.digest)
  await review(p)
  assert.equal(await code.inputValue(), source.replace('knob_r = 8', 'knob_r = 11'))
  const data = await download(p, app)
  const envelope = JSON.parse(data.toString().match(/id="portable">([^<]*)</)[1])
  await writeFile(path('approved.json'), JSON.stringify(envelope))
  assert.equal(sha(run('tools/habitat.mjs', 'pack', path('approved.json'))), sha(data))
  await p.click('#hide')
  if (deliver) {
    await p.setViewportSize({ width: 1600, height: 1200 })
    await snap(p, 'forged-closeup', true)
    await p.setViewportSize(desktop.viewport)
    await waitForHabitat(p)
  }
  return runs
}

async function exercise(mode, device, visit) {
  const offline = mode.startsWith('file')
  const context = await browser.newContext({
    ...device,
    locale: 'zh-CN',
    offline,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(timeout)
  const counts = { http: 0, model: 0, native: 0, notFound: 0, scriptErrors: 0, consoleErrors: 0 }
  const errors = []
  context.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    counts.http++
    const api = new URL(r.url()).pathname
    if (api.includes('/api/')) counts.model++
    if (api.includes(url)) counts.native++
    if (offline || (mode === 'pages' && !api.startsWith('/forma/'))) errors.push(r.url())
  })
  context.on('response', (r) => {
    if (r.status() === 404) counts.notFound++
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  p.on('pageerror', (e) => {
    counts.scriptErrors++
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      counts.consoleErrors++
      errors.push(m.text().slice(0, 300))
    }
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  try {
    const result = await visit(p)
    const s = await desk(p)
    assert.equal(s.gl, 0)
    assert.deepEqual(s.plugins, [])
    assert.equal(s.model, 0)
    assert.equal(counts.model, 0)
    assert.equal(counts.notFound, 0)
    if (offline) assert.equal(counts.http, 0)
    if (mode !== 'native') assert.equal(counts.native, 0)
    else assert.ok(counts.native >= 5)
    assert.deepEqual(errors, [])
    report.runs.push({ mode, ...device, counts, modelCalls: s.model, ...result })
    console.log(mode, counts, result.idle)
  } catch (e) {
    console.error(
      mode,
      errors,
      await p
        .locator('.forge')
        .innerText({ timeout: 500 })
        .catch(() => ''),
      await desk(p).catch(() => null),
    )
    await p.screenshot({ path: path('failure-' + mode + '.png') }).catch(() => {})
    throw e
  } finally {
    await context.close()
  }
}

try {
  if (native) {
    const service = await serveProduction()
    try {
      await exercise('native', desktop, async (p) => {
        await p.goto(service.url + 'habitat.html?diagnostics#forge')
        const start = await settled(p, records[pot].sha256.glb)
        const edits = await nativeEdits(p)
        const click = await cycle(p)
        const motion = await orbit(p)
        return { initial: start.object, edits, click, orbit: motion, idle: await measureQuiet(p) }
      })
    } finally {
      await service.close()
    }
  }
  const site = await servePages()
  try {
    await exercise('pages', desktop, async (p) => {
      await p.goto(site.url)
      const link = p.locator('a[href="./habitat.html#forge"]')
      assert.equal(await link.count(), 1)
      // Capture the copy operation without replacing the operator's clipboard.
      await p.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (line) => {
              window.setupLine = line
            },
          },
        }),
      )
      await p.click('#agent-setup')
      const line = await p.evaluate(() => window.setupLine)
      assert.match(line, /forma.capabilities.json.*install sculta/)
      assert.ok(!line.includes('\n'))
      await p.goto(site.url + 'habitat.html?diagnostics#forge')
      const start = await settled(p, records[pot].sha256.glb)
      await review(p)
      assert.ok(await p.locator('#forge-code').evaluate((e) => e.readOnly))
      assert.ok(await p.locator(action('copy')).isVisible())
      assert.equal(await p.inputValue('#forge-code'), records[pot].source)
      await p.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async () => {
              throw Error('blocked')
            },
          },
        }),
      )
      await p.click(action('copy'))
      assert.equal(await p.inputValue('.forge-install textarea'), line)
      assert.equal(await p.inputValue('#forge-code'), records[pot].source)
      const data = await download(p, 'built-in.html')
      assert.equal(sha(data), sha(staticPlayer), 'CLI and browser export disagree')
      await select(p, pavilion)
      await p.click(action('enlarge'))
      await p.locator('.forge-lightbox img').evaluate((e) => e.decode())
      await snap(p, 'quad-verify')
      await p.click(action('close'))
      const placed = await place(p, pavilion)
      await p.click('#undo')
      await settled(p, start.object.digest)
      await p.click('#redo')
      await settled(p, placed.object.digest)
      await p.click(action('remove'))
      await settled(p, null)
      await p.click('#undo')
      await settled(p, placed.object.digest)
      await p.click('#redo')
      await settled(p, null)
      await select(p, pot)
      await place(p, pot)
      const handles = await lifetime(p)
      return {
        initial: start.object,
        replaced: placed.object,
        handles,
        orbit: await orbit(p),
        idle: await measureQuiet(p),
      }
    })
    assert.deepEqual(site.errors, [])
  } finally {
    await site.close()
  }

  const html = await readFile(path(app))
  const encoded = html.toString()
  const files = JSON.parse(encoded.match(/id="forma-world-resources">([^<]+)</)[1])
  const subset = Object.keys(files).filter((k) => k.startsWith(dir))
  assert.deepEqual(
    subset.sort(),
    [
      dir + 'apple-spindle.json',
      ...[pot, pavilion].flatMap((id) => ['.glb', '.json', '.quad.png'].map((s) => dir + id + s)),
    ].sort(),
  )
  const executableAssets = Object.keys(files).filter((k) =>
    /\.(?:wasm(?:\.gzip)?|zip|tar(?:\.gz)?|exe|dylib|so|dll)$/i.test(k),
  )
  // forged-desk uses night-atelier, which has no baked lightmap. Both the
  // textures and the Basis decoder must be absent from this offline fixture.
  assert.deepEqual(
    Object.keys(files).filter((key) => key.endsWith('.ktx2')),
    [],
  )
  assert.deepEqual(executableAssets.sort(), [
    '/plugins/material-matsynth/matsynth.wasm',
    '/plugins/material-matsynth/source.zip',
  ])
  for (const key of [...subset, ...executableAssets])
    assert.equal(sha(decodeResource(files[key], key)), sha(await readFile('public' + key)))
  const wasm = decodeResource(files['/plugins/material-matsynth/matsynth.wasm'], 'matsynth.wasm')
  assert.equal(wasm.length, 88577)
  const streams = Array.from(encoded.matchAll(/unpack\('([A-Za-z0-9+/=]+)'\)/g), (chunk) =>
    gunzipSync(Buffer.from(chunk[1], 'base64')),
  )
  assert.equal(streams.length, 2, 'expected both the offline stylesheet and player')
  for (const marker of [
    'sculta-macos-aarch64.tar.gz',
    'sculta.wasm',
    'node:child_process',
    'sculta-mcp',
  ]) {
    assert.ok(
      !encoded.includes(marker) && !streams.some((data) => data.includes(marker)),
      marker + ' leaked into the player',
    )
  }
  const appDigest = native
    ? report.runs.find((r) => r.mode === 'native').edits.at(-1).digest
    : records[pot].sha256.glb
  report.player = {
    name: app,
    bytes: html.length,
    sha256: sha(html),
    glb: appDigest,
    cliEqualsBrowser: true,
    matsynthBytes: wasm.length,
    scultaResources: subset,
    wasmAndArchives: executableAssets,
  }
  for (const [mode, device] of [
    ['file-desktop', desktop],
    ['file-phone', phone],
  ]) {
    await exercise(mode, device, async (p) => {
      await p.goto(pathToFileURL(path(app)).href + '?diagnostics')
      const start = await settled(p, appDigest)
      const click = await cycle(p)
      await p.click('#inspect')
      await p.click('[data-editor=forge]')
      await review(p)
      if (native) assert.match(await p.inputValue('#forge-code'), /knob_r = 11/)
      assert.ok(await p.locator('#forge-code').evaluate((e) => e.readOnly))
      await select(p, pavilion)
      await place(p, pavilion)
      await p.click('#hide')
      await settled(p, records[pavilion].sha256.glb)
      if (device === phone) await snap(p, 'phone-forged')
      await p.click('#undo')
      await settled(p, appDigest)
      return { initial: start.object, click, orbit: await orbit(p), idle: await measureQuiet(p) }
    })
  }
  await writeFile(path('verified.json'), JSON.stringify(report, null, 2) + '\n')
  if (deliver) {
    const photos = resolve('docs/habitat/sculta')
    const kit = resolve('deliverables/Habitat-Sculta')
    await mkdir(photos, { recursive: true })
    await mkdir(kit, { recursive: true })
    for (const file of [...Object.keys(report.images), 'verified.json'])
      await copyFile(path(file), resolve(photos, file))
    await copyFile(path('verified.json'), resolve(kit, 'verified.json'))
    await copyFile(path(app), resolve(kit, app))
    assert.equal(sha(await readFile(resolve(kit, app))), report.player.sha256)
    await writeFile(
      resolve(kit, 'SHA256SUMS'),
      report.player.sha256 +
        '  ' +
        app +
        '\n' +
        sha(await readFile(path('verified.json'))) +
        '  verified.json\n',
    )
  }
  console.log(report.player)
} finally {
  await browser.close()
}
