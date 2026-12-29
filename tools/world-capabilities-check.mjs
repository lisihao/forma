/** Exercise the shipped compute adapter and portable home in real Chrome.
 * No model endpoint is used. The disconnected profiles are touch emulation. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const ci = process.argv.includes('--ci')
const htmlOutput = resolve(
  ci ? 'test-results/world-capabilities-html' : 'deliverables/Habitat-P1-CapabilityCompute',
)
await mkdir('test-results', { recursive: true })
const dir = await mkdtemp(resolve('test-results/world-capabilities-'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  headAtRun: git('rev-parse', 'HEAD'),
  changes: git('status', '--porcelain', '--', 'src', 'plugins', 'tools', 'tests'),
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  chrome: browser.version(),
  pages: {},
  checks: {},
  quiet: {},
  photos: {},
  files: {},
  errors: [],
}
const logs = new WeakMap()
const zero = { calls: 0, input: 0, output: 0, unknown: 0 }
const privateInput = [2, 4, 1, 0, 2, 1, 137, 0, 2, 1, 211]
const privateSerialized = JSON.stringify(privateInput)
const forbidden =
  /private-room-sentinel|private-credential-sentinel|private-model-sentinel|"apiKey"|"sharedMemory"|"earned"/

async function open(name, url, mobile = false) {
  const offline = url.startsWith('file:')
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const context = await browser.newContext({
    offline,
    viewport,
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: ci ? 0.75 : mobile ? 2 : 1,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(ci ? 90000 : 30000)
  const log = (report.pages[name] = {
    offline,
    mobile,
    viewport,
    http: 0,
    actionHttp: 0,
    errors: 0,
    workers: [],
  })
  logs.set(p, log)
  const issue = (message) => {
    log.errors++
    report.errors.push(name + ' ' + String(message).slice(0, 400))
  }
  context.on('request', (req) => {
    if (!/^https?:/.test(req.url())) return
    log.http++
    if (log.actions) log.actionHttp++
    if (offline || log.actions || !req.url().startsWith(site.url)) issue('Unexpected HTTP ' + req.url())
  })
  await context.route(/^https?:/, (route) =>
    offline || !route.request().url().startsWith(site.url) ? route.abort() : route.continue(),
  )
  p.on('worker', (worker) => log.workers.push({ url: worker.url() }))
  p.on('pageerror', (error) => issue(error.message))
  p.on('crash', () => issue('page crash'))
  p.on('websocket', (ws) => issue('WebSocket ' + ws.url()))
  p.on('response', (response) => {
    if (response.status() >= 400) issue(response.status() + ' ' + response.url())
  })
  p.on('console', (message) => {
    if (
      message.type() === 'error' ||
      /INVALID_(VALUE|ENUM|OPERATION)|context lost/i.test(message.text())
    )
      issue(message.text())
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    // Wrap the real classic worker before its script runs. BroadcastChannel is
    // independent of the worker's application protocol and receives only
    // successful Wasm compilation and instantiation observations.
    window.capabilityWasmObservations = []
    const channelName = 'forma-capability-probe-' + Math.random().toString(36).slice(2)
    const channel = new BroadcastChannel(channelName)
    channel.onmessage = (event) => window.capabilityWasmObservations.push(event.data)
    const originalCreateObjectURL = URL.createObjectURL.bind(URL)
    const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL)
    const blobs = new Map()
    URL.createObjectURL = (blob) => {
      const url = originalCreateObjectURL(blob)
      blobs.set(url, blob)
      return url
    }
    URL.revokeObjectURL = (url) => {
      blobs.delete(String(url))
      originalRevokeObjectURL(url)
    }
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        const source = blobs.get(String(url))
        if (!source || options?.type === 'module') {
          super(url, options)
          return
        }
        const prelude = `
          (() => {
          const probe = new BroadcastChannel(${JSON.stringify(channelName)});
          const originalCompile = WebAssembly.compile;
          const originalInstantiate = WebAssembly.instantiate;
          WebAssembly.compile = async function(bytes) {
            const module = await originalCompile.call(WebAssembly, bytes);
            const sha = await crypto.subtle.digest('SHA-256', bytes);
            const digest = Array.from(new Uint8Array(sha), b => b.toString(16).padStart(2,'0')).join('');
            probe.postMessage({phase:'compiled', bytes:bytes.byteLength, digest});
            return module;
          };
          WebAssembly.instantiate = async function(module, imports) {
            const instance = await originalInstantiate.call(WebAssembly, module, imports);
            const artifact = module instanceof WebAssembly.Module ? module : instance.module;
            probe.postMessage({phase:'instantiated', exports:WebAssembly.Module.exports(artifact), imports:WebAssembly.Module.imports(artifact)});
            return instance;
          };
          })();
        `
        const wrapper = originalCreateObjectURL(
          new Blob([prelude, source], { type: 'text/javascript' }),
        )
        super(wrapper, options)
        // The first response or an error means the worker imported its source.
        const release = () => originalRevokeObjectURL(wrapper)
        this.addEventListener('message', release, { once: true })
        this.addEventListener('error', release, { once: true })
      }
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copiedIR = text
        },
      },
    })
    if (location.protocol !== 'file:')
      localStorage.setItem(
        'forma.home.private.v1/co-built-home/traveller/lan',
        JSON.stringify({
          version: 1,
          earned: [{ asset: 'asset://forma/star-lantern@1', title: '拾星灯', cartridge: 'starlight' }],
          sharedMemory: 'private-room-sentinel',
        }),
      )
  })
  await p.goto(url)
  await ready(p)
  await state(p)
  return p
}
async function ready(p) {
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat?.stage?.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
}
async function state(p) {
  await waitForHabitat(p)
  const value = await p.evaluate(() => {
    const { home, spec, stage, revision, bill, pluginErrors } = window.__habitat
    const gl = document.querySelector('#scene').getContext('webgl2')
    return {
      home,
      room: spec.widgets.find((w) => w.id === 'home_console').config.entities,
      config: spec.widgets.find((w) => w.id === 'home_console').config,
      privateState: spec.capabilityState,
      revision,
      bill,
      pluginErrors,
      glError: gl.getError(),
      handles: { ...window.liveGL },
    }
  })
  assert.equal(value.glError, 0)
  assert.deepEqual(value.pluginErrors, [])
  assert.deepEqual(value.bill, zero)
  assert.deepEqual(value.home.intentBill, zero)
  logs.get(p).bill = value.bill
  logs.get(p).intentBill = value.home.intentBill
  return value
}
async function press(p, selector) {
  const node = p.locator(selector)
  await node.scrollIntoViewIfNeeded()
  if (logs.get(p).mobile) await node.tap()
  else await node.click()
}
async function switchTo(p, id) {
  await press(p, '#choose-domain')
  await press(p, '[data-world="' + id + '"]')
  await p.waitForFunction((name) => window.__habitat.spec.meta.id === name, id, { polling: 100 })
  await waitForHabitat(p)
  return p.evaluate(() => ({ ...window.liveGL }))
}
async function query(p, id, action) {
  await press(p, '#world-query-open')
  await p.fill('#world-query-search', id)
  await p.waitForFunction((name) => window.__habitat?.home?.query?.selected === name, id, {
    polling: 100,
  })
  const control = '#wq-' + action
  if (action !== 'approach' && (await p.locator(control).isDisabled())) await press(p, '#wq-approach')
  await press(p, control)
  await press(p, '#world-query-close')
  return state(p)
}
async function panel(p) {
  await press(p, '#world-query-open')
  await press(p, '#capabilities-open')
  await p.locator('#capabilities-panel').waitFor({ state: 'visible' })
}
const row = (id) => '#capabilities-panel [data-capability="' + id + '"]'
async function install(p, id) {
  await press(p, row(id) + ' [data-op=install]')
  await p.locator(row(id) + ' [data-op=remove]').waitFor({ state: 'visible' })
}
async function run(p, id, sample, expected, cost, data) {
  const target = p.locator(row(id))
  await target.locator('select').selectOption(sample)
  if (data) await target.locator('textarea').fill(JSON.stringify(data))
  const previous = await p.evaluate(() => window.capabilityWasmObservations.length)
  await press(p, row(id) + ' [data-op=run]')
  const output = target.locator('output')
  await p.waitForFunction(
    ({ selector, status, cost }) => {
      const result = document.querySelector(selector)
      return (
        result?.dataset.status === status &&
        (cost === undefined || result.dataset.cost === String(cost))
      )
    },
    { selector: row(id) + ' output', status: expected, cost },
    { polling: 100 },
  )
  assert.equal(await output.getAttribute('data-status'), expected)
  if (cost !== undefined) assert.equal(await output.getAttribute('data-cost'), String(cost))
  if (expected !== 'ok') assert.equal(await output.getAttribute('data-cost'), null)
  await p.waitForFunction(
    (count) => window.capabilityWasmObservations.slice(count).some((x) => x.phase === 'instantiated'),
    previous,
    { polling: 100 },
  )
  const evidence = await p.evaluate((count) => window.capabilityWasmObservations.slice(count), previous)
  const compiled = evidence.find((x) => x.phase === 'compiled')
  assert.ok(compiled)
  const instance = evidence.find((x) => x.phase === 'instantiated')
  assert.deepEqual(instance.imports, [])
  assert.ok(instance.exports.some((item) => item.name === 'run' && item.kind === 'function'))
  assert.ok(instance.exports.some((item) => item.name === 'memory' && item.kind === 'memory'))
  const { config, privateState } = await state(p)
  const entry = config.capabilities.items.find((item) => item.definition.id === id)
  const local = privateState.items.find((item) => item.bindingId === entry.binding.id)
  assert.equal(compiled.digest, entry.definition.digest)
  assert.equal(compiled.bytes, local.evidence.measuredLimits.wasmBytes)
  return { status: expected, cost: cost ?? null, compiled, worker: instance }
}
async function quiet(p) {
  const result = await measureQuiet(p)
  assert.ok(result.ms >= 1100, JSON.stringify(result))
  return result
}
async function shot(p, name) {
  await waitForHabitat(p)
  const bytes = await p.screenshot({ path: join(dir, name + '.png'), scale: 'css' })
  report.photos[name] = { bytes: bytes.length, sha256: sha(bytes) }
}
async function targets(p, name) {
  const root = p.locator('#capabilities-panel')
  const controls = p.locator(
    '#capabilities-open, #world-query-close, #capabilities-panel :is(button, select, textarea)',
  )
  const rows = []
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue
    await control.scrollIntoViewIfNeeded()
    const item = await control.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return {
        name: el.id || el.getAttribute('aria-label') || el.textContent.slice(0, 40),
        width: r.width,
        height: r.height,
        visible:
          el.contains(hit) &&
          r.left >= 0 &&
          r.right <= innerWidth + 1 &&
          r.top >= 0 &&
          r.bottom <= innerHeight + 1,
      }
    })
    assert.ok(item.width >= 44 && item.height >= 44 && item.visible, JSON.stringify(item))
    rows.push(item)
  }
  assert.ok(rows.length)
  const frame = await p.evaluate(() => ({
    viewport: [innerWidth, innerHeight],
    overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
  }))
  assert.deepEqual(frame.viewport, [390, 844])
  assert.equal(frame.overflow, 0, JSON.stringify(frame))
  assert.ok(await root.evaluate((el) => el.scrollWidth <= el.clientWidth))
  report.checks[name] = { ...frame, rows }
}
function publicConfig(snapshot) {
  const spec = snapshot.app.project.plan.habitat
  const archive = spec.widgets.find((w) => w.id === 'home_console').config
  const source = snapshot.worldIR.objects.find((o) => o.id === 'home_console').config
  assert.deepEqual(source, archive)
  const text = JSON.stringify(snapshot)
  assert.doesNotMatch(text, forbidden)
  assert.ok(!text.includes(privateSerialized), 'private input leaked into the public archive')
  assert.ok(!Object.hasOwn(spec, 'capabilityState'))
  assert.doesNotMatch(text, /"instanceState"|"inputVersion"|"lastResult"/)
  assert.equal(archive.capabilities.version, 1)
  const ids = archive.capabilities.items.map((item) => item.definition.id).sort()
  assert.deepEqual(ids, ['scheduler-wasm', 'shelf-fit-wasm'])
  return archive
}
async function blueprint(p) {
  await press(p, '#world-open')
  const ir = JSON.parse(await p.inputValue('#world-ir'))
  const config = ir.objects.find((o) => o.id === 'home_console').config
  assert.equal(config.capabilities.version, 1)
  assert.doesNotMatch(JSON.stringify(ir), forbidden)
  assert.ok(!JSON.stringify(ir).includes(privateSerialized))
  await press(p, '#world-copy')
  assert.deepEqual(JSON.parse(await p.evaluate(() => window.copiedIR)), ir)
  const [file] = await Promise.all([p.waitForEvent('download'), press(p, '#world-download')])
  assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')), ir)
  report.checks.blueprint = { editor: true, clipboard: true, download: true }
  await press(p, '#close')
}
async function download(p, name) {
  await press(p, '#export')
  const [file] = await Promise.all([p.waitForEvent('download'), press(p, '#share-download')])
  const path = join(dir, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path)
  const html = bytes.toString('utf8')
  const match = html.match(/id="portable">([^<]+)</)
  assert.ok(match, 'portable snapshot exists')
  const snapshot = JSON.parse(match[1])
  const config = publicConfig(snapshot)
  assert.doesNotMatch(html, /private-room-sentinel|private-credential-sentinel|private-model-sentinel/)
  assert.ok(!html.includes(privateSerialized))
  // Apply the same tracked-file and portable binary inventory as the existing
  // AI Forge CI check. Keep the original audit findings visible on failure.
  const audit = spawnSync(process.execPath, ['tools/ai-forge-audit.mjs', path], { encoding: 'utf8' })
  if (audit.error) throw audit.error
  if (!audit.stdout) throw Error(audit.stderr || 'Missing binary inventory')
  const inventory = JSON.parse(audit.stdout)
  assert.equal(audit.status, 0, JSON.stringify(inventory.findings))
  assert.equal(inventory.ok, true)
  assert.equal(inventory.html.sha256, sha(bytes))
  report.files[name] = {
    audited: true,
    bytes: bytes.length,
    sha256: sha(bytes),
    worldIRBytes: Buffer.byteLength(JSON.stringify(snapshot.worldIR)),
    room: config.entities,
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function main() {
  const p = await open('site', site.url + 'habitat.html?diagnostics#co-built-home')
  const baseline = await switchTo(p, 'personal-study')
  await switchTo(p, 'co-built-home')
  assert.equal(Object.keys(baseline).length, 10)
  let s = await query(p, 'desk_book', 'open_book')
  assert.equal(s.room.open, true)
  s = await query(p, 'desk_book', 'attach')
  assert.deepEqual(s.room.remotes, ['desk_book'])
  s = await query(p, 'desk_book', 'lamp_remote')
  assert.equal(s.room.lampOn, false)
  const living = structuredClone(s.room)
  // Seed session-only settings but never submit a request.
  await press(p, '#home-build')
  await press(p, '#home-provider')
  await p.fill('#home-model-baseUrl', 'https://example.invalid/v1')
  await p.fill('#home-model-model', 'private-model-sentinel')
  await p.fill('#home-model-apiKey', 'private-credential-sentinel')
  await p.getByRole('button', { name: '使用模型', exact: true }).click()
  assert.match(await p.innerText('#home-credit'), /private-model-sentinel/)
  await p.keyboard.press('Escape')
  assert.equal((await state(p)).home.proposal, undefined)
  logs.get(p).actions = true
  await p.context().setOffline(true)
  await panel(p)
  await install(p, 'scheduler-wasm')
  await install(p, 'shelf-fit-wasm')
  assert.deepEqual((await state(p)).room, living, 'installation preserves existing room state')
  report.checks.scheduler8 = await run(p, 'scheduler-wasm', '8', 'ok', 5)
  await shot(p, 'schedule-eight')
  report.checks.scheduler6 = await run(p, 'scheduler-wasm', '6', 'ok', 7)
  report.checks.scheduler1 = await run(p, 'scheduler-wasm', '1', 'infeasible')
  report.checks.invalid = await run(
    p,
    'scheduler-wasm',
    'local',
    'invalid_input',
    undefined,
    [1, 2, 1, 0, 1, 1, 0],
  )
  report.checks.missing = await run(p, 'scheduler-wasm', 'local', 'missing_data', undefined, [1, 2, 1])
  report.checks.shelf = await run(p, 'shelf-fit-wasm', 'open', 'ok', 10)
  await shot(p, 'shelf-result')
  report.checks.shelfInfeasible = await run(p, 'shelf-fit-wasm', 'full', 'infeasible')
  report.checks.privateLocal = await run(p, 'scheduler-wasm', 'local', 'ok', 274, privateInput)
  assert.deepEqual((await state(p)).room, living)
  await shot(p, 'capabilities-desktop')
  report.quiet.installed = await quiet(p)
  await press(p, '#capabilities-open')
  await p.fill('#world-query-search', 'desk_book')
  await p.waitForFunction(() => window.__habitat?.home?.query?.selected === 'desk_book', null, {
    polling: 100,
  })
  const queryResults = await p.evaluate(() => window.__habitat.home.query.results)
  assert.ok(queryResults.length)
  assert.ok(!JSON.stringify(queryResults).includes(privateSerialized))
  report.checks.publicQuery = { count: queryResults.length, privateInputPresent: false }
  await press(p, '#world-query-close')
  logs.get(p).actions = false
  await p.context().setOffline(false)
  await blueprint(p)
  const first = await download(p, 'Capability-Home')
  const released = await switchTo(p, 'personal-study')
  assert.deepEqual(released, baseline, 'all ten WebGL handle categories return to baseline')
  report.checks.lifetime = { baseline, released, categories: Object.keys(baseline).length }
  const workersAtRest = logs.get(p).workers.length
  await p.goto(site.url + 'habitat.html?diagnostics&reopen#co-built-home')
  await ready(p)
  const restored = await state(p)
  assert.deepEqual(restored.room, living)
  assert.ok(JSON.stringify(restored.privateState).includes(privateSerialized))
  assert.equal(logs.get(p).workers.length, workersAtRest)
  report.checks.privateReopen = { restoredInput: true, implicitRuns: 0 }
  await p.context().close()

  const recipient = await open('recipient', first, true)
  assert.deepEqual((await state(recipient)).room, living)
  logs.get(recipient).actions = true
  await panel(recipient)
  await targets(recipient, 'mobileTouch')
  report.checks.recipient6 = await run(recipient, 'scheduler-wasm', '6', 'ok', 7)
  await shot(recipient, 'capabilities-mobile')
  report.checks.recipientLocal = await run(
    recipient,
    'scheduler-wasm',
    'local',
    'ok',
    274,
    privateInput,
  )
  await targets(recipient, 'mobileLocalTouch')
  const afterLocal = await state(recipient)
  assert.ok(JSON.stringify(afterLocal.privateState).includes(privateSerialized))
  await press(recipient, '#capabilities-undo')
  const undone = await state(recipient)
  assert.equal(undone.revision, afterLocal.revision + 1)
  assert.notDeepEqual(
    undone.privateState,
    afterLocal.privateState,
    'undo restores previous local state',
  )
  await press(recipient, '#capabilities-redo')
  assert.deepEqual((await state(recipient)).privateState, afterLocal.privateState)
  await press(recipient, row('shelf-fit-wasm') + ' [data-op=remove]')
  await run(recipient, 'scheduler-wasm', '8', 'ok', 5)
  await press(recipient, '#capabilities-undo')
  // Undo the most recent calculation if it changed the session, then restore
  // the removed shelf as needed through ordinary user history.
  if (await recipient.locator(row('shelf-fit-wasm') + ' [data-op=install]').isVisible())
    await press(recipient, '#capabilities-undo')
  await recipient.locator(row('shelf-fit-wasm') + ' [data-op=remove]').waitFor({ state: 'visible' })
  report.quiet.offline = await quiet(recipient)
  await press(recipient, '#world-query-close')
  await query(recipient, 'desk_book', 'close_book')
  const beforeEdge = logs.get(recipient).workers.length
  const opened = await query(recipient, 'desk_book', 'open_book')
  await recipient.waitForFunction(
    () => document.querySelector('#feedback')?.textContent.includes('274'),
    null,
    { polling: 100 },
  )
  assert.equal(logs.get(recipient).workers.length, beforeEdge + 1)
  assert.equal(opened.room.open, true)
  assert.equal(opened.room.lampOn, false)
  report.checks.bookOpened = { workers: 1, cost: 274 }
  await press(recipient, '[data-time="dusk"]')
  assert.equal((await state(recipient)).config.time, 'dusk')
  logs.get(recipient).actions = false
  const second = await download(recipient, 'Capability-Remix')
  assert.notEqual(report.files['Capability-Home'].sha256, report.files['Capability-Remix'].sha256)
  await recipient.context().close()

  const reopened = await open('reopened', second, true)
  const final = await state(reopened)
  assert.deepEqual(final.room, opened.room)
  assert.equal(final.config.time, 'dusk')
  assert.equal(final.privateState, undefined)
  assert.equal(logs.get(reopened).workers.length, 0, 'reopening must not launch a computation')
  logs.get(reopened).actions = true
  await panel(reopened)
  report.checks.reopenedScheduler = await run(reopened, 'scheduler-wasm', '8', 'ok', 5)
  report.checks.reopenedShelf = await run(reopened, 'shelf-fit-wasm', 'open', 'ok', 10)
  await reopened.context().close()
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const log of Object.values(report.pages)) {
    assert.equal(log.errors, 0)
    assert.equal(log.actionHttp, 0)
    if (log.offline) assert.equal(log.http, 0)
    assert.ok(log.workers.length > 0, 'real Worker was created')
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  await mkdir(htmlOutput, { recursive: true })
  for (const name of ['Capability-Home.html', 'Capability-Remix.html'])
    await cp(join(dir, name), join(htmlOutput, name))
  console.log('Verified', dir, htmlOutput, report.files, report.quiet, report.pages)
} catch (error) {
  console.error('Failed attempt', dir, report.errors)
  for (const page of browser.contexts().flatMap((context) => context.pages()))
    await page.screenshot({ path: join(dir, 'failure.png'), timeout: 10000 }).catch(() => {})
  await writeFile(join(dir, 'attempt.json'), JSON.stringify(report, null, 2))
  throw error
} finally {
  await browser.close()
  await site.close()
}
