// One isolated browser flow. Optional agy discovery lists models only. Never run agy inference.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer as createHttp } from 'node:http'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { waitForHabitat } from '../habitat-gpu-check.mjs'
const out = resolve(process.env.FORMA_COMPUTE_OUT || 'test-results/compute')
const config = await mkdtemp(join(tmpdir(), 'forma-settings-'))
await mkdir(out, { recursive: true, mode: 0o700 })
process.env.FORMA_COMPUTE_HOME = config
const demo = JSON.parse(await readFile('tools/colab/forma-gpu-worker.ipynb', 'utf8'))
assert.equal(
  demo.cells.find((c) => c.id === 'adapter').source.join(''),
  await readFile('tools/colab/worker.py', 'utf8'),
)
const worker = spawn(
  'python3',
  [
    '-u',
    '-c',
    [
      'import json',
      "nb=json.load(open('tools/colab/forma-gpu-worker.ipynb'))",
      "exec(nb['cells'][1]['source'] and ''.join(nb['cells'][1]['source']))",
      "server,url,code=start(gpu=('CPU',0))",
      'print(json.dumps([url,code]))',
      'input()',
    ].join('\n'),
  ],
  { stdio: ['pipe', 'pipe', 'inherit'] },
)
const [endpoint, code] = JSON.parse((await once(createInterface({ input: worker.stdout }), 'line'))[0])
const token = 'private-test-' + randomUUID(),
  note = '本机联调 · 样件验证',
  custom = join(config, 'bin-' + randomUUID())
let calls = 0,
  authorized = false
const local = createHttp((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  authorized = req.headers.authorization === 'Bearer ' + token
  if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'loopback-demo' }] }))
  if (req.url === '/v1/chat/completions') {
    calls++
    return res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ tool: 'gpu3d.generate_asset' }) } }],
        usage: { prompt_tokens: 23, completion_tokens: 5 },
      }),
    )
  }
  res.writeHead(404)
  res.end()
})
local.listen(0, '127.0.0.1')
await once(local, 'listening')
const cloudKey = 'private-cloud-' + randomUUID()
const privateValues = [token, cloudKey, code, note, custom, endpoint, config]
const noLeaks = (bytes) => {
  for (const v of privateValues)
    assert.ok(
      !bytes.includes(v) && !bytes.includes(Buffer.from(v).toString('base64')),
      'private configuration leaked',
    )
}
let vite, browser, p
const stats = {
  source: 'protocol-preview',
  submitted: 0,
  external: 0,
  files: {},
  offlineHTTP: 0,
  errors: [],
}
let step = 'start'
const at = (s) => {
  step = s
  console.log(s)
}
try {
  vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  await vite.listen()
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--mute-audio',
      '--enable-unsafe-swiftshader',
      ...(process.env.FORMA_CI_SWIFTSHADER === '1' ? ['--use-angle=swiftshader'] : []),
    ],
  })
  stats.browser = browser.version()
  p = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  p.setDefaultTimeout(process.env.CI ? 45000 : 15000)
  const snap = (name) => p.screenshot({ path: join(out, name + '.png') })
  const click = (id) => p.click('#' + id)
  const set = (id, v) => p.fill('#compute-' + id, v)
  const view = () => p.evaluate(() => window.__habitat)
  const getManifest = () =>
    p.evaluate(async () =>
      (await import('/src/plugins/runtime.ts')).plugins.aiManifest({ widgets: ['assembly'] }),
    )
  const ready = () =>
    p.waitForFunction(() => {
      const h = window.__habitat
      const w = h?.spec?.widgets?.find((w) => w.type === 'compute-glb')
      return !!w && h.stage.widgets[w.id]?.phase === 'ready'
    })
  p.on('pageerror', (e) => stats.errors.push(e.message.slice(0, 160)))
  p.on('request', (r) => {
    if (r.url() === base + '/api/compute' && r.postDataJSON()?.op === 'submit') stats.submitted++
  })
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (!/^https?:$/.test(u.protocol) || u.origin === base) return r.continue()
    stats.external++
    return r.abort()
  })
  at('open room')
  await p.goto(base + '/habitat.html?diagnostics#seaside-residence')
  await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready, {}, { timeout: 90000 })
  await waitForHabitat(p)
  at('configuration')
  await click('compute-open')
  await p.waitForSelector('#compute-row-apple')
  assert.equal(await p.locator('#compute-row-codex + #compute-row-agy').count(), 1)
  assert.equal(await p.locator('#compute-row-agy input[type=password]').count(), 0)
  if (process.env.FORMA_VERIFY_AGY === '1' && !process.env.CI && !process.env.GITHUB_ACTIONS) {
    at('agy models only · no print requests')
    await p.click('#compute-row-agy summary')
    await p.waitForFunction(
      () => document.querySelector('#compute-model-agy')?.options.length > 1,
      null,
      { timeout: 20000 },
    )
    const choices = (await p.locator('#compute-model-agy option').count()) - 1
    await p.selectOption('#compute-model-agy', { index: 1 })
    await p.locator('#compute-enable-agy').scrollIntoViewIfNeeded()
    await snap('09-agy')
    await click('compute-enable-agy')
    await p.waitForSelector('#compute-row-agy [data-live="true"]', { timeout: 20000 })
    for (const use of ['planning', 'vision', 'design']) {
      assert.equal(await p.locator('#compute-route-' + use + ' option[value=agy]').count(), 1)
    }
    // Exercise discovery and route changes only. Keep inference on Apple or loopback.
    await p.selectOption('#compute-route-design', 'agy')
    await p.waitForFunction(() =>
      document.querySelector('.cp-status')?.textContent.includes('分工已保存'),
    )
    const active = (await getManifest()).find((g) => g.id === 'compute')?.metadata
    assert.equal(active.routes.design, 'agy')
    stats.agy = {
      models: choices,
      design: active.routes.design,
      eligible: ['planning', 'design', 'vision'],
      printRequests: 0,
    }
  }
  await snap('01-models')
  const apple = (await p.locator('#compute-row-apple .cp-mark').getAttribute('data-live')) === 'true'
  await p.click('#compute-row-local summary')
  await set('base-local', 'http://127.0.0.1:' + local.address().port + '/v1')
  await set('model-local', 'loopback-demo')
  await set('key-local', token)
  await click('compute-enable-local')
  await p.waitForSelector('#compute-row-local [data-live="true"]')
  assert.ok(authorized)
  await p.click('#compute-row-openai summary')
  await set('base-openai', 'http://127.0.0.1:' + local.address().port + '/v1')
  await set('model-openai', 'loopback-demo')
  await set('key-openai', cloudKey)
  await click('compute-enable-openai')
  await p.waitForSelector('#compute-row-openai [data-live="true"]')
  await p.click('#compute-row-openai summary')
  await p.locator('#compute-enable-openai').scrollIntoViewIfNeeded()
  stats.keyStorage = await p.locator('#compute-key-openai').getAttribute('placeholder')
  assert.equal(await p.inputValue('#compute-key-openai'), '')
  await snap('10-keychain')
  await p.click('#compute-row-openai summary')
  const real = (process.argv.includes('--apple') || process.env.FORMA_VERIFY_APPLE === '1') && apple
  if (!real) {
    await p.selectOption('#compute-route-planning', 'local')
    await p.waitForFunction(() =>
      document.querySelector('.cp-status')?.textContent.includes('分工已保存'),
    )
  }
  await click('compute-tab-tools')
  await p.click('#compute-row-angelo summary')
  await set('path-angelo', custom)
  await click('compute-check-angelo')
  await p.waitForFunction(() =>
    document.querySelector('.cp-status')?.textContent.includes('更新本机工具'),
  )
  await snap('02-tools')
  await click('compute-tab-gpu')
  await set('endpoint', endpoint)
  await set('token', code)
  await set('note', note)
  assert.equal(await p.locator('#compute-token').getAttribute('type'), 'password')
  await click('compute-pair')
  await p.waitForSelector('#compute-submit')
  const replay = await fetch(endpoint + '/v1/session', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + code, 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocol: 'forma.gpu3d/1' }),
  })
  assert.equal(replay.status, 401)
  stats.oneUseCodeRejected = true
  const catalogue = await getManifest()
  noLeaks(JSON.stringify(catalogue))
  assert.ok(catalogue.some((g) => g.tools.some((t) => t.id === 'gpu3d.generate_asset')))
  stats.manifest = catalogue
    .filter((g) => ['gpu3d', 'compute'].includes(g.id))
    .map((g) => ({ id: g.id, tools: g.tools.map((t) => t.id), routes: g.metadata?.routes }))
  await p.setViewportSize({ width: 390, height: 844 })
  stats.mobile = await p.evaluate(() => {
    const d = document.querySelector('.cp-content')
    return {
      overflow: d.scrollWidth > d.clientWidth,
      tabHeight: document.querySelector('#compute-tab-gpu').offsetHeight,
    }
  })
  assert.equal(stats.mobile.overflow, false)
  await snap('03-mobile')
  await p.setViewportSize({ width: 1440, height: 900 })
  await click('compute-close')
  at('natural language -> planner -> S0')
  await click('room-apps-open')
  await p.fill('#apps-request', '请用 GPU 节点生成一件新的三维物件，做一个桌面上的青瓷花瓶。')
  await click('apps-send')
  if (!real) await click('compute-approve')
  await p.waitForFunction(
    () =>
      document.querySelector('#compute-submit') ||
      document.querySelector('#studio-apps[data-phase="idle"]'),
    null,
    { timeout: 50000 },
  )
  await p.waitForSelector('#compute-submit')
  const turns = (await view()).roomApps?.log?.find((r) => r.type === 'selection')
  assert.equal(turns?.tool, 'gpu3d.generate_asset')
  stats.selection = {
    candidates: turns.turns[0].candidates,
    tool: turns.tool,
    source: real ? 'real_model / apple' : 'fixed_replay / loopback',
    calls: turns.calls,
    ...(real ? { usage: turns.usage } : {}),
  }
  assert.equal(calls, real ? 0 : 1)
  at('consent and submission')
  // A newly drawn, synthetic swatch tests the upload gate without reading a personal file.
  const swatch = await p.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const x = c.getContext('2d')
    x.fillStyle = '#277969'
    x.fillRect(0, 0, 64, 64)
    return c.toDataURL()
  })
  await p.setInputFiles('#compute-image', {
    name: 'palette.png',
    mimeType: 'image/png',
    buffer: Buffer.from(swatch.split(',')[1], 'base64'),
  })
  await p.locator('#compute-submit').scrollIntoViewIfNeeded()
  await snap('04-gpu')
  await click('compute-submit')
  await p.waitForSelector('#compute-approve')
  assert.equal(stats.submitted, 0)
  await p.click('.compute-grant button:first-child')
  await p.waitForSelector('.compute-grant', { state: 'detached' })
  assert.equal(stats.submitted, 0)
  await click('compute-submit')
  await p.waitForSelector('#compute-approve')
  await snap('05-approval')
  await click('compute-approve')
  await p.waitForSelector('#compute-complete')
  const uri = await p.getAttribute('#compute-complete', 'data-asset')
  assert.match(uri, /^asset:\/\/local\/gpu-[0-9a-f]{64}@1$/)
  assert.equal(stats.submitted, 1)
  await click('compute-done')
  await ready()
  const asset = await p.evaluate(
    async (uri) => (await import('/src/assets-hub/store.ts')).assets.resolve(uri),
    uri,
  )
  assert.equal(asset.uri, uri)
  const h = await view(),
    w = h.spec.widgets.find((w) => w.type === 'compute-glb')
  stats.asset = { uri, triangles: h.stage.widgets[w.id].triangles, bytes: w.config.bytes }
  assert.ok(stats.asset.triangles > 0)
  if (await p.isVisible('#apps-close')) await click('apps-close')
  await waitForHabitat(p)
  await snap('06-room')
  await click('undo')
  await p.waitForFunction(() => !window.__habitat.spec.widgets.some((w) => w.type === 'compute-glb'))
  await click('redo')
  await ready()
  stats.undoRedo = true
  at('portable exports with credentials still armed')
  for (const [id, name] of [
    ['share-lite', 'Lite.html'],
    ['share-customer', 'Studio-Viewer.html'],
    ['share-download', 'Author.html'],
  ]) {
    await click('export')
    const [f] = await Promise.all([p.waitForEvent('download', { timeout: 65000 }), click(id)])
    const path = join(out, name)
    await f.saveAs(path)
    const bytes = await readFile(path)
    noLeaks(bytes)
    stats.files[name] = bytes.length
    if (name === 'Author.html') {
      await writeFile(join(out, 'Forma-Studio.html'), bytes)
      stats.files['Forma-Studio.html'] = bytes.length
    }
  }
  const persisted = await readFile(join(config, 'profile-v1.json'), 'utf8')
  assert.ok(!persisted.includes(token) && !persisted.includes(cloudKey) && !persisted.includes(code))
  stats.privateChecks = { html: privateValues.length, credentialDiskLeaks: 0 }
  at('revoke + clear + offline')
  await click('compute-open')
  await p.waitForSelector('#compute-row-apple')
  await click('compute-tab-usage')
  await snap('07-usage')
  await click('compute-tab-gpu')
  await click('compute-disconnect')
  await p.waitForSelector('#compute-token')
  stats.revoked = !(await getManifest()).some((g) => g.id === 'gpu3d')
  assert.ok(!(await getManifest()).some((g) => g.id === 'gpu3d'))
  await click('compute-clear')
  await click('compute-approve')
  await p.waitForFunction(() => document.querySelector('.cp-status')?.textContent.includes('已清空'))
  assert.ok(!(await getManifest()).some((g) => g.id === 'compute'))
  await p.close()
  p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => stats.errors.push(e.message.slice(0, 160)))
  await p.route('**/*', (r) => {
    if (/^https?:/.test(r.request().url())) {
      stats.offlineHTTP++
      return r.abort()
    }
    return r.continue()
  })
  await p.context().setOffline(true)
  await p.goto(pathToFileURL(join(out, 'Forma-Studio.html')).href + '?diagnostics')
  await ready()
  await waitForHabitat(p)
  assert.equal(await p.locator('#compute-open').count(), 0)
  await snap('08-offline')
  assert.equal(stats.offlineHTTP, 0)
  assert.equal(stats.external, 0)
  assert.deepEqual(stats.errors, [])
  await writeFile(join(out, 'verification.json'), JSON.stringify(stats, null, 2))
  console.log(JSON.stringify(stats))
} catch (error) {
  console.error('Step failed', step, stats.errors)
  if (p && !p.isClosed()) {
    console.error(
      (await p.locator('.cp-status, #feedback, #studio-apps output, .apps-note').allTextContents())
        .join(' ')
        .slice(-450),
    )
    if (!process.env.CI) await p.screenshot({ path: join(config, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  if (vite) {
    // Also release isolated keychain records if the browser stopped before the Clear step.
    const base = 'http://127.0.0.1:' + vite.httpServer.address()?.port
    if (!stats.revoked)
      await fetch(base + '/api/compute', {
        method: 'POST',
        headers: { Origin: base, 'Content-Type': 'application/json', 'X-Forma-Studio': '1' },
        body: JSON.stringify({ op: 'clear' }),
      }).catch(() => {})
  }
  await browser?.close()
  await vite?.close()
  local.close()
  worker.kill()
  await rm(config, { recursive: true, force: true })
}
