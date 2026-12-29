/** Real Chrome acceptance against the built site and its downloaded offline recipient. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { tsImport } from 'tsx/esm/api'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const deliver = process.argv.includes('--deliver')
const ci = process.argv.includes('--ci')
await mkdir('test-results', { recursive: true })
const dir = await mkdtemp(resolve('test-results/world-planner-'))
const out = resolve(deliver ? 'deliverables/Habitat-Q4E2-IntentPlanner' : 'test-results/world-planner')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const asset = 'asset://nvidia-simready/appliance_kettle_electric_a01@1'
const fixture = (await tsImport('../tests/simready-fixture.ts', import.meta.url)).syntheticGlb()
const fixtureHash = sha(fixture)
const site = await servePages()
// A real local HTTP transport with intentionally scripted replies. No model is running.
const captured = []
const stub = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', new URL(site.url).origin)
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end()
  let text = ''
  for await (const chunk of req) text += chunk
  captured.push({ body: JSON.parse(text), sendsKey: !!req.headers.authorization })
  const plan = { steps: [{ op: 'query', target: 'desk_cup' }] }
  const content = JSON.stringify(captured.length === 1 ? { ...plan, unsafe: true } : plan)
  res.end(
    JSON.stringify({
      model: 'loopback-fixture',
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 24, completion_tokens: 11 },
    }),
  )
})
await new Promise((resolve, reject) => stub.once('error', reject).listen(0, '127.0.0.1', resolve))
const loopback = 'http://127.0.0.1:' + stub.address().port + '/v1'
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  chrome: browser.version(),
  platform: process.platform + '-' + process.arch,
  node: process.version,
  pages: {},
  checks: {},
  quiet: {},
  photos: {},
  files: {},
  errors: [],
}
async function shot(page, name) {
  await waitForHabitat(page)
  await page.mouse.move(1, 1)
  await page.waitForTimeout(160)
  const bytes = await page.screenshot({ scale: 'css', path: join(dir, name + '.png') })
  report.photos[name] = { bytes: bytes.length, sha256: sha(bytes) }
}
async function open(name, url, mobile = false) {
  const offline = url.startsWith('file:')
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const stats = (report.pages[name] = { offline, viewport, http: 0, models: 0, errors: 0 })
  const p = await browser.newPage({
    offline,
    viewport,
    locale: 'zh-CN',
    acceptDownloads: true,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile && !ci ? 2 : 1,
  })
  p.setDefaultTimeout(ci ? 90000 : 30000)
  const error = (s) => {
    stats.errors++
    report.errors.push(name + ' ' + s.slice(0, 400))
  }
  p.on('request', (request) => {
    const url = request.url()
    if (!/^https?:/.test(url)) return
    stats.http++
    if (!offline && url === loopback + '/chat/completions') return
    if (url.includes('/api/') || url.includes('/chat/completions')) stats.models++
    if (offline || !url.startsWith(site.url)) error(url)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) error(r.status() + ' ' + r.url())
  })
  p.on('pageerror', (e) => error(e.message))
  p.on('websocket', (s) => error(s.url()))
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(m.text()))
      error(m.text())
  })
  await instrumentLifetime(p)
  await instrumentGL(p)
  await p.addInitScript(() => {
    const scenes = []
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
      if (detail.isScene) scenes.push(new WeakRef(detail))
    })
    window.plannerCupIds = () => {
      const ids = []
      for (const ref of scenes)
        ref.deref()?.traverse((o) => {
          if (o.name === 'desk_cup') ids.push(o.uuid)
        })
      return ids
    }
  })
  await p.goto(url)
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat?.stage?.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
  return p
}
async function state(p) {
  await waitForHabitat(p)
  const s = await p.evaluate(() => {
    const { home, stage, revision, bill, pluginErrors } = window.__habitat
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      intent: home?.intent,
      plannerBill: home?.intentBill,
      revision,
      entities: stage.outdoor.entities,
      practical: stage.outdoor.practical,
      ids: window.plannerCupIds(),
      handles: { ...window.liveGL },
      bill,
      pluginErrors,
      glError: gl.getError(),
      renderer: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      fits: [document.documentElement, document.body, document.querySelector('#intent-panel')]
        .filter(Boolean)
        .every((e) => e.scrollWidth <= e.clientWidth + 1),
    }
  })
  assert.equal(s.glError, 0)
  assert.equal(s.fits, true)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.plannerBill, { calls: 0, input: 0, output: 0, unknown: 0 })
  assert.deepEqual(s.bill, { calls: 0, input: 0, output: 0, unknown: 0 })
  return s
}
const effects = (s) => ({
  revision: s.revision,
  entities: s.entities,
  practical: s.practical,
  ids: s.ids,
})
async function phase(p, expected) {
  await p.waitForFunction((value) => window.__habitat?.home?.intent?.phase === value, expected, {
    polling: 100,
  })
  return state(p)
}
async function plan(p, text, expected = 'ok') {
  const before = await state(p)
  await p.fill('#intent-prompt', text)
  await p.click('#intent-plan')
  const result = await phase(p, expected === 'ok' ? 'preview' : 'failed')
  assert.equal(result.intent.status, expected)
  assert.deepEqual(effects(result), effects(before), 'planning must not mutate the scene')
  const t = result.intent.telemetry
  assert.ok(t, 'planner telemetry is required')
  assert.equal(t.source, 'offline_rule')
  assert.equal(t.calls, 0)
  assert.equal(t.inputTokens, 0)
  assert.equal(t.outputTokens, 0)
  for (const field of ['elapsedMs', 'sliceBytes', 'fullWorldIRBytes', 'failures'])
    assert.ok(Number.isFinite(t[field]) && t[field] >= 0, field)
  assert.equal(t.failures, expected === 'ok' ? 0 : 1)
  assert.ok(t.sliceBytes > 0 && t.fullWorldIRBytes > 0)
  if (expected === 'ok') assert.ok(Array.isArray(result.intent.steps) && result.intent.steps.length)
  return result
}
async function act(p, id, expected) {
  await p.click('#' + id)
  return phase(p, expected)
}
async function download(p, name) {
  await p.click('#export')
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  const path = join(dir, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path)
  const match = bytes.toString('utf8').match(/id="portable">([^<]+)</)
  assert.ok(match, 'portable snapshot must be present')
  const snapshot = JSON.parse(match[1])
  assert.doesNotMatch(bytes.toString(), /fixture-secret-do-not-export|private-loopback-alias/)
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /apiKey|sharedMemory|earned|private-fixture|appliance_kettle_electric/,
  )
  assert.equal(snapshot.worldIR.objects.length, 1)
  report.files[name] = {
    bytes: bytes.length,
    sha256: sha(bytes),
    irBytes: Buffer.byteLength(JSON.stringify(snapshot.worldIR)),
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function switchTo(p, id) {
  await p.click('#choose-domain')
  await p.click('[data-world="' + id + '"]')
  await p.waitForFunction((id) => window.__habitat.spec.meta.id === id, id, { polling: 100 })
  await waitForHabitat(p)
  return p.evaluate(() => ({ ...window.liveGL }))
}
async function main() {
  const p = await open('site', site.url + 'habitat.html?diagnostics#co-built-home')
  const control = await switchTo(p, 'personal-study')
  await switchTo(p, 'co-built-home')
  await p.evaluate(
    async ({ uri, bytes, hash }) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('forma.simready.v1', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('glb')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('glb', 'readwrite')
          tx.objectStore('glb').put(
            { source: uri, bytes: Uint8Array.from(bytes), sha256: hash, size: [0.115, 0.14, 0.09] },
            uri,
          )
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          tx.onerror = () => reject(tx.error)
        })
      } finally {
        db.close()
      }
    },
    { uri: asset, bytes: [...fixture], hash: fixtureHash },
  )
  const base = await state(p)
  assert.equal(base.ids.length, 1, 'one original cup object')
  assert.equal(Object.keys(base.handles).length, 10)
  await p.click('#intent-open')
  assert.equal(await p.isVisible('#intent-panel'), true)
  await shot(p, 'entry')
  const preview = await plan(p, '把茶杯搬到窗边矮柜')
  assert.equal(preview.intent.steps[0].target, 'desk_cup')
  assert.ok(preview.intent.telemetry.sliceBytes < preview.intent.telemetry.fullWorldIRBytes)
  await shot(p, 'preview')
  const cancelled = await act(p, 'intent-cancel', 'idle')
  assert.deepEqual(effects(cancelled), effects(base), 'cancel must leave the room unchanged')
  await plan(p, '把茶杯搬到窗边矮柜')
  const moved = await act(p, 'intent-accept', 'applied')
  assert.deepEqual(moved.ids, base.ids)
  assert.notDeepEqual(moved.entities.cup, base.entities.cup)
  assert.deepEqual(moved.entities.cup, [5.93, 0.89, 0.55])
  await shot(p, 'moved')
  const found = await plan(p, '查一下矮柜上的杯子')
  assert.ok(
    found.intent.readback?.some(
      (e) =>
        e.id === 'desk_cup' &&
        e.relations?.some((r) => r.kind === 'on' && r.targetId === 'window_shelf'),
    ),
  )
  const queryApplied = await act(p, 'intent-accept', 'applied')
  assert.deepEqual(effects(queryApplied), effects(moved), 'query acceptance has no scene effect')
  for (const [text, status] of [
    ['打开书本', 'unreachable'],
    ['看看窗边的物件', 'ambiguous'],
    ['找一下月球车', 'not_found'],
    ['给杯子浇水', 'missing_capability'],
  ]) {
    const failed = await plan(p, text, status)
    report.checks[status] = failed.intent
    if (status === 'unreachable') {
      await shot(p, 'unreachable')
      await p.locator('#intent-result button').click()
      await p.click('#intent-plan')
      const walking = await phase(p, 'preview')
      assert.deepEqual(
        walking.intent.steps.map((s) => s.action),
        ['approach', 'open_book'],
      )
      await act(p, 'intent-cancel', 'idle')
    }
    if (status === 'ambiguous') {
      assert.ok(failed.intent.candidates.includes('desk_cup'))
      await shot(p, 'ambiguous')
      await p.locator('#intent-result button').filter({ hasText: 'desk_cup' }).click()
      const selected = await phase(p, 'preview')
      assert.equal(selected.intent.steps[0].target, 'desk_cup')
      await act(p, 'intent-cancel', 'idle')
    }
  }
  await plan(p, '让杯子当桌灯遥控器')
  await shot(p, 'attachment')
  const bound = await act(p, 'intent-accept', 'applied')
  assert.deepEqual(bound.ids, base.ids)
  assert.ok(
    bound.intent.readback?.some((e) => e.id === 'desk_cup' && e.capabilities?.includes('lamp_remote')),
  )
  await plan(p, '用茶杯关灯')
  const dark = await act(p, 'intent-accept', 'applied')
  assert.equal(dark.practical, 0)
  assert.deepEqual(dark.ids, base.ids)
  await shot(p, 'remote')
  const undoRemote = await act(p, 'intent-undo', 'undone')
  assert.equal(undoRemote.practical, bound.practical)
  assert.equal(undoRemote.intent.telemetry.source, 'replay')
  assert.equal(undoRemote.intent.telemetry.calls, 0)
  const undoBind = await act(p, 'intent-undo', 'undone')
  assert.deepEqual(undoBind.entities, moved.entities)
  assert.ok(
    undoBind.intent.readback?.some(
      (e) => e.id === 'desk_cup' && !e.capabilities?.includes('lamp_remote'),
    ),
  )
  const redoBind = await act(p, 'intent-redo', 'redone')
  assert.ok(
    redoBind.intent.readback?.some(
      (e) => e.id === 'desk_cup' && e.capabilities?.includes('lamp_remote'),
    ),
  )
  const redoRemote = await act(p, 'intent-redo', 'redone')
  assert.equal(redoRemote.practical, 0)
  assert.deepEqual(redoRemote.ids, base.ids)
  report.checks.move = {
    preview: preview.intent,
    after: moved.intent,
    originalCup: base.ids,
    afterCup: moved.ids,
    queried: queryApplied.intent,
  }
  report.checks.remote = {
    bound: bound.intent,
    dark: dark.intent,
    undoRemote: undoRemote.intent,
    undoBind: undoBind.intent,
    redoBind: redoBind.intent,
    redoRemote: redoRemote.intent,
  }
  await plan(p, '请在桌上摆一只电水壶')
  const beforeAsset = await state(p)
  assert.equal(beforeAsset.intent.steps[0].op, 'assemble_asset')
  assert.equal(beforeAsset.intent.steps[0].asset, asset)
  await shot(p, 'library-preview')
  const assetApplied = await act(p, 'intent-accept', 'applied')
  await p.waitForFunction(
    (uri) => {
      const widget = window.__habitat.spec.widgets?.find((w) => w.asset === uri)
      return widget && window.__habitat.stage.widgets?.[widget.id]?.phase === 'ready'
    },
    asset,
    { polling: 100 },
  )
  const mounted = await p.evaluate((uri) => {
    const widget = window.__habitat.spec.widgets.find((w) => w.asset === uri)
    return { widget, model: window.__habitat.stage.widgets[widget.id] }
  }, asset)
  assert.equal(mounted.widget.config.sha256, fixtureHash)
  assert.ok(mounted.model.triangles > 0)
  await shot(p, 'library')
  await act(p, 'intent-undo', 'undone')
  assert.equal(
    await p.evaluate((uri) => window.__habitat.spec.widgets.some((w) => w.asset === uri), asset),
    false,
  )
  const afterAssetUndo = await state(p)
  assert.deepEqual(afterAssetUndo.ids, beforeAsset.ids)
  assert.deepEqual(afterAssetUndo.entities, beforeAsset.entities)
  assert.deepEqual(
    afterAssetUndo.handles,
    beforeAsset.handles,
    'library undo releases all ten WebGL handle types',
  )
  report.checks.library = {
    uri: asset,
    fixtureBytes: fixture.length,
    fixtureHash,
    mounted,
    baseline: beforeAsset.handles,
    undo: afterAssetUndo.handles,
    intent: assetApplied.intent,
  }
  report.quiet.site = await measureQuiet(p)
  await shot(p, 'history')
  await act(p, 'intent-undo', 'undone')
  assert.ok((await state(p)).practical > 0)
  const beforeModel = await state(p)
  await p.click('#intent-settings')
  await p.fill('#home-model-baseUrl', loopback)
  await p.fill('#home-model-model', 'private-loopback-alias')
  await p.fill('#home-model-apiKey', 'fixture-secret-do-not-export')
  await p.getByRole('button', { name: '本机回放', exact: true }).click()
  await p.fill('#intent-prompt', 'Where is the mug now?')
  await p.click('#intent-plan')
  const invalid = await phase(p, 'failed')
  assert.match(invalid.intent.reason, /计划格式错误/)
  assert.equal(invalid.intent.telemetry.source, 'replay')
  assert.equal(invalid.intent.telemetry.failures, 1)
  assert.deepEqual(effects(invalid), effects(beforeModel))
  await shot(p, 'rejected')
  await p.click('#intent-plan')
  const replay = await phase(p, 'preview')
  const t = replay.intent.telemetry
  assert.equal(t.source, 'replay')
  assert.equal(t.calls, 0)
  assert.equal(t.requests, 1)
  assert.deepEqual(t.simulatedUsage, { input: 24, output: 11 })
  assert.equal(captured.length, 2)
  const { messages } = captured[1].body
  const { slice } = JSON.parse(messages[1].content)
  assert.equal(Buffer.byteLength(JSON.stringify(slice)), t.sliceBytes)
  assert.deepEqual(
    slice.entities.map((e) => e.id),
    ['desk_cup'],
  )
  assert.ok(captured.every((request) => !request.sendsKey))
  assert.doesNotMatch(
    JSON.stringify(captured),
    /userAvatar|cartridges|ledger|desk_book|\.world\.v1|fixture-secret/,
  )
  await shot(p, 'loopback')
  const inspected = await act(p, 'intent-accept', 'applied')
  assert.deepEqual(effects(inspected), effects(beforeModel))
  report.checks.loopback = {
    posts: captured.length,
    failed: invalid.intent,
    preview: replay.intent,
    slice,
    systemBytes: Buffer.byteLength(messages[0].content),
    userBytes: Buffer.byteLength(messages[1].content),
  }
  await p.click('#intent-close')
  assert.equal(await p.isVisible('#intent-panel'), false)
  const file = await download(p, 'Intent-Planner')
  assert.equal(report.files['Intent-Planner'].irBytes, t.fullWorldIRBytes)
  const released = await switchTo(p, 'personal-study')
  assert.deepEqual(released, control, 'all ten WebGL handle counters return to control baseline')
  report.checks.lifetime = { control, released, categories: Object.keys(control).length }
  assert.equal(Object.keys(control).length, 10)
  await p.close()
  const recipient = await open('recipient', file, true)
  await recipient.click('#intent-open')
  await plan(recipient, '用茶杯关灯')
  const offlineRemote = await act(recipient, 'intent-accept', 'applied')
  assert.equal(offlineRemote.practical, 0)
  await plan(recipient, '把茶杯搬回书桌')
  const offlineMove = await act(recipient, 'intent-accept', 'applied')
  assert.deepEqual(offlineMove.ids, offlineRemote.ids)
  assert.notDeepEqual(offlineMove.entities.cup, offlineRemote.entities.cup)
  await shot(recipient, 'offline')
  report.quiet.offline = await measureQuiet(recipient)
  report.checks.offline = { remote: offlineRemote.intent, move: offlineMove.intent }
  const undoMove = await act(recipient, 'intent-undo', 'undone')
  assert.deepEqual(undoMove.entities.cup, offlineRemote.entities.cup)
  const redoMove = await act(recipient, 'intent-redo', 'redone')
  assert.deepEqual(redoMove.entities.cup, offlineMove.entities.cup)
  await recipient.click('#intent-close')
  const second = await download(recipient, 'Intent-Planner-Remix')
  await recipient.close()
  const reopened = await open('remix', second)
  await reopened.click('#intent-open')
  const reread = await plan(reopened, '检查放在书桌上的陶杯')
  assert.equal(reread.intent.steps[0].op, 'query')
  assert.equal(reread.intent.steps[0].target, 'desk_cup')
  assert.equal(reread.practical, 0)
  assert.deepEqual(reread.entities.cup, base.entities.cup)
  assert.ok(reread.intent.readback[0].capabilities.includes('lamp_remote'))
  await act(reopened, 'intent-accept', 'applied')
  report.quiet.remix = await measureQuiet(reopened)
  await reopened.close()
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const stats of Object.values(report.pages)) {
    assert.equal(stats.models, 0)
    assert.equal(stats.errors, 0)
    if (stats.offline) assert.equal(stats.http, 0)
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  await cp(dir, out, { recursive: true })
  if (deliver) {
    const docs = resolve('docs/habitat/world-planner')
    await mkdir(docs, { recursive: true })
    for (const id of [
      'preview',
      'moved',
      'attachment',
      'remote',
      'library-preview',
      'library',
      'loopback',
      'offline',
    ])
      execFileSync('cwebp', [
        '-quiet',
        '-q',
        '90',
        join(dir, id + '.png'),
        '-o',
        join(docs, id + '.webp'),
      ])
  }
  console.log('Verified', out, report.quiet, report.files)
} catch (error) {
  console.error('Evidence for failed attempt', dir, report.errors)
  for (const p of browser.contexts().flatMap((ctx) => ctx.pages())) {
    console.error(await state(p).catch(() => null))
    await p.screenshot({ path: join(dir, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await site.close()
  stub.closeAllConnections()
  await new Promise((done) => stub.close(done))
}
