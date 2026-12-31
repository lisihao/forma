// Production and disconnected acceptance. --ci needs no model or Sculta.
// --native adds controlled HTTP completions + the real unmodified Sculta.
// --refine runs one short native + loopback creation/refinement/offline demo.
// --deliver keeps screenshots and the Apple-recorded app, never a fake provider.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { cpus } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { probeSculta } from './capabilities.mjs'
import { servePages } from './pages-static.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat as ready,
} from './habitat-gpu-check.mjs'
import {
  lamp,
  loopbackModel,
  modelName,
  prompt,
  warning,
} from '../tests/fixtures/ai-forge-loopback.mjs'

const ci = process.argv.includes('--ci')
const refine = process.argv.includes('--refine')
const deliver = process.argv.includes('--deliver')
const native = deliver || process.argv.includes('--native')
const scratch = resolve(refine ? 'test-results/ai-refine' : 'test-results/ai-forge')
await mkdir(scratch, { recursive: true })
const app = 'AI-Forged-App.html'
const linked = 'Loopback-App.html'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const run = (...args) => execFileSync(process.execPath, args, { maxBuffer: 64 * 1024 * 1024 })
const path = (name) => join(scratch, name)
const action = (key) => '[data-forge="' + key + '"]'
const desktop = { viewport: { width: 1520, height: 1090 }, deviceScaleFactor: ci ? 1 : 1.5 }
const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: ci ? 1 : 3,
}
const recording = JSON.parse(await readFile('public/plugins/forge-sculta/apple-spindle.json', 'utf8'))
const report = {
  date: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  platform: process.platform + '-' + process.arch,
  cpu: cpus()[0].model,
  node: process.version,
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  lock: sha(await readFile('package-lock.json')),
  native,
  images: {},
  runs: [],
}

async function production() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((done) => probe.close(done))
  const child = spawn(process.execPath, ['tools/serve.mjs'], {
    env: { ...process.env, FORMA_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const close = async () => {
    if (child.exitCode === null && !child.signalCode) {
      const end = once(child, 'exit')
      child.kill()
      await end
    }
  }
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('Production server stopped')
      }),
    ])
    return { url: 'http://127.0.0.1:' + port + '/', close }
  } catch (e) {
    await close()
    throw e
  }
}

async function snap(p, name) {
  if (!refine && !deliver && !process.argv.includes('--inspect')) return
  await ready(p)
  await p.mouse.move(0, 0)
  await p.evaluate(() => document.fonts.ready)
  const overflow = await p.evaluate(() => {
    const issues = []
    if (document.documentElement.scrollWidth > innerWidth) issues.push('page')
    for (const el of document.querySelectorAll(
      '.forge button,.forge select,.forge .forge-title,.forge .forge-cases,.forge summary',
    )) {
      const box = el.getBoundingClientRect()
      if (
        box.width &&
        (box.right > innerWidth + 0.5 || box.left < -0.5 || el.scrollWidth > el.clientWidth + 1)
      )
        issues.push(el.textContent.slice(0, 50))
    }
    return issues
  })
  assert.deepEqual(overflow, [], name + ' has clipped controls')
  const png = await p.screenshot({ animations: 'disabled' })
  const bytes = execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '95', '-o', '-', '--', '-'], {
    input: png,
    maxBuffer: 32 * 1024 * 1024,
  })
  assert.ok(bytes.length > 20000)
  await writeFile(path(name + '.webp'), bytes)
  report.images[name + '.webp'] = { bytes: bytes.length, sha256: sha(bytes) }
}

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
report.chrome = browser.version()
async function visit(mode, device, url, fn) {
  const offline = mode.startsWith('file')
  const context = await browser.newContext({
    ...device,
    locale: 'zh-CN',
    offline,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(ci ? 100000 : 60000)
  const counts = { http: 0, models: 0, native: 0, notFound: 0, scriptErrors: 0, consoleErrors: 0 }
  const errors = []
  p.on('pageerror', (e) => {
    counts.scriptErrors++
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      counts.consoleErrors++
      errors.push(m.text().slice(0, 320))
    }
  })
  p.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    counts.http++
    const { pathname } = new URL(r.url())
    if (pathname.includes('/api/')) counts.models++
    if (pathname.includes('/__forma/sculta')) counts.native++
    if (offline || (mode === 'pages' && !pathname.startsWith('/forma/'))) errors.push(r.url())
  })
  p.on('response', (r) => {
    if (r.status() === 404) counts.notFound++
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  try {
    await p.goto(url)
    await ready(p)
    const value = await fn(p)
    if (offline) assert.equal(counts.http, 0)
    if (offline || mode === 'pages') {
      assert.equal(counts.models, 0)
      assert.equal(counts.native, 0)
    }
    assert.equal(counts.notFound, 0)
    assert.deepEqual(errors, [])
    assert.deepEqual((await state(p)).plugins, [])
    report.runs.push({ mode, ...device, counts, ...value })
    console.log(mode, counts, value.idle)
  } catch (e) {
    console.error(
      mode,
      errors,
      await p
        .locator('.forge')
        .innerText({ timeout: 400 })
        .catch(() => ''),
      await state(p)
        .then(({ workspace, projection, ...other }) => other)
        .catch(() => null),
    )
    await p.screenshot({ path: path('failed-' + mode + '.png') }).catch(() => {})
    throw e
  } finally {
    await context.close()
  }
}

async function state(p) {
  const value = await p.evaluate(async () => {
    const { stage, revision, spec, facts, line, workspace, archive, pluginErrors } = window.__habitat
    const w = spec.widgets?.find((w) => w.type === 'forge')
    return {
      revision,
      // Workspace.save() projects numeric state. Two designs can both have
      // turn=0 and custom=1, so include the authoritative Studio declaration.
      workspace: Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(JSON.stringify({ workspace, archive })),
          ),
        ),
      ).join('-'),
      projection: JSON.stringify(workspace),
      facts,
      line,
      object: stage.widgets.forge,
      turn: w?.config?.turn,
      coords: stage.coords,
      frames: stage.metrics.frames,
      shadows: stage.metrics.shadowUpdates,
      yaw: stage.yaw,
      handles: window.liveGL,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
      plugins: pluginErrors,
    }
  })
  assert.equal(value.gl, 0)
  return value
}
async function settled(p, digest) {
  await p.waitForFunction((digest) => {
    const w = window.__habitat?.stage?.widgets.forge
    return digest === null
      ? !w
      : w?.phase === 'ready' &&
          w.meshes > 0 &&
          w.finished === w.meshes &&
          (!digest || w.digest === digest)
  }, digest)
  await ready(p)
  const s = await state(p)
  assert.deepEqual(s.plugins, [])
  if (digest) assert.equal(s.object.digest, digest)
  return s
}

async function inspect(p) {
  if (!(await p.isVisible('[data-editor=forge]'))) await p.click('#inspect')
  if (!(await p.isVisible('.forge'))) await p.click('[data-editor=forge]')
  await review(p)
}
async function review(p, phase = 'review') {
  await p.waitForFunction(() =>
    ['review', 'error'].includes(document.querySelector('.forge')?.dataset.phase),
  )
  assert.equal(await p.getAttribute('.forge', 'data-phase'), phase, await p.innerText(action('status')))
  if (phase === 'review')
    assert.equal(
      await p
        .locator(action('quad') + ' img')
        .evaluate((img) => img.complete && img.naturalWidth === 896 && img.naturalHeight === 896),
      true,
    )
}
async function approve(p, digest) {
  const before = await state(p)
  assert.match(await p.innerText(action('place')), /^确认(放上桌|替换)$/)
  assert.ok((await p.locator('.forge-cases button').count()) >= 4)
  assert.equal(await p.innerText(action('lint')), '通过')
  assert.match(await p.innerText(action('topology')), /水密/)
  const start = await p.evaluate(() => performance.now())
  await p.click(action('place'))
  const after = await settled(p, digest)
  assert.equal(after.revision, before.revision + 1)
  assert.notEqual(after.workspace, before.workspace)
  if (!before.object) assert.notEqual(after.projection, before.projection)
  assert.equal(await p.isEnabled(action('place')), false)
  return { ...after, approveToSettledMs: await p.evaluate((t) => performance.now() - t, start) }
}
async function point(p, key, touch = false, offsetY = 0) {
  await ready(p)
  const pos = (await state(p)).coords[key]
  assert.ok(pos?.visible, key + ' must be visible')
  const box = await p.locator('#scene').boundingBox()
  if (touch) await p.touchscreen.tap(box.x + pos.x, box.y + pos.y + offsetY * box.height)
  else await p.mouse.click(box.x + pos.x, box.y + pos.y + offsetY * box.height)
  await ready(p)
}
async function clickObject(p, touch = false, offsetY = 0) {
  const before = await settled(p)
  await point(p, 'widget/forge', touch, offsetY)
  const clicked = await settled(p)
  assert.equal(clicked.revision, before.revision + 1, '3D click did not commit once')
  assert.equal(clicked.turn, (before.turn + 1) % 8)
  assert.notEqual(clicked.projection, before.projection)
  if (clicked.object.click === 'turn') assert.notEqual(clicked.object.yaw, before.object.yaw)
  if (clicked.object.click === 'lift')
    assert.ok(Math.abs(clicked.object.lift - before.object.lift) > 0.09)
  if (clicked.object.click === 'glow') assert.notEqual(clicked.object.glow, before.object.glow)
  if (clicked.object.click === 'tilt') assert.notEqual(clicked.object.tilt, before.object.tilt)
  await p.click('#undo')
  const restored = await settled(p)
  assert.equal(restored.workspace, before.workspace)
  assert.deepEqual(restored.object, before.object)
  return { before: before.object, clicked: clicked.object, oneUndo: true }
}
async function orbit(p) {
  const before = await settled(p)
  const box = await p.locator('#scene').boundingBox()
  const x = box.x + box.width * 0.14,
    y = box.y + box.height * 0.32
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 48, y + 12, { steps: 8 })
  await p.mouse.up()
  const after = await settled(p)
  assert.ok(Math.abs(before.yaw - after.yaw) > 0.1)
  assert.ok(after.frames > before.frames)
  assert.equal(before.shadows, after.shadows)
  assert.equal(before.revision, after.revision)
  return { frames: after.frames - before.frames, shadowUpdates: after.shadows - before.shadows }
}
async function download(p, name) {
  await p.click('#export')
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  await d.saveAs(path(name))
  const html = await readFile(path(name))
  const envelope = JSON.parse(html.toString().match(/id="portable">([^<]*)</)[1])
  const saved = path(name + '.json')
  await writeFile(saved, JSON.stringify(envelope))
  assert.equal(sha(run('tools/habitat.mjs', 'pack', saved)), sha(html), 'CLI export differs')
  assert.ok(!html.includes('fixture-only'))
  return { name, bytes: html.length, sha256: sha(html), cliMatches: true }
}

async function taskLink(p) {
  // Three real table edits, then the final book in 3D. The lamp must track
  // the same projection in both views, including on the way back.
  await p.click('#home')
  await ready(p)
  await p.click('#table')
  for (const id of ['cover', 'print', 'post'])
    await p.check('#tasks-table [data-id=' + id + '] input[type=checkbox]')
  assert.match(await p.innerText('[data-widget=forge] button'), /未触发/)
  await p.click('#enter')
  const before = await settled(p)
  assert.equal(before.facts.pending, 1)
  assert.equal(before.object.active, false)
  await point(p, 'task/edit')
  const after = await settled(p)
  assert.equal(after.facts.pending, 0)
  assert.equal(after.object.active, true)
  assert.notEqual(after.object.glow, before.object.glow)
  assert.equal(after.line, recording.app.rule.message)
  await p.click('#undo')
  assert.equal((await settled(p)).workspace, before.workspace)
  for (let i = 0; i < 3; i++) await p.click('#undo')
  const restored = await settled(p)
  assert.equal(restored.facts.pending, 4)
  assert.equal(restored.object.active, false)
  return {
    pending: [1, 0, restored.facts.pending],
    glow: [before.object.glow, after.object.glow, restored.object.glow],
    line: after.line,
  }
}

async function budgetLink(p, capture = false) {
  await p.click('#home')
  const before = await settled(p)
  assert.ok(before.facts.over > 0 && before.object.active)
  assert.equal(before.line, warning)
  assert.equal(before.object.glow, 'ffa126')
  assert.equal(before.object.litMeshes, 1)
  assert.ok(before.object.tilt < 0)
  await point(p, 'entry/camera')
  const ok = await settled(p)
  assert.equal(ok.facts.over, 0)
  assert.equal(ok.object.active, false)
  assert.equal(ok.object.tilt, 0)
  assert.equal(ok.object.glow, '000000')
  assert.notEqual(ok.line, warning)
  await point(p, 'entry/camera')
  const back = await settled(p)
  assert.equal(back.facts.over, before.facts.over)
  assert.deepEqual(back.object, before.object)
  assert.equal(back.line, warning)
  if (capture) {
    await p.waitForSelector('#feedback', { state: 'hidden' })
    await snap(p, 'rule-linked-object')
  }
  return {
    over: [before.facts.over, ok.facts.over, back.facts.over],
    off: ok.object,
    on: back.object,
    line: back.line,
  }
}

async function pages(p) {
  const initial = await settled(p, null)
  await inspect(p)
  assert.ok(await p.locator('#forge-prompt').evaluate((t) => t.readOnly))
  assert.equal(await p.isVisible(action('generate')), false)
  await p.click(action('replay'))
  await review(p)
  assert.equal((await state(p)).workspace, initial.workspace)
  assert.equal(await p.inputValue('#forge-prompt'), recording.app.receipt.prompt)
  assert.equal(
    await p.locator(action('bill') + ' details').count(),
    recording.app.receipt.attempts.length,
  )
  assert.equal(await p.innerText(action('bill') + ' pre'), recording.app.receipt.attempts[0].error)
  const placed = await approve(p, recording.app.glb)
  assert.equal(placed.object.when, recording.app.rule.when)
  await p.click('#undo')
  assert.equal((await settled(p, null)).workspace, initial.workspace)
  await p.click('#redo')
  assert.equal((await settled(p, recording.app.glb)).workspace, placed.workspace)
  await review(p)
  await p.click(action('frame'))
  await ready(p)
  await p.locator('#widget-editor').evaluate((el) => {
    const tabs = el.querySelector('.forge-designs').getBoundingClientRect()
    el.scrollTop += tabs.top - el.getBoundingClientRect().top - 14
  })
  await snap(p, 'repair-receipt')
  const file = await download(p, app)
  await p.click('#hide')
  const click = await clickObject(p)
  const link = await taskLink(p)
  return {
    recorded: recording.app.receipt,
    placed: placed.object,
    placementUndo: true,
    file,
    click,
    link,
    orbit: await orbit(p),
    idle: await measureQuiet(p),
  }
}

async function offline(p, device, mock = false) {
  const start = await settled(p, mock ? undefined : recording.app.glb)
  assert.ok(start.object.when)
  await inspect(p)
  assert.equal(await p.isVisible(action('generate')), false)
  assert.equal(await p.locator('#forge-prompt').evaluate((t) => t.readOnly), true)
  assert.ok((await p.locator('.forge-cases button').count()) >= 4)
  assert.equal(await p.locator(action('parts') + ' li').count(), start.object.meshes)
  await p.click(action('frame'))
  await ready(p)
  if (device === phone) {
    await p.locator('#widget-editor').evaluate((el) => (el.scrollTop = 0))
    await snap(p, 'phone-ai-forge')
  }
  await p.click('#hide')
  const click = await clickObject(p, !!device.hasTouch)
  const link = device === phone ? undefined : mock ? await budgetLink(p) : await taskLink(p)
  const motion = await orbit(p)
  const idle = await measureQuiet(p)
  if (device !== phone) {
    await inspect(p)
    const before = await settled(p)
    await p.click(action('remove'))
    await settled(p, null)
    await p.click('#undo')
    assert.equal((await settled(p, before.object.digest)).workspace, before.workspace)
  }
  return { initial: start.object, click, link, orbit: motion, idle }
}

async function selectModel(p, mock) {
  await inspect(p)
  await p.waitForSelector('#forge-prompt:not([readonly])')
  await p.selectOption(action('model'), 'openai-compat')
  for (const [key, value] of Object.entries({
    baseUrl: mock.baseUrl,
    model: modelName,
    apiKey: 'fixture-only',
  }))
    await p.fill('[data-setting=' + key + ']', value)
}

async function generate(p, mock, drafts, ok = true) {
  const before = await state(p)
  const initial = mock.requests.length
  mock.queue(...drafts)
  if (await p.isVisible(action('new'))) await p.click(action('new'))
  await p.fill('#forge-prompt', prompt)
  assert.ok(!(await p.isEnabled(action('place'))))
  const start = await p.evaluate(() => performance.now())
  const [response] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/forma/sculta/generate')),
    p.click(action('generate')),
  ])
  const result = await response.json()
  assert.equal(response.status(), 200)
  assert.equal(result.ok, ok, result.error)
  await review(p, ok ? 'review' : 'error')
  assert.equal((await state(p)).workspace, before.workspace)
  assert.equal((await state(p)).revision, before.revision)
  const receipt = ok ? result.app.receipt : result.receipt
  const turns = mock.requests.slice(initial)
  assert.equal(turns.length, drafts.length)
  assert.equal(receipt.attempts.length, turns.length)
  assert.equal(await p.locator(action('bill') + ' details').count(), turns.length)
  assert.equal(await p.isEnabled(action('place')), ok)
  for (const [index, turn] of turns.entries()) {
    assert.equal(turn.url, '/v1/chat/completions')
    assert.ok(turn.authenticated)
    assert.equal(turn.body.model, modelName)
    assert.equal(turn.body.max_tokens, 4096)
    const content = turn.body.messages.at(-1).content
    assert.ok(content.includes(prompt))
    assert.doesNotMatch(content, /fixture-only|复古胶片相机|房租/)
    if (index)
      assert.ok(
        content.includes(JSON.stringify(receipt.attempts[index - 1].error)),
        'repair did not receive exact diagnostic',
      )
  }
  if (ok) {
    assert.equal(await p.inputValue('#forge-code'), drafts.findLast((d) => d.source).source)
    assert.equal(
      await p.locator(action('parts') + ' li').count(),
      drafts.findLast((d) => d.materials).materials.length,
    )
    assert.ok(await p.innerText(action('parts')).then((t) => t.includes('brushed_steel / brass')))
    assert.deepEqual(
      result.checks.map((c) => c.observed),
      [false, true, true, true],
    )
  } else assert.equal(await p.isVisible(action('quad')), false)
  return {
    receipt,
    previewMs: await p.evaluate((t) => performance.now() - t, start),
    digest: result.app?.glb,
  }
}

async function lifetime(p, mock) {
  const samples = { brass: [], copper: [], removed: [], disabled: [] }
  function record(key, s) {
    assert.equal(Object.keys(s.handles).length, 10)
    samples[key].push(s.handles)
  }
  for (let i = 0; i < 6; i++) {
    for (const variant of [0, 1]) {
      const preview = await generate(p, mock, [lamp(variant)])
      const placed = await approve(p, preview.digest)
      record(variant ? 'copper' : 'brass', placed)
    }
    const approved = await state(p)
    await p.click(action('remove'))
    record('removed', await settled(p, null))
    await p.click('#undo')
    assert.equal((await settled(p, approved.object.digest)).workspace, approved.workspace)
    await p.click('#plugins')
    await p.click('[data-toggle=forge-sculta]')
    const disabled = await settled(p, null)
    assert.equal(disabled.workspace, approved.workspace)
    assert.notEqual(disabled.line, warning)
    record('disabled', disabled)
    await p.click('[data-toggle=forge-sculta]')
    const enabled = await settled(p, approved.object.digest)
    assert.equal(enabled.line, warning)
    await selectModel(p, mock)
  }
  for (const [key, points] of Object.entries(samples))
    for (const point of points.slice(2)) assert.deepEqual(point, points[1], key + ' GL object drift')
  return { cycles: 6, liveGenerations: 12, stableAfterWarmup: true, samples }
}

async function live(p, mock) {
  const initial = await settled(p, null)
  await selectModel(p, mock)
  const broken = {
    ...lamp(),
    source: 'open_sheet = sheet([[(0,0,0),(1,0,0)],[(0,1,0),(1,1,0)]],open=true)',
  }
  const illegal = { ...lamp(1), rule: { ...lamp(1).rule, when: 'unseen_metric > 0' } }
  const first = await generate(p, mock, [
    broken,
    { source: lamp().source, materials: lamp().materials },
  ])
  assert.match(first.receipt.attempts[0].error, /WT=false/)
  assert.equal(first.receipt.attempts[0].stage, 'geometry')
  const placed = await approve(p, first.digest)
  assert.equal(placed.object.finished, 16)
  assert.deepEqual(placed.object.finishes, ['brushed_steel', 'granite', 'oak', 'porcelain'])
  await p.click('#undo')
  assert.equal((await settled(p, null)).workspace, initial.workspace)
  await p.click('#redo')
  assert.equal((await settled(p, first.digest)).workspace, placed.workspace)
  await review(p)
  await p.click(action('frame'))
  await ready(p)
  // A successful endpoint can be selected again in this plugin session.
  // Secret fields never travel with a preset, even when revisiting it.
  await p.selectOption(action('model'), 'device')
  await p.selectOption(action('model'), 'recent-0')
  assert.equal(await p.inputValue('[data-setting=baseUrl]'), mock.baseUrl)
  assert.equal(await p.inputValue('[data-setting=model]'), modelName)
  assert.equal(await p.inputValue('[data-setting=apiKey]'), '')
  await p.fill('[data-setting=apiKey]', 'fixture-only')
  const second = await generate(p, mock, [illegal, { rule: lamp(1).rule }])
  assert.match(second.receipt.attempts[0].error, /unseen_metric/)
  assert.equal(second.receipt.attempts[0].stage, 'rule')
  assert.notEqual(second.digest, first.digest)
  await p.locator('#widget-editor').evaluate((el) => (el.scrollTop = 0))
  await snap(p, 'prompt-to-preview')
  await approve(p, second.digest)
  const reject = { source: broken.source, materials: broken.materials }
  const abort = await generate(p, mock, [broken, reject, reject], false)
  assert.deepEqual(
    abort.receipt.attempts.map((a) => a.stage),
    ['geometry', 'geometry', 'geometry'],
  )
  assert.equal((await settled(p)).object.digest, second.digest)
  await p.click('#undo')
  assert.equal((await settled(p, first.digest)).workspace, placed.workspace)
  await review(p)
  const file = await download(p, linked)
  await p.click('#hide')
  const click = await clickObject(p)
  const link = await budgetLink(p, true)
  const motion = await orbit(p)
  const idle = await measureQuiet(p)
  await selectModel(p, mock)
  const handles = await lifetime(p, mock)
  const before = await state(p)
  const count = mock.requests.length
  mock.queue('hold')
  await p.fill('#forge-prompt', prompt)
  await p.click(action('generate'))
  for (let i = 0; i < 150 && mock.requests.length === count; i++) await p.waitForTimeout(20)
  assert.equal(mock.requests.length, count + 1)
  await p.click(action('cancel'))
  await p.click(action('replay'))
  await review(p)
  assert.equal((await state(p)).workspace, before.workspace)
  assert.equal(mock.requests.length, count + 1)
  assert.ok((await p.innerText(action('bill'))).includes(recording.app.receipt.prompt))
  return {
    provider: 'scripted loopback HTTP, no inference or token counts',
    calls: mock.requests.length,
    first,
    second,
    abort,
    placementUndo: true,
    presetWithoutKey: true,
    approveToSettledMs: placed.approveToSettledMs,
    cancelWithoutRetry: true,
    click,
    link,
    file,
    orbit: motion,
    idle,
    handles,
  }
}

// A separate, explicit holdout. Send only the request text. The expected
// behavior stays in Node and never participates in planning or repair.
async function onDevice(target) {
  const cases = JSON.parse(await readFile('tests/fixtures/ai-forge-holdout.json', 'utf8'))
  assert.equal(cases.length, 3)
  const probe = await probeSculta()
  assert.equal(probe.status, 'available', probe.next)
  const status = JSON.parse(
    execFileSync('.local/model-planner', [], {
      input: '{"mode":"status"}',
      encoding: 'utf8',
      timeout: 15000,
    }),
  )
  assert.equal(status.available, true, status.error)
  report.plannerSha256 = sha(await readFile('.local/model-planner'))
  report.executable = { version: probe.version, sha256: sha(await readFile(probe.path)) }
  report.native = true
  await mkdir(target)
  const service = await production()
  try {
    for (const [i, spec] of cases.entries()) {
      await visit('apple-' + (i + 1), desktop, service.url + 'habitat.html?diagnostics', async (p) => {
        const initial = await settled(p, null)
        await inspect(p)
        await p.waitForSelector('#forge-prompt:not([readonly])')
        await p.selectOption(action('model'), 'device')
        await p.fill('#forge-prompt', spec.prompt)
        const [response] = await Promise.all([
          p.waitForResponse((r) => r.url().endsWith('/api/forma/sculta/generate'), { timeout: 430000 }),
          p.click(action('generate')),
        ])
        const result = await response.json()
        await writeFile(join(target, 'response-' + (i + 1) + '.json'), JSON.stringify(result))
        assert.equal(response.status(), 200)
        const receipt = result.ok ? result.app.receipt : result.receipt
        assert.equal(receipt.provider, 'device')
        assert.equal(receipt.prompt, spec.prompt)
        await review(p, result.ok ? 'review' : 'error')
        assert.equal((await state(p)).workspace, initial.workspace)
        assert.equal(await p.locator(action('bill') + ' details').count(), receipt.attempts.length)
        if (!result.ok) {
          assert.ok(!(await p.isEnabled(action('place'))))
          return { ok: false, receipt, error: result.error, unchanged: true }
        }
        const source = await p.inputValue('#forge-code')
        const placed = await approve(p, result.app.glb)
        await p.click('#undo')
        assert.equal((await settled(p, null)).workspace, initial.workspace)
        await p.click('#redo')
        assert.equal((await settled(p, result.app.glb)).workspace, placed.workspace)
        await review(p)
        await p.click(action('frame'))
        await ready(p)
        await p.screenshot({
          path: join(target, 'preview-' + (i + 1) + '.png'),
          animations: 'disabled',
        })
        await p.click('#hide')
        const click = await clickObject(p)
        await p.click('#home')
        const before = await settled(p)
        await point(p, spec.metric === 'pending' ? 'task/edit' : 'entry/camera')
        const after = await settled(p)
        assert.notEqual(before.facts[spec.metric], after.facts[spec.metric])
        const { rule } = result.app
        const mismatches = ['metric', 'op', 'threshold', 'color', 'message'].filter(
          (k) => k in spec && rule[k] !== spec[k],
        )
        if (spec.click !== result.app.click) mismatches.push('click')
        if ([...spec.actions].sort().join() !== [...rule.actions].sort().join())
          mismatches.push('actions')
        const [[from, initialTrigger], [to, finalTrigger]] = spec.observations
        assert.equal(before.facts[spec.metric], from)
        assert.equal(after.facts[spec.metric], to)
        assert.notEqual(initialTrigger, finalTrigger)
        if (before.object.active !== initialTrigger || after.object.active !== finalTrigger)
          mismatches.push('trigger')
        for (const effect of spec.actions) {
          const key = effect === 'spin' ? 'yaw' : effect
          if (before.object[key] === after.object[key]) mismatches.push('observed ' + effect)
        }
        const [on, off] = initialTrigger ? [before, after] : [after, before]
        if (spec.message && (on.line !== spec.message || off.line === spec.message))
          mismatches.push('observed guide')
        await p.click('#undo')
        assert.equal((await settled(p)).workspace, before.workspace)
        return {
          ok: true,
          app: result.app,
          source,
          checks: result.checks,
          click,
          undo: true,
          change: {
            before: before.object,
            after: after.object,
            from: before.facts[spec.metric],
            to: after.facts[spec.metric],
            guide: [before.line, after.line],
          },
          expected: spec,
          mismatches,
          idle: await measureQuiet(p),
        }
      })
      assert.equal(report.runs.at(-1).counts.models, 1)
      await writeFile(join(target, 'browser-apple.json'), JSON.stringify(report, null, 2) + '\n')
    }
  } finally {
    await service.close()
  }
}

// The port supplies scripted patches only. All geometry, pixels, adoption,
// clicks and undo/redo below run through the shipped application.
async function refinement() {
  const probe = await probeSculta()
  assert.equal(probe.status, 'available', probe.next)
  report.native = true
  report.executable = { version: probe.version, sha256: sha(await readFile(probe.path)) }
  const mock = await loopbackModel()
  const service = await production()
  const name = 'Beacon.html'
  const draft = lamp()
  draft.materials.find((m) => m.part === 'stripe').emitter = true
  const patch = {
    source: draft.source
      .replace('(25,24),(22,47)', '(21,24),(20,28),(16,31),(13,47)')
      .replace('(22,47),(20,62)', '(13,47),(11,62)')
      .replace('(20,62),(17,85)', '(11,62),(10,78),(14,85)'),
    materials: [
      { part: 'foot', matter: 'oak' },
      { part: 'base', tint: 'natural' },
      { part: 'stripe', emitter: false },
    ],
  }
  let approved
  async function turn(p, text, ...responses) {
    const before = await state(p)
    mock.queue(...responses)
    await p.fill('#forge-prompt', text)
    const [res] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/api/forma/sculta/generate')),
      p.click(action('generate')),
    ])
    const result = await res.json()
    assert.ok(result.ok, result.error)
    await review(p)
    assert.equal((await state(p)).workspace, before.workspace)
    assert.equal(await p.locator('[data-check]').count(), 4)
    assert.equal(result.app.receipt.attempts.length, responses.length)
    assert.ok(result.app.receipt.attempts.every((a) => a.usage === null))
    return result.app
  }
  async function photograph(p, name, anchor) {
    await p.waitForSelector('#feedback', { state: 'hidden' })
    await p.locator('#widget-editor').evaluate((el, anchor) => {
      el.scrollTop +=
        el.querySelector(anchor).getBoundingClientRect().top - el.getBoundingClientRect().top - 12
    }, anchor)
    await snap(p, name)
  }
  try {
    await visit('refine-loopback', desktop, service.url + 'habitat.html?diagnostics', async (p) => {
      await selectModel(p, mock)
      const first = await turn(p, prompt, draft)
      const placed = await approve(p, first.glb)
      assert.equal(placed.object.finished, 16)
      assert.deepEqual(placed.object.litParts.sort(), ['lens', 'stripe'])
      await p.click(action('frame'))
      await photograph(p, 'initial', '.forge-review')
      assert.equal(await p.getAttribute(action('refine'), 'aria-pressed'), 'true')
      approved = await turn(
        p,
        '把底座换成旧木头，灯身做细一点，只让灯芯亮，保留原来的预算规则。',
        patch,
      )
      assert.equal(approved.receipt.mode, 'refine')
      assert.equal(approved.receipt.verification.rule.intent, 'passed')
      assert.notEqual(approved.glb, first.glb)
      assert.deepEqual(approved.rule, first.rule)
      assert.equal(approved.click, first.click)
      assert.equal(approved.materials.find((m) => m.part === 'foot').matter, 'oak')
      const context = JSON.parse(mock.requests[1].body.messages[1].content.match(/^当前作品 (.+)$/m)[1])
      assert.deepEqual(context, { ...draft, parts: context.parts })
      assert.deepEqual(context.parts.sort(), draft.materials.map((m) => m.part).sort())
      await p.click(action('trial'))
      assert.equal(await p.getAttribute(action('trial'), 'data-turn'), '1')
      assert.equal((await state(p)).workspace, placed.workspace)
      await p.click('.forge-cases [data-active=true]')
      const replaced = await approve(p, approved.glb)
      assert.deepEqual(replaced.object.litParts, ['lens'])
      assert.equal(replaced.object.finished, 16)
      await photograph(p, 'refined', '.forge-review')
      await p.click('#undo')
      assert.equal((await settled(p, first.glb)).workspace, placed.workspace)
      await p.click('#redo')
      assert.equal((await settled(p, approved.glb)).workspace, replaced.workspace)
      await review(p)

      const rule = {
        ...draft.rule,
        metric: 'pending',
        op: '<',
        threshold: 4,
        when: 'pending < 4',
        actions: ['lift', 'glow'],
        message: '还有不到四项待办。',
      }
      const wrong = { ...rule, op: '==', threshold: 3, when: 'pending == 3' }
      const corrected = await turn(p, '待办少于 4 项时升起并亮灯。', { rule: wrong }, { rule })
      const { attempts, verification } = corrected.receipt
      assert.match(attempts[0].error, /pending=2.*不触发/)
      assert.equal(attempts[1].repair, 'rule')
      assert.equal(verification.rule.intent, 'repaired')
      assert.match(mock.requests[3].body.messages[1].content, /pending=2[\s\S]*仅修复规则/)
      assert.equal(corrected.glb, approved.glb)
      assert.deepEqual(corrected.materials, approved.materials)
      for (const value of [4, 3, 2]) {
        const sample = '.forge-cases [data-value="' + value + '"]'
        await p.click(sample)
        assert.equal(await p.getAttribute(action('trial'), 'data-active'), String(value < 4))
      }
      await photograph(p, 'rule-proof', action('trial'))
      await approve(p, corrected.glb)
      await p.click('#hide')
      await p.click('#home')
      const transitions = []
      for (const task of [null, 'edit', 'cover']) {
        if (task) await point(p, 'task/' + task)
        const { facts, object } = await settled(p)
        transitions.push([facts.pending, object.active, object.lift > 0.1])
      }
      assert.deepEqual(transitions, [
        [4, false, false],
        [3, true, true],
        [2, true, true],
      ])
      // Undo the two task edits and the rule experiment, export the refined budget lamp.
      for (let i = 0; i < 3; i++) await p.click('#undo')
      assert.equal((await settled(p)).workspace, replaced.workspace)
      const file = await download(p, name)
      assert.equal(mock.requests.length, 4)
      assert.ok(
        mock.requests.every((r) => r.authenticated && !JSON.stringify(r.body).includes('fixture-only')),
      )
      return {
        provider: 'scripted loopback, no inference',
        calls: mock.requests.length,
        first: first.receipt,
        refined: approved.receipt,
        repaired: corrected.receipt,
        transitions,
        file,
      }
    })
  } finally {
    await service.close()
    await mock.close()
  }
  await visit('file-refine', desktop, pathToFileURL(path(name)).href + '?diagnostics', async (p) => {
    const start = await settled(p, approved.glb)
    assert.deepEqual(start.object.litParts, ['lens'])
    const saved = await p.evaluate(
      () => window.__habitat.spec.widgets.find((w) => w.type === 'forge').config.app,
    )
    assert.deepEqual(saved, approved)
    await inspect(p)
    assert.equal(await p.inputValue('#forge-code'), patch.source)
    assert.equal(await p.isVisible(action('generate')), false)
    await p.click('#hide')
    // The tilted, tapered stem is off the bounding-box center. Click its
    // visible oak foot in the fixed desktop home view.
    return {
      object: start.object,
      click: await clickObject(p, false, 0.09),
      budget: await budgetLink(p),
    }
  })
  await writeFile(path('verified.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(report.runs[0].file, report.runs[0].transitions)
}

async function regression() {
  if (native) {
    const probe = await probeSculta()
    assert.equal(probe.status, 'available', probe.next)
    report.executable = { version: probe.version, sha256: sha(await readFile(probe.path)) }
    const mock = await loopbackModel()
    const service = await production()
    try {
      await visit('live-loopback', desktop, service.url + 'habitat.html?diagnostics', (p) =>
        live(p, mock),
      )
    } finally {
      await service.close()
      await mock.close()
    }
    await visit('file-loopback', desktop, pathToFileURL(path(linked)).href + '?diagnostics', (p) =>
      offline(p, desktop, true),
    )
  }
  const site = await servePages()
  try {
    await visit('pages', desktop, site.url + 'habitat.html?diagnostics', pages)
    assert.deepEqual(site.errors, [])
  } finally {
    await site.close()
  }
  for (const [mode, device] of [
    ['file-desktop', desktop],
    ['file-phone', phone],
  ])
    await visit(mode, device, pathToFileURL(path(app)).href + '?diagnostics', (p) => offline(p, device))
  const inventory = spawnSync(process.execPath, ['tools/ai-forge-audit.mjs', path(app)], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (inventory.error) throw inventory.error
  assert.ok(inventory.stdout, inventory.stderr || 'Missing binary inventory')
  const audit = JSON.parse(inventory.stdout)
  assert.equal(inventory.status, 0, JSON.stringify(audit.findings))
  assert.equal(audit.ok, true)
  report.audit = {
    trackedFiles: audit.tracked.count,
    resources: audit.resources.length,
    binaries: audit.tracked.binaries,
    compressed: audit.compressed,
    findings: audit.findings,
    limitations: audit.limitations,
  }
  report.artifact = {
    name: app,
    sha256: audit.html.sha256,
    bytes: audit.html.bytes,
    origin: 'Apple Foundation Models recording, replayed in the production Pages build',
  }
  await writeFile(path('verified.json'), JSON.stringify(report, null, 2) + '\n')
  if (deliver) {
    const docs = resolve('docs/habitat/ai-forge'),
      kit = resolve('deliverables/Habitat-AI-Forge')
    await mkdir(docs, { recursive: true })
    await mkdir(kit, { recursive: true })
    assert.equal(Object.keys(report.images).length, 4)
    for (const name of [...Object.keys(report.images), 'verified.json'])
      await copyFile(path(name), join(docs, name))
    for (const name of [app, 'verified.json']) await copyFile(path(name), join(kit, name))
    assert.equal(sha(await readFile(join(kit, app))), report.artifact.sha256)
    await writeFile(
      join(kit, 'SHA256SUMS'),
      report.artifact.sha256 +
        '  ' +
        app +
        '\n' +
        sha(await readFile(path('verified.json'))) +
        '  verified.json\n',
    )
  }
  console.log(report.artifact)
}
try {
  if (refine) await refinement()
  else if (process.argv.includes('--device')) {
    if (process.argv.length !== 4 || process.argv[2] !== '--device')
      throw Error('node tools/ai-forge-check.mjs --device NEW_OUTPUT_DIR')
    await onDevice(resolve(process.argv[3]))
  } else await regression()
} finally {
  await browser.close()
}
