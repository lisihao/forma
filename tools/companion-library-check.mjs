/** Run against the production /forma/ build. Fixtures are transformations of
 * Forma's own selfcheck and VRM. Never write test assets into the repository. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const directory = resolve('.local/q4c1-library')
const deliveries = resolve('deliverables/Habitat-Q4C1-HandsOn')
await Promise.all([mkdir(directory, { recursive: true }), mkdir(deliveries, { recursive: true })])
const captures = await mkdtemp(join(directory, 'live-'))
const downloads = await mkdtemp(join(deliveries, '.library-check-'))
const selfcheck = await readFile('public/plugins/actor-splat-gnm/selfcheck.spz')
const raw = gunzipSync(selfcheck)
const rigged = gzipSync(raw, { level: 1 })
const bare = gzipSync(raw, { level: 6 })
assert.notDeepEqual(rigged, bare)
assert.notDeepEqual(rigged, selfcheck)
assert.notDeepEqual(bare, selfcheck)
const raised = Buffer.from(raw)
const count = raised.readUInt32LE(8)
assert.equal(count, 3600)
assert.equal(raised.readUInt32LE(4), 3)
const shift = Math.round(0.6 * 2 ** raised[13])
for (let i = 0; i < count; i++) {
  const offset = 16 + i * 9 + 3
  raised.writeUIntLE((raised.readIntLE(offset, 3) + shift) & 0xffffff, offset, 3)
}
const upper = gzipSync(raised, { level: 9 })
const originalVrm = await readFile('public/plugins/actor-vrm/atelier.vrm')
const boundary = 20 + originalVrm.readUInt32LE(12)
const vrm = Buffer.concat([
  originalVrm.subarray(0, boundary),
  Buffer.from('    '),
  originalVrm.subarray(boundary),
])
vrm.writeUInt32LE(vrm.length, 8)
vrm.writeUInt32LE(boundary - 16, 12)
assert.notDeepEqual(vrm, originalVrm)
const rig = {
  format: 'forma.splat-companion.v1',
  count,
  attribution: { author: 'FORMA-LIBRARY-OWN-RIG-ONLY', license: 'MITNC-1.0' },
  palm: [-0.22, 0.715, 0.095],
  bones: [
    { name: 'torso', pivot: [0, 1.05, 0], weights: [[0, 1800, 1]] },
    { name: 'head', pivot: [0, 1.46, 0], weights: [[1800, 800, 1]] },
    { name: 'rightUpperArm', pivot: [-0.17, 1.34, 0], weights: [[2600, 400, 1]] },
    { name: 'rightForearm', pivot: [-0.21, 1.05, -0.06], weights: [[3000, 350, 1]] },
    { name: 'rightHand', pivot: [-0.22, 0.78, 0.08], weights: [[3350, 250, 1]] },
  ],
}
const files = {
  rigged: { name: '环结 · 右臂自检.spz', mimeType: 'application/octet-stream', buffer: rigged },
  sidecar: {
    name: '环结 · 右臂自检.SPLAT-RIG.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(rig)),
  },
  bare: { name: '环结 · 原色.spz', mimeType: 'application/octet-stream', buffer: bare },
  vrm: { name: '工坊形象.vrm', mimeType: 'application/octet-stream', buffer: vrm },
  upper: { name: '环结高位自检.spz', mimeType: 'application/octet-stream', buffer: upper },
}
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = {
  chrome: browser.version(),
  fixtures: { splats: count, raisedByMeters: shift / 2 ** raised[13] },
  quiet: {},
  errors: [],
  graphics: {},
}
let lastPage
const url = site.url + 'habitat.html?diagnostics#project-island'
const click = (p, selector) => p.locator(selector).first().click()
const guide = (p) => p.evaluate(() => window.__habitat.stage.guide)
const slot = (html, id) => {
  const marker = 'id="' + id + '">'
  assert.ok(html.includes(marker), 'missing player slot ' + id)
  return JSON.parse(html.split(marker)[1].split('</script>')[0])
}
const vrmKey = '/plugins/actor-vrm/atelier.vrm'
const vrmSlot = (html) => slot(html, 'forma-world-resources')[vrmKey]
const pilotFiles = (html) =>
  Object.keys(slot(html, 'forma-world-resources'))
    .filter((path) => path.startsWith('/plugins/actor-anime-code/'))
    .map((path) => path.split('/').at(-1))
    .sort()
async function createPage({ blocked = false, observe = false, mobile = false, start = url } = {}) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  const p = (lastPage = await context.newPage())
  p.setDefaultTimeout(25000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  if (blocked)
    await p.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('Disabled for test', 'SecurityError')
        },
      })
    })
  if (observe)
    await p.addInitScript(() => {
      window.__THREE_DEVTOOLS__ = new EventTarget()
      const scenes = []
      window.__THREE_DEVTOOLS__.addEventListener('observe', (event) => {
        if (event.detail.isScene) scenes.push(new WeakRef(event.detail))
      })
      window.__pedestalWatch = () => {
        const object = scenes
          .map((scene) => scene.deref()?.getObjectByName('splat-pedestal'))
          .find(Boolean)
        if (!object) throw Error('No pedestal was mounted')
        const state = (window.__pedestalEvidence = { geometry: 0, material: 0, shadow: 0 })
        object.geometry.addEventListener('dispose', () => state.geometry++)
        object.material.addEventListener('dispose', () => state.material++)
        object.onBeforeShadow = () => state.shadow++
        return {
          center: object.position.toArray(),
          height: object.geometry.parameters.height,
          cast: object.castShadow,
          receive: object.receiveShadow,
        }
      }
    })
  p.on('pageerror', (e) => report.errors.push(e.message.slice(0, 260)))
  p.on('console', (e) => {
    if (e.type() === 'error') report.errors.push(e.text().slice(0, 260))
  })
  if (start.startsWith('file:')) await context.setOffline(true)
  await p.goto(start)
  await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await waitForHabitat(p)
  return p
}
async function openPanel(p) {
  if (!(await p.locator('#companion-panel').isVisible())) await click(p, '#companion')
  await p.locator('#companion-library-status').waitFor()
}
async function settled(p, name) {
  report.quiet[name] = await measureQuiet(p)
}
async function row(p, name) {
  const result = p.locator('#companion-library [data-companion-key]').filter({ hasText: name })
  await result.waitFor()
  assert.equal(await result.count(), 1, name + ' must identify exactly one entry')
  return result
}
async function selected(p, name) {
  const entry = await row(p, name)
  await entry.locator('[data-companion-use][aria-pressed="true"]').waitFor()
  await waitForHabitat(p)
  return entry
}
async function stateReady(p, state = 'ready') {
  await p.locator('#companion-library-status[data-state="' + state + '"]').waitFor()
}
async function chooseActor(p, id) {
  await click(p, '#select-' + id)
  await p.waitForFunction(
    (actor) => window.__habitat?.spec?.character.actor === actor && window.__habitat.stage.guide?.ready,
    id,
  )
  await waitForHabitat(p)
}
async function importFile(p, id, payload, name, state = 'ready') {
  await p.locator('[data-import-actor="' + id + '"]').setInputFiles(payload)
  await selected(p, name)
  await stateReady(p, state)
}
async function useEntry(p, name, state = 'ready') {
  const entry = await row(p, name)
  await entry.locator('[data-companion-use]').click()
  await selected(p, name)
  await stateReady(p, state)
}
async function deleteEntry(p, name) {
  const entry = await row(p, name)
  await entry.locator('[data-companion-delete]').click()
  await entry.waitFor({ state: 'detached' })
  await stateReady(p)
}
async function screenshot(p, name) {
  const over = await p.evaluate(() => {
    const panel = document.querySelector('#companion-panel')
    return Math.max(
      document.documentElement.scrollWidth - innerWidth,
      panel.hidden ? 0 : panel.scrollWidth - panel.clientWidth,
    )
  })
  assert.equal(over, 0, 'layout overflow: ' + name)
  await p.screenshot({ path: join(captures, name + '.png'), scale: 'css', animations: 'disabled' })
}
async function exportPlayer(p, name) {
  if (await p.locator('#companion-panel').isVisible()) await click(p, '#companion-close')
  await waitForHabitat(p)
  await click(p, '#export')
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  const file = join(downloads, name + '.html')
  await download.saveAs(file)
  return readFile(file, 'utf8')
}
async function catalog() {
  const p = await createPage()
  try {
    await openPanel(p)
    await stateReady(p)
    await chooseActor(p, 'splat-gnm')
    await importFile(p, 'splat-gnm', [files.rigged, files.sidecar], files.rigged.name)
    assert.equal((await guide(p)).canManipulate, true)
    await importFile(p, 'splat-gnm', files.bare, files.bare.name)
    assert.equal((await guide(p)).canManipulate, false)
    await chooseActor(p, 'vrm')
    await importFile(p, 'vrm', files.vrm, files.vrm.name)
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 3)
    const rigDescription = await (await row(p, files.rigged.name)).textContent()
    const bareDescription = await (await row(p, files.bare.name)).textContent()
    const vrmDescription = await (await row(p, files.vrm.name)).textContent()
    assert.match(rigDescription, /SPZ/i)
    assert.match(rigDescription, /3[,，]?600/)
    assert.match(rigDescription, /支持亲手操作/)
    assert.match(bareDescription, /SPZ/i)
    assert.match(bareDescription, /3[,，]?600/)
    assert.match(bareDescription, /仅整体姿态|不支持亲手操作/)
    assert.match(vrmDescription, /VRM/i)
    for (const description of [rigDescription, bareDescription, vrmDescription])
      assert.match(description, /\d+(?:\.\d+)?\s*(?:bytes\b|字节|[KMG]i?B\b|B\b)/i)
    await screenshot(p, 'library-three')
    await p.reload()
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    await stateReady(p)
    await selected(p, files.vrm.name)
    assert.equal(await p.evaluate(() => window.__habitat.spec.character.actor), 'vrm')
    await settled(p, 'vrm-reload')
    const vrmHtml = await exportPlayer(p, 'selected-vrm')
    assert.deepEqual(pilotFiles(vrmHtml), [])
    assert.deepEqual(decodeResource(vrmSlot(vrmHtml), vrmKey), vrm)
    assert.ok(
      !vrmHtml.includes(rigged.toString('base64')) && !vrmHtml.includes(bare.toString('base64')),
    )
    assert.ok(!vrmHtml.includes(rig.attribution.author))
    assert.ok(!vrmHtml.includes(files.rigged.name) && !vrmHtml.includes(files.bare.name))
    await recipient()
    lastPage = p
    await openPanel(p)
    await useEntry(p, files.rigged.name)
    assert.equal((await guide(p)).canManipulate, true)
    await useEntry(p, files.bare.name)
    assert.equal((await guide(p)).canManipulate, false)
    await settled(p, 'switch-splat')
    // The library stays on this device. A Pilot export carries neither the
    // previously selected SPZ nor the imported VRM or rig attribution.
    await chooseActor(p, 'anime-code')
    await stateReady(p)
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 3)
    await screenshot(p, 'library-pilot')
    const pilot = await exportPlayer(p, 'selected-pilot')
    assert.deepEqual(decodeResource(vrmSlot(pilot), vrmKey), originalVrm)
    assert.ok(!pilot.includes('id="forma-stock-vrm">'))
    const included = pilotFiles(pilot)
    assert.deepEqual(included, ['clear.png', 'coat.webp', 'legs.png', 'pilot.glb', 'pistol.glb'])
    for (const file of [files.rigged, files.bare, files.vrm]) {
      assert.ok(!pilot.includes(file.buffer.toString('base64')))
      assert.ok(!pilot.includes(file.name))
    }
    assert.ok(!pilot.includes(rig.attribution.author))
    report.pilot = { included, importedEntries: 3, privateFilesAbsent: true }
    await openPanel(p)
    await useEntry(p, files.rigged.name)
    await p.locator('#splat-pedestal').uncheck()
    await stateReady(p)
    const splatHtml = await exportPlayer(p, 'selected-splat')
    assert.deepEqual(pilotFiles(splatHtml), [])
    const packet = slot(splatHtml, 'forma-splat-companion')
    assert.equal(packet.spz, rigged.toString('base64'))
    assert.equal(packet.rig.attribution.author, rig.attribution.author)
    assert.ok(
      !splatHtml.includes(bare.toString('base64')) && !splatHtml.includes(vrm.toString('base64')),
    )
    assert.ok(!splatHtml.includes(files.bare.name) && !splatHtml.includes(files.vrm.name))
    await p.reload()
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    await stateReady(p)
    await selected(p, files.rigged.name)
    assert.equal((await guide(p)).canManipulate, true)
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 3)
    assert.equal((await guide(p)).pedestal.visible, false)
    assert.equal(await p.locator('#splat-pedestal').isChecked(), false)
    await p.locator('#splat-pedestal').check()
    await stateReady(p)
    await settled(p, 'reload')
    await screenshot(p, 'library-reloaded')
    await deleteEntry(p, files.bare.name)
    await selected(p, files.rigged.name)
    await deleteEntry(p, files.rigged.name)
    await p.waitForFunction(
      () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.selfcheck,
    )
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 1)
    await p.reload()
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    await stateReady(p)
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 1)
    await row(p, files.vrm.name)
    assert.equal(
      await p.locator('#companion-library [data-companion-use][aria-pressed="true"]').count(),
      0,
    )
    report.catalog = {
      imported: 3,
      restored: files.rigged.name,
      deleted: 2,
      remaining: files.vrm.name,
      splatExportBytes: Buffer.byteLength(splatHtml),
      vrmExportBytes: Buffer.byteLength(vrmHtml),
      onlyActiveExported: true,
      pedestalSettingRestored: true,
    }
  } finally {
    await p.context().close()
  }
}
async function memoryFallback() {
  const p = await createPage({ blocked: true })
  try {
    await openPanel(p)
    await stateReady(p, 'memory')
    assert.match(await p.locator('#companion-library-status').textContent(), /仅本次会话/)
    await chooseActor(p, 'splat-gnm')
    await importFile(p, 'splat-gnm', files.rigged, files.rigged.name, 'memory')
    await importFile(p, 'splat-gnm', files.bare, files.bare.name, 'memory')
    assert.equal(await p.locator('#companion-library [data-companion-key]').count(), 2)
    await useEntry(p, files.rigged.name, 'memory')
    await settled(p, 'memory-fallback')
    await screenshot(p, 'library-memory')
    report.memory = {
      status: await p.locator('#companion-library-status').textContent(),
      imported: 2,
      switched: true,
    }
  } finally {
    await p.context().close()
  }
}
async function pedestal() {
  const p = await createPage({ observe: true })
  try {
    await openPanel(p)
    await stateReady(p)
    await chooseActor(p, 'turntable')
    await p.waitForFunction(() => window.__matsynth?.phase === 'ready')
    await click(p, '#companion-close')
    await waitForHabitat(p)
    await openPanel(p)
    await chooseActor(p, 'anime-code')
    report.graphics.before = await p.evaluate(() => ({ ...window.liveGL }))
    await chooseActor(p, 'splat-gnm')
    await importFile(p, 'splat-gnm', files.upper, files.upper.name)
    const on = (await guide(p)).pedestal
    assert.ok(on?.visible && on.height > 0.18)
    const support = await p.evaluate(() => window.__pedestalWatch())
    assert.ok(support.cast && support.receive)
    assert.ok(Math.abs(support.center[1] - on.height / 2) < 1e-6)
    assert.ok(Math.abs(support.height - on.height) < 1e-6)
    assert.equal(await p.locator('#splat-pedestal').isChecked(), true)
    assert.match(await p.locator('#splat-pedestal-note').textContent(), /检测到半身模型/)
    await p.locator('#splat-pedestal').uncheck()
    await p.waitForFunction(() => window.__habitat.stage.guide?.pedestal?.visible === false)
    await settled(p, 'pedestal-off')
    await p.locator('#splat-pedestal').check()
    await p.waitForFunction(() => window.__habitat.stage.guide?.pedestal?.visible === true)
    await settled(p, 'pedestal-on')
    await click(p, '#companion-view-full')
    await waitForHabitat(p)
    await screenshot(p, 'pedestal-preview')
    await click(p, '#companion-close')
    await waitForHabitat(p)
    await screenshot(p, 'pedestal-scene')
    await settled(p, 'pedestal-world')
    const drawn = await p.evaluate(() => window.__pedestalEvidence.shadow)
    assert.ok(drawn > 0, 'pedestal did not enter the shadow pass')
    await openPanel(p)
    await chooseActor(p, 'anime-code')
    report.graphics.after = await p.evaluate(() => ({ ...window.liveGL }))
    assert.equal(Object.keys(report.graphics.before).length, 10)
    assert.deepEqual(report.graphics.after, report.graphics.before)
    const released = await p.evaluate(() => window.__pedestalEvidence)
    assert.deepEqual(
      { geometry: released.geometry, material: released.material },
      { geometry: 1, material: 1 },
    )
    report.pedestal = {
      ...support,
      height: on.height,
      shadowPasses: drawn,
      released: { geometry: released.geometry, material: released.material },
    }
  } finally {
    await p.context().close()
  }
}
async function batch() {
  const p = await createPage({ mobile: true })
  try {
    await openPanel(p)
    const input = p.locator('#companion-files')
    await input.setInputFiles([files.rigged, files.bare, { ...files.sidecar, name: 'splat-rig.json' }])
    await p
      .locator('.companion-shelf')
      .getByText(/无法唯一匹配/)
      .waitFor()
    assert.equal(await p.locator('[data-companion-key]').count(), 0)
    await input.setInputFiles([files.vrm, files.rigged, files.sidecar, files.bare])
    await selected(p, files.bare.name)
    await stateReady(p)
    assert.equal(await p.locator('[data-companion-key]').count(), 3)
    assert.match(await (await row(p, files.rigged.name)).textContent(), /支持亲手操作/)
    assert.match(await (await row(p, files.vrm.name)).textContent(), /支持亲手操作/)
    await useEntry(p, files.rigged.name)
    assert.equal((await guide(p)).canManipulate, true)
    await settled(p, 'mobile-batch')
    await screenshot(p, 'library-mobile')
    report.batch = { viewport: [390, 844], imported: 3, ambiguousRejected: true }
  } finally {
    await p.context().close()
  }
}

// Inspect the actual records, not just the visible rows. Even after an online
// reload, a remotely hosted model and bone weights stay out of IndexedDB.
async function remote() {
  const requests = []
  const server = createServer((req, res) => {
    const spz = req.url === '/companion.spz'
    const json = req.url === '/companion.splat-rig.json'
    requests.push(req.url)
    res.writeHead(spz || json ? 200 : 404, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'Content-Type': json ? 'application/json' : 'application/octet-stream',
    })
    res.end(json ? files.sidecar.buffer : spz ? rigged : undefined)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const base = 'http://127.0.0.1:' + server.address().port
  const ref = { url: base + '/companion.spz', rigUrl: base + '/companion.splat-rig.json' }
  const p = await createPage()
  try {
    await openPanel(p)
    await chooseActor(p, 'splat-gnm')
    if (!(await p.locator('#remote-companion').evaluate((d) => d.open)))
      await click(p, '#remote-companion summary')
    await p.locator('#remote-url').fill(ref.rigUrl)
    await click(p, '#remote-load')
    await selected(p, 'companion.spz')
    await stateReady(p)
    assert.equal((await guide(p)).canManipulate, true)
    await p.reload()
    await p.waitForFunction(
      () =>
        window.__habitat?.stage.guide?.canManipulate &&
        window.__habitat.spec.character.actor === 'splat-gnm',
    )
    await openPanel(p)
    await selected(p, 'companion.spz')
    await stateReady(p)
    assert.equal(await p.locator('[data-companion-key]').count(), 1)
    const db = await p.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const query = indexedDB.open('forma-companions-v1', 1)
          query.onerror = () => reject(query.error)
          query.onsuccess = () => {
            const database = query.result
            const tx = database.transaction(['info', 'body', 'settings'])
            const infos = tx.objectStore('info').getAll()
            const bodies = tx.objectStore('body').getAllKeys()
            const selection = tx.objectStore('settings').get('selected')
            tx.oncomplete = () => {
              database.close()
              resolve({ infos: infos.result, bodies: bodies.result, selected: selection.result })
            }
            tx.onabort = () => reject(tx.error)
          }
        }),
    )
    assert.deepEqual(db.bodies, [])
    assert.equal(db.infos.length, 1)
    assert.equal(db.selected, db.infos[0].key)
    assert.deepEqual(db.infos[0].remote, ref)
    assert.ok(!JSON.stringify(db).includes(rig.attribution.author))
    assert.deepEqual(
      requests.slice().sort(),
      [
        '/companion.spz',
        '/companion.splat-rig.json',
        '/companion.spz',
        '/companion.splat-rig.json',
      ].sort(),
    )
    await settled(p, 'remote-reload')
    const html = await exportPlayer(p, 'selected-remote')
    assert.deepEqual(slot(html, 'forma-remote-companion'), {
      format: 'forma.remote-companion.v1',
      ...ref,
    })
    assert.equal(slot(html, 'forma-splat-companion'), null)
    assert.ok(!html.includes(rig.attribution.author) && !html.includes(rigged.toString('base64')))
    report.remote = {
      requests,
      selected: true,
      metadataEntries: db.infos.length,
      binaryEntries: db.bodies.length,
      referenceOnlyExport: true,
    }
  } finally {
    await p.context().close()
    await new Promise((done) => server.close(done))
  }
}

async function recipient() {
  const start = pathToFileURL(join(downloads, 'selected-vrm.html')).href + '?diagnostics'
  const p = await createPage({ start })
  try {
    await openPanel(p)
    assert.equal(await p.evaluate(() => window.__habitat.spec.character.actor), 'vrm')
    assert.equal(await p.locator('[data-companion-key]').count(), 0)
    // The downloaded VRM file excludes the optional Pilot model. Switch to
    // the bundled turntable to exercise stock VRM restoration while offline.
    assert.equal(await p.locator('#select-anime-code').isDisabled(), true)
    await chooseActor(p, 'turntable')
    const html = await exportPlayer(p, 'switched')
    assert.deepEqual(pilotFiles(html), [])
    assert.ok(!html.includes(vrm.toString('base64')))
    assert.deepEqual(decodeResource(vrmSlot(html), vrmKey), originalVrm)
    assert.ok(!html.includes('id="forma-stock-vrm">"'))
    await openPanel(p)
    // A compact VRM player has no 3DGS plugin. Its shelf must still be usable.
    assert.equal(await p.locator('#companion-files').getAttribute('accept'), '.vrm')
    const own = { ...files.vrm, name: '接收者自带.vrm', buffer: originalVrm }
    await p.locator('#companion-files').setInputFiles(own)
    await selected(p, own.name)
    await stateReady(p)
    await p.reload()
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    const restored = await selected(p, own.name)
    assert.match(await restored.textContent(), /支持亲手操作/)
    assert.equal(await p.evaluate(() => window.__habitat.spec.character.actor), 'vrm')
    await settled(p, 'offline-reload')
    await p.goto(pathToFileURL(join(downloads, 'switched.html')).href + '?diagnostics')
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    assert.equal(await p.locator('[data-companion-key]').count(), 0)
    // Replace only the embedded VRM, keeping the same file path, world and
    // asset length. A previous local selection must not override this file.
    const path = join(downloads, 'selected-vrm.html')
    const archive = await readFile(path, 'utf8')
    const other = Buffer.from(vrm)
    other[boundary] = 9 // alternate JSON whitespace in the GLB chunk
    const replaced = archive.replace(vrmSlot(archive), other.toString('base64'))
    assert.ok(archive !== replaced)
    assert.deepEqual(slot(archive, 'portable'), slot(replaced, 'portable'))
    await writeFile(path, replaced)
    await p.goto(start)
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    await openPanel(p)
    assert.equal(
      await p.locator('[data-companion-key]').count(),
      0,
      'replaced file inherited previous library',
    )
    const again = await exportPlayer(p, 'new-vrm-again')
    assert.deepEqual(
      decodeResource(vrmSlot(again), vrmKey),
      other,
      'replacement was overridden by the prior choice',
    )
    report.recipient = {
      samePathReplacementIsolated: true,
      offline: true,
      restoredStock: true,
      oldVrmAbsent: true,
      fileReload: true,
      librariesIsolated: true,
    }
  } finally {
    await p.context().close()
  }
}

async function walk() {
  const p = await createPage({ start: url.replace('#project-island', '#golden-meadow') })
  try {
    await click(p, '#orbit')
    await waitForHabitat(p)
    await openPanel(p)
    await chooseActor(p, 'splat-gnm')
    await importFile(p, 'splat-gnm', files.upper, files.upper.name)
    await click(p, '#companion-close')
    await waitForHabitat(p)
    const pose = '#at=0.42,1.65,-0.02,-2.3490003697020527,-0.226646897219906,1.02&sun=1172&by=walk'
    await p.evaluate((h) => (location.hash = h), pose)
    await p.waitForFunction(
      () =>
        window.__habitat.stage.navigation.mode === 'walk' &&
        Math.abs(window.__habitat.stage.navigation.position[0] - 0.42) < 0.001,
    )
    await settled(p, 'pedestal-walk')
    assert.equal((await guide(p)).pedestal.visible, true)
    report.walk = { pose, pedestal: (await guide(p)).pedestal }
    await screenshot(p, 'pedestal-walk')
  } finally {
    await p.context().close()
  }
}
try {
  console.log(captures)
  for (const test of [catalog, memoryFallback, pedestal, walk, batch, remote]) {
    console.log('Chrome', test.name)
    await test()
  }
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  console.log(
    'PASS',
    JSON.stringify({
      catalog: report.catalog,
      memory: report.memory,
      pedestal: report.pedestal,
      quietWindows: Object.keys(report.quiet).length,
      graphics: report.graphics,
    }),
  )
} catch (error) {
  if (lastPage && !lastPage.isClosed())
    await lastPage.screenshot({ path: join(captures, 'failure.png'), scale: 'css' })
  console.error('browser errors', report.errors, 'static errors', site.errors)
  throw error
} finally {
  await writeFile(join(captures, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
  await site.close()
  await rm(downloads, { recursive: true, force: true })
}
