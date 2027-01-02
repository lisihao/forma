/** Production Chrome only. Observe the mounted Pilot, never replace the actor,
 * grant a reward or inject an application state. Run after npm run build. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import motionCatalog from '../src/motion/catalog.json' with { type: 'json' }
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const ci = process.argv.includes('--ci')
const out = resolve(ci ? 'test-results/actor-customize' : 'deliverables/Habitat-D1-ActorCustomize')
const photos = join(out, 'screenshots')
await mkdir(photos, { recursive: true })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (name, value) =>
  writeFile(join(out, name + '.json'), JSON.stringify(value, null, 2) + '\n')
const runtime = await readFile('dist/forma-habitat-runtime.html')
// Measured on the clean 4383db3 archive with this lockfile and Node 24.13.0.
// CI may use a different Node version. Always record both versions and bytes.
const baseline = {
  source: '4383db3',
  node: 'v24.13.0',
  runtime: 1458493,
  actor: 4135269,
  runtimeSha256: 'e691b1c57bea788b7964115f7c4518fea65553866aa0debb36ef111eaed5e064',
}
const pilotFiles = await Promise.all(
  ['pilot.glb', 'coat.webp', 'legs.png', 'clear.png', 'pistol.glb'].map(async (file) => {
    const bytes = await readFile('public/plugins/actor-anime-code/' + file)
    return { file, bytes: bytes.length, sha256: sha(bytes) }
  }),
)
const actorBytes = pilotFiles.reduce((total, file) => total + file.bytes, 0)
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  chrome: browser.version(),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  ci,
  bytes: {
    baseline,
    runtime: runtime.length,
    runtimeSha256: sha(runtime),
    runtimeDelta: runtime.length - baseline.runtime,
    pilotFiles,
    actorBytes,
    actorDelta: actorBytes - baseline.actor,
  },
  shots: {},
  quiet: {},
  pages: {},
  hands: {},
  deltas: {},
  errors: [],
}
const home = site.url + 'habitat.html?diagnostics#co-built-home'
const pilot = 'anime-code'
const original = { outerwear: 'long-coat', accessory: 'none' }
const jacket = { outerwear: 'cropped-jacket', accessory: 'hair-clip' }
const shape = {
  cheekWidth: -0.72,
  jawContour: -0.67,
  eyeShape: 0.79,
  shoulderWidth: 0.7,
  waistCurve: -0.76,
}
const palette = { iris: '#227f88', hair: '#563d59', highlight: '#d6a77a', outfit: 'maple' }
const names = ['海岬长风衣', '星屑短外套']
const noCalls = { calls: 0, input: 0, output: 0, unknown: 0 }
const click = async (page, selector) => {
  await page.locator(selector).click()
  if (selector === '#companion')
    await page.waitForSelector('#companion-close', { state: 'visible', timeout: 30_000 })
}
const snapshot = (page) =>
  page.evaluate(() => {
    const { spec, home, stage, revision, bill, facts, pluginErrors } = window.__habitat
    return {
      revision,
      actor: spec.character.actor,
      appearance: spec.character.appearance,
      guide: stage.guide,
      home,
      bill,
      pluginErrors,
      completed: facts.completed,
      skills: spec.widgets.find((w) => w.id === 'home_console')?.config.aiCompanion.capabilities.skills,
      lamp: stage.outdoor?.practical,
      presence: stage.metrics.presence,
      stream: stage.interaction?.stream,
    }
  })
async function ready(page, actor = pilot) {
  await page.waitForFunction(
    (id) => {
      const h = window.__habitat
      return (
        h?.spec.character.actor === id &&
        h.stage?.guide?.ready &&
        Object.values(h.stage.widgets).every((w) => !w || w.phase === 'ready')
      )
    },
    actor,
    { polling: 100 },
  )
  await waitForHabitat(page)
}
async function quiet(page, name) {
  const delta = (report.quiet[name] = await measureQuiet(page))
  const s = await snapshot(page)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.bill, noCalls)
  if (s.home) assert.deepEqual(s.home.intentBill, noCalls)
  assert.equal(
    await page.evaluate(() => document.querySelector('#scene').getContext('webgl2').getError()),
    0,
  )
  console.log(name, 'idle', delta)
}
async function pageFor(name, url, phone = false) {
  const offline = url.startsWith('file:')
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 960 }
  const page = await browser.newPage({
    viewport,
    hasTouch: phone,
    isMobile: phone,
    locale: 'zh-CN',
    deviceScaleFactor: (phone ? 2 : 1) * (ci ? 0.375 : 1),
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.setDefaultTimeout(ci ? 100000 : 30000)
  const stats = (report.pages[name] = { offline, viewport, http: 0, models: 0, errors: 0 })
  const error = (s) => {
    stats.errors++
    report.errors.push(name + ' ' + s.slice(0, 450))
  }
  page.on('pageerror', (e) => error(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(OPERATION|VALUE|ENUM)|context lost/i.test(m.text()))
      error(m.text())
  })
  page.on('websocket', (s) => error(s.url()))
  page.on('response', (r) => {
    if (r.status() >= 400) error(r.status() + ' ' + r.url())
  })
  page.on('request', (r) => {
    const u = r.url()
    if (!/^https?:/.test(u)) return
    stats.http++
    if (u.includes('/api/') || u.includes('/chat/completions')) stats.models++
    if (offline || !u.startsWith(site.url)) error(u)
  })
  if (offline) await page.context().setOffline(true)
  await instrumentGL(page)
  await instrumentLifetime(page)
  await page.addInitScript(() => {
    // Inspect the live skin, shared outline buffers and the actual camera.
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail: renderer }) => {
      if (!renderer.isWebGLRenderer) return
      const draw = renderer.render.bind(renderer)
      renderer.render = (scene, camera) => {
        if (camera.isPerspectiveCamera && scene.getObjectByName('Torso')?.isSkinnedMesh)
          window.d1 = { scene, camera, renderer, draw }
        return draw(scene, camera)
      }
    })
  })
  await page.goto(url)
  await ready(page)
  const device = await page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      renderer: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      online: navigator.onLine,
      dpr: devicePixelRatio,
      bill: window.__habitat.bill,
    }
  })
  Object.assign(stats, device)
  if (offline) assert.equal(device.online, false)
  console.log(name, device.renderer, viewport, device.dpr)
  return page
}
async function image(name, bytes) {
  await writeFile(join(photos, name + '.png'), bytes)
  report.shots[name] = { bytes: bytes.length, sha256: sha(bytes) }
}
async function shot(page, name, canvas = false) {
  const bytes = await (canvas ? page.locator('#scene') : page).screenshot({
    scale: 'css',
    animations: 'disabled',
  })
  await image(name, bytes)
  return bytes
}
async function pixels(page, first, second) {
  // Compare screenshots in CSS pixels. The background mask isolates contour
  // changes from a mere tint change, even on the software renderer.
  return page.evaluate(
    async (frames) => {
      const data = []
      let width, height
      for (const frame of frames) {
        const raw = Uint8Array.from(atob(frame), (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([raw], { type: 'image/png' }))
        if (width && (width !== bitmap.width || height !== bitmap.height))
          throw Error('camera size changed')
        width = bitmap.width
        height = bitmap.height
        const ctx = new OffscreenCanvas(width, height).getContext('2d')
        ctx.drawImage(bitmap, 0, 0)
        data.push(ctx.getImageData(0, 0, width, height).data)
        bitmap.close()
      }
      const [a, b] = data
      const foreground = (v, i) => Math.max(...[0, 1, 2].map((k) => Math.abs(v[i + k] - v[k]))) > 18
      let changed = 0,
        silhouette = 0
      for (let i = 0; i < a.length; i += 4) {
        if (
          Math.max(
            Math.abs(a[i] - b[i]),
            Math.abs(a[i + 1] - b[i + 1]),
            Math.abs(a[i + 2] - b[i + 2]),
          ) > 12
        )
          changed++
        if (foreground(a, i) !== foreground(b, i)) silhouette++
      }
      return { width, height, changed, silhouette }
    },
    [first.toString('base64'), second.toString('base64')],
  )
}
async function frame(page, size, angle = 0) {
  await click(page, '#companion-view-' + size)
  if (angle) await click(page, '[data-angle="' + angle + '"]')
  await waitForHabitat(page)
}
async function views(page, name) {
  const shots = {}
  for (const [tag, size, angle] of [
    ['front', 'face', 0],
    ['portrait-3q', 'face', 37],
    ['profile', 'face', 90],
    ['torso', 'half', 0],
    ['three-quarter', 'half', 37],
    ['side', 'half', 90],
    ['back', 'full', 180],
    ['full', 'full', 0],
  ]) {
    await frame(page, size, angle)
    shots[tag] = await shot(page, name + '-' + tag, true)
  }
  await click(page, '#look-gesture')
  await page.waitForFunction(() => window.__habitat.stage.guide.point > 0.99)
  const g = (await snapshot(page)).guide
  assert.ok(g.wrist[1] > 1.4 && g.grip.wristAngleDeg < 48.01)
  shots.raised = await shot(page, name + '-raised', true)
  if ((await snapshot(page)).presence?.id === 'pilot-fit') await click(page, '#look-gesture')
  await waitForHabitat(page)
  return shots
}
async function geometry(page, capture = false) {
  return page.evaluate((capture) => {
    const { scene, camera, renderer } = window.d1
    const read = (name) => scene.getObjectByName(name)
    const result = {}
    if (capture) window.d1Rest = new WeakMap()
    for (const name of ['Face', 'Torso', 'Coat', 'cropped-jacket', 'hair-clip']) {
      const m = read(name),
        line = read(name + ' outline')
      if (
        !m.isSkinnedMesh ||
        !line.isSkinnedMesh ||
        line.skeleton !== m.skeleton ||
        m.skeleton !== read('Torso').skeleton ||
        !m.castShadow ||
        line.visible !== m.visible ||
        line.geometry !== m.geometry ||
        !m.material.isShaderMaterial ||
        !line.material.isShaderMaterial
      )
        throw Error('unpaired skin / shadow / outline ' + name)
      const g = m.geometry,
        p = g.attributes.position
      if (capture) window.d1Rest.set(m, p.array.slice())
      const rest = window.d1Rest.get(m)
      let minY = Infinity,
        centerHem = Infinity,
        max = 0,
        projected = 0
      const a = m.position.clone(),
        b = a.clone()
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i)
        minY = Math.min(minY, y)
        if (Math.abs(p.getX(i)) < 0.12) centerHem = Math.min(centerHem, y)
        if (!rest) continue
        const offset = i * 3
        a.fromArray(rest, offset)
        b.fromBufferAttribute(p, i)
        const d = a.distanceTo(b)
        if (!d) continue
        max = Math.max(max, d)
        // Project both points through exactly the same live bones and lens.
        m.applyBoneTransform(i, a).applyMatrix4(m.matrixWorld).project(camera)
        m.applyBoneTransform(i, b).applyMatrix4(m.matrixWorld).project(camera)
        projected = Math.max(
          projected,
          Math.hypot(
            ((a.x - b.x) * renderer.domElement.clientWidth) / 2,
            ((a.y - b.y) * renderer.domElement.clientHeight) / 2,
          ),
        )
      }
      result[name] = {
        vertices: p.count,
        triangles: g.index.count / 3,
        visible: m.visible,
        minY,
        centerHem,
        maxMm: max * 1000,
        projectedPx: projected,
      }
    }
    return result
  }, capture)
}
const slider = (p, id, n) => p.locator('#morph-' + id).fill(String(n))
async function tryOn(p) {
  for (const [id, n] of Object.entries(shape)) await slider(p, id, n)
  await click(p, '#garment-cropped-jacket')
  await click(p, '#garment-hair-clip')
}
async function saveLook(p, name) {
  await click(p, '#look-nav-profiles')
  await p.fill('#look-name', name)
  await click(p, '#look-save')
  await p.getByRole('button', { name, exact: true }).waitFor()
}
function checkJacket(s) {
  assert.deepEqual(s.guide.garments, jacket)
  assert.deepEqual(s.guide.morphs, shape)
  for (const [id, value] of Object.entries(palette)) assert.equal(s.guide[id], value, id)
  assert.equal(s.guide.pistol, false)
}
async function chooseColors(p) {
  await click(p, '#look-nav-colors')
  await click(p, '#companion-highlight-d6a77a')
  for (const id of ['iris', 'hair']) await p.fill('#look-color-' + id, palette[id])
  await click(p, '#companion-outfit-maple')
}
async function fitting(p) {
  await click(p, '#companion')
  await p.waitForSelector('#look-nav-sculpt', { state: 'visible', timeout: 30_000 })
  await waitForHabitat(p)
  const base = await snapshot(p)
  assert.deepEqual(base.guide.garments, original)
  const rest = (report.rest = await geometry(p, true))
  assert.ok(rest.Coat.visible && !rest['cropped-jacket'].visible && !rest['hair-clip'].visible)
  assert.ok(rest['cropped-jacket'].centerHem - rest.Coat.centerHem > 0.65)
  assert.ok(rest['cropped-jacket'].triangles < rest.Coat.triangles)
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  const before = await views(p, 'long')
  await frame(p, 'face')
  await click(p, '#look-nav-sculpt')
  const rect = await p.locator('#morph-cheekWidth').boundingBox()
  await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await p.mouse.down()
  await p.mouse.move(rect.x + rect.width * 0.9, rect.y + rect.height / 2, { steps: 8 })
  await p.mouse.up()
  assert.ok((await snapshot(p)).guide.morphs.cheekWidth > 0.4)
  await tryOn(p)
  await chooseColors(p)
  await waitForHabitat(p)
  const draft = await snapshot(p)
  checkJacket(draft)
  assert.equal(draft.revision, base.revision)
  assert.deepEqual(draft.appearance, base.appearance)
  await click(p, '#look-compare')
  assert.deepEqual((await snapshot(p)).guide.garments, original)
  await click(p, '#look-compare')
  checkJacket(await snapshot(p))
  await click(p, '#look-cancel')
  const canceled = await snapshot(p)
  assert.equal(canceled.revision, base.revision)
  assert.deepEqual(canceled.appearance, base.appearance)
  assert.deepEqual(canceled.guide.garments, original)
  for (const info of Object.values(await geometry(p))) assert.equal(info.maxMm, 0)
  await saveLook(p, names[0])
  assert.equal((await snapshot(p)).revision, base.revision)
  await click(p, '#look-apply')
  const first = await snapshot(p)
  assert.equal(first.revision, base.revision + 1)
  assert.ok(first.appearance.profileId)
  // Isolate the silhouette at identical colour, pose, light and body shape.
  await frame(p, 'full')
  const uncut = await shot(p, 'same-palette-long', true)
  await click(p, '#garment-cropped-jacket')
  await waitForHabitat(p)
  const cut = await shot(p, 'same-palette-cropped', true)
  report.deltas.coatOnly = await pixels(p, uncut, cut)
  assert.ok(report.deltas.coatOnly.silhouette > 2000)
  await click(p, '#look-cancel')
  await frame(p, 'face')
  for (const [id, n] of Object.entries(shape)) {
    if (id === 'shoulderWidth') await frame(p, 'half')
    const neutral =
      id === 'eyeShape' &&
      (await p.locator('#scene').screenshot({ scale: 'css', animations: 'disabled' }))
    await slider(p, id, n)
    await waitForHabitat(p)
    const mesh = id === 'shoulderWidth' || id === 'waistCurve' ? 'Torso' : 'Face'
    if (id === 'eyeShape') {
      const change = await pixels(p, neutral, await shot(p, 'eyes-only', true))
      assert.ok(change.changed > 500)
      report.deltas.eyesOnly = change
    } else {
      const part = (await geometry(p))[mesh]
      assert.ok(part.maxMm > 1 && part.projectedPx > 1, id + ' did not deform the live skin')
      report.deltas[id] = { maxMm: part.maxMm, projectedPx: part.projectedPx }
    }
    await click(p, '[data-reset="' + id + '"]')
    assert.equal((await snapshot(p)).guide.morphs[id], 0)
  }
  await tryOn(p)
  const after = await views(p, 'short')
  for (const key of Object.keys(before)) {
    const delta = (report.deltas[key] = await pixels(p, before[key], after[key]))
    assert.ok(delta.changed > 100, key + ' unchanged')
  }
  await chooseColors(p)
  await click(p, '#look-nav-wardrobe')
  await frame(p, 'half', 37)
  await p.mouse.move(12, 20)
  await shot(p, 'studio')
  await quiet(p, 'draft')
  await saveLook(p, names[1])
  const second = await snapshot(p)
  assert.equal(second.revision, first.revision)
  assert.deepEqual(second.appearance, first.appearance)
  await click(p, '#look-apply')
  const applied = await snapshot(p)
  assert.equal(applied.revision, first.revision + 1)
  assert.notEqual(applied.appearance.profileId, first.appearance.profileId)
  checkJacket(applied)
  assert.deepEqual(applied.appearance.garments, jacket)
  assert.deepEqual(applied.appearance.morphs, shape)
  const worn = (report.worn = await geometry(p))
  assert.ok(!worn.Coat.visible && worn['cropped-jacket'].visible && worn['hair-clip'].visible)
  assert.ok(worn['cropped-jacket'].maxMm > 1 && worn.Torso.maxMm > 1)
  await click(p, '#undo')
  const undone = await snapshot(p)
  assert.equal(undone.revision, applied.revision + 1)
  assert.deepEqual(undone.appearance, first.appearance)
  assert.deepEqual(undone.guide.garments, original)
  await click(p, '#redo')
  const redone = await snapshot(p)
  assert.equal(redone.revision, undone.revision + 1)
  assert.deepEqual(redone.appearance, applied.appearance)
  checkJacket(redone)
  report.history = {
    open: base.revision,
    draft: draft.revision,
    cancel: canceled.revision,
    savedLong: first.revision,
    trial: second.revision,
    apply: applied.revision,
    undo: undone.revision,
    redo: redone.revision,
  }
  for (const [name, expected] of [
    [names[0], first],
    [names[1], applied],
  ]) {
    await p.getByRole('button', { name, exact: true }).click()
    await click(p, '#look-apply')
    assert.deepEqual((await snapshot(p)).appearance, expected.appearance)
  }
  await shot(p, 'two-looks')
  await click(p, '#companion-close')
  await p.reload()
  await ready(p)
  const restored = await snapshot(p)
  checkJacket(restored)
  assert.deepEqual(restored.appearance, applied.appearance)
  assert.deepEqual(restored.home.aiCompanion, base.home.aiCompanion)
  assert.deepEqual(restored.skills, base.skills)
  await click(p, '#companion')
  assert.deepEqual(await p.locator('[data-look]').allTextContents(), names)
  assert.equal(await p.locator('[data-look][aria-pressed=true]').textContent(), names[1])
  p.once('dialog', (dialog) => dialog.accept())
  await click(p, '[data-delete-look="' + first.appearance.profileId + '"]')
  assert.deepEqual(await p.locator('[data-look]').allTextContents(), [names[1]])
  await click(p, '#companion-close')
  await waitForHabitat(p)
  return applied.appearance
}
async function setupTea(p) {
  await click(p, '#world-open')
  const ir = JSON.parse(await p.inputValue('#world-ir'))
  const island = JSON.parse(await readFile('examples/habitat/project-island.world.json', 'utf8'))
  // The stock study has no kettle. Reuse the registered assets and the
  // board's authored serving stance for BOTH runs, never move an IK anchor.
  report.fixture = { originalPose: ir.world.character.pose, assets: [] }
  delete ir.world.character.pose
  // Place the console on the other end of the same desk. The default
  // screen would intersect the kettle's approach from the board stance.
  const anchors = ir.objects.find((o) => o.id === 'home_console').config.anchors
  report.fixture.console = anchors.home_console = [4.03, 1.28, 2.42]
  ir.domain.board = { source: 'teapot', signal: 'beacon', cups: ['engine'] }
  ir.domain.tasks = [
    { id: 'engine_1', name: '泡茶', project: 'engine', urgency: 2, done: false, tags: ['茶'] },
  ]
  for (const { rule: _rule, ...o } of island.objects)
    if (['teapot', 'engine', 'beacon'].includes(o.id)) {
      if (o.id === 'beacon') o.position = [0.25, -0.28]
      ir.objects.push(o)
      report.fixture.assets.push(o.asset)
    }
  await json('same-save-input.world', ir)
  await p.fill('#world-ir', JSON.stringify(ir))
  await click(p, '#world-compile')
  await p.waitForSelector('#sheet', { state: 'hidden' })
  await ready(p)
  report.fixture.servingOrigin = (await snapshot(p)).guide.root
  await click(p, '#world-query-open')
  await p.fill('#world-query-search', 'mug')
  assert.equal((await snapshot(p)).home.query.selected, 'desk_cup')
  await click(p, '#wq-attach')
  const cup = (await snapshot(p)).home.query.results[0]
  assert.ok(cup.capabilities.includes('lamp_remote'))
  await click(p, '#world-query-close')
  await waitForHabitat(p)
  return cup
}

// Capture the right glove and the actual sleeve in the running scene, with
// a second camera on the same frame. No changes to the rig or object pose.
async function handDetail(p, name) {
  const detail = await p.evaluate(() => {
    const { scene, camera, renderer, draw } = window.d1
    const { guide, metrics } = window.__habitat.stage
    const grip = metrics.presence.grip
    if (grip.phase !== 'grasp' || grip.closure !== 1) throw Error('missed the closed grip')
    const v = () => scene.position.clone()
    const wrist = v().fromArray(guide.grip.wrist)
    const garment = scene.getObjectByName('cropped-jacket').visible ? 'cropped-jacket' : 'Coat'
    const mesh = scene.getObjectByName(garment),
      pos = mesh.geometry.attributes.position
    const q = v()
    let clearance = Infinity,
      count = 0
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) > -0.28 || pos.getY(i) > 1.08) continue
      const radius = mesh.getVertexPosition(i, q).applyMatrix4(mesh.matrixWorld).distanceTo(wrist)
      if (radius < 0.12) count++
      clearance = Math.min(clearance, radius)
    }
    const center = v().fromArray(grip.position).lerp(v().fromArray(guide.grip.elbow), 0.21)
    const lens = camera.clone()
    lens.position.set(-0.56, 0.2, 0.42).add(center)
    lens.fov = 26
    lens.zoom = 1
    lens.lookAt(center)
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    const prior = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(null)
      draw(scene, lens)
      const image = renderer.domElement.toDataURL('image/png')
      // The gameplay camera follows the handle. This wider, simultaneous
      // view also includes the source, the stream and the receiving cup.
      const wide = v().fromArray(grip.position).lerp(v().fromArray(guide.root), 0.15)
      wide.y = 1.21
      lens.position.set(-0.61, 0.37, 1.54).add(wide)
      lens.fov = 39
      lens.lookAt(wide)
      lens.updateProjectionMatrix()
      lens.updateMatrixWorld()
      draw(scene, lens)
      return {
        image,
        wide: renderer.domElement.toDataURL('image/png'),
        garment,
        count,
        nearestCuffVertexToWristMm: clearance * 1000,
      }
    } finally {
      renderer.setRenderTarget(prior)
      draw(scene, camera)
    }
  })
  await image(name, Buffer.from(detail.image.split(',')[1], 'base64'))
  await image(name.replace('-cuff', '-serving'), Buffer.from(detail.wide.split(',')[1], 'base64'))
  delete detail.wide
  delete detail.image
  assert.ok(
    detail.count > 100 &&
      detail.nearestCuffVertexToWristMm > 5 &&
      detail.nearestCuffVertexToWristMm < 120,
  )
  return detail
}
async function tea(p, name, interrupt = false) {
  const before = await snapshot(p)
  assert.equal(before.completed, 0)
  const point = await p.evaluate(() => {
    const pt = window.__habitat.stage.coords['widget/teapot']
    const box = document.querySelector('#scene').getBoundingClientRect()
    if (!pt?.visible) throw Error('teapot not visible')
    return { x: pt.x + box.x, y: pt.y + box.y }
  })
  await p.mouse.click(point.x, point.y)
  await p.waitForFunction(() => window.__habitat.stage.metrics.presence?.grip?.phase === 'reach')
  await p.evaluate(() => {
    window.samples = []
    window.recording = true
    function sample(t) {
      const { guide, metrics, interaction } = window.__habitat.stage
      const grip = metrics.presence?.grip
      if (!grip) {
        window.recording = false
        return
      }
      const { wrist, elbow, palmRoot, palm, wristAngleDeg, reachable } = guide.grip
      const subtract = (a, b) => a.map((v, i) => v - b[i])
      const a = subtract(wrist, elbow),
        b = subtract(palmRoot, wrist)
      const x = Math.hypot(...a),
        y = Math.hypot(...b)
      const cos = a.reduce((r, v, i) => r + v * b[i], 0) / (x * y)
      window.samples.push({
        t,
        phase: grip.phase,
        anchor: grip.anchorId,
        weight: grip.weight,
        root: guide.root,
        point: grip.position,
        error: 1000 * Math.hypot(...subtract(palm, grip.position)),
        wrist: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI,
        reported: wristAngleDeg,
        forearm: x * 1000,
        palm: y * 1000,
        stream: !!interaction?.stream,
        reachable,
        outerwear: guide.garments.outerwear,
        accessory: guide.garments.accessory,
      })
      requestAnimationFrame(sample)
    }
    sample(performance.now())
  })
  if (name === 'cropped') {
    await p.waitForFunction(() => window.samples.at(-1)?.weight > 0.5)
    await shot(p, 'reach')
    await p.waitForFunction(() => window.samples.at(-1)?.phase === 'grasp')
    await shot(p, 'grasp')
  }
  await p.waitForFunction(() => window.__habitat.stage.interaction.stream?.length > 0.05)
  if (interrupt) {
    await click(p, '#undo')
    const stopped = await snapshot(p)
    assert.equal(stopped.completed, 0)
    assert.equal(stopped.presence, null)
    assert.equal(stopped.stream, null)
    assert.deepEqual(stopped.appearance, before.appearance)
    assert.deepEqual(stopped.guide.root, before.guide.root)
    await waitForHabitat(p)
    await shot(p, 'interrupted')
    report.interrupt = {
      completed: stopped.completed,
      stream: stopped.stream,
      presence: stopped.presence,
    }
    return
  }
  const cuff = await handDetail(p, name + '-cuff')
  assert.equal(cuff.garment, name === 'cropped' ? 'cropped-jacket' : 'Coat')
  await shot(p, name + '-pour')
  await p.waitForFunction(() => window.samples.at(-1)?.phase === 'release')
  if (name === 'cropped') await shot(p, 'release')
  await p.waitForFunction(() => !window.recording, null, { polling: 100 })
  await waitForHabitat(p)
  const samples = await p.evaluate(() => window.samples)
  await json(name + '-contact', samples)
  const reach = samples.filter((s) => s.phase === 'reach' && s.weight >= 0.9999)
  const hold = samples.filter((s) => s.phase === 'grasp')
  const span = (key) =>
    Math.max(...samples.map((s) => s[key])) - Math.min(...samples.map((s) => s[key]))
  const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))
  const still = hold
    .slice(1)
    .flatMap((s, i) => (dist(s.point, hold[i].point) < 1e-9 ? [1000 * dist(s.root, hold[i].root)] : []))
  const dt = samples
    .slice(1)
    .map((s, i) => s.t - samples[i].t)
    .filter((v) => v > 0)
    .sort((a, b) => a - b)
  const result = (report.hands[name] = {
    samples: samples.length,
    touch: reach.length,
    hold: hold.length,
    pour: hold.filter((s) => s.stream).length,
    release: samples.filter((s) => s.phase === 'release').length,
    maxErrorMm: Math.max(...[...reach, ...hold].map((s) => s.error)),
    wristPeak: Math.max(...samples.map((s) => s.wrist)),
    heldPeak: Math.max(...hold.map((s) => s.wrist)),
    forearmSpanMm: span('forearm'),
    palmSpanMm: span('palm'),
    stillPairs: still.length,
    rootDriftMm: Math.max(...still),
    callbackIntervalP95Ms: dt[Math.ceil(0.95 * dt.length) - 1],
    cuff,
  })
  console.log(name, result)
  assert.ok(reach.length && hold.length >= 4 && result.pour && result.release)
  assert.ok(
    samples.every(
      (s) =>
        s.anchor === 'loop' &&
        Number.isFinite(s.wrist) &&
        Math.abs(s.wrist - s.reported) < 1e-4 &&
        s.outerwear === before.guide.garments.outerwear &&
        s.accessory === before.guide.garments.accessory,
    ),
  )
  assert.ok(hold.every((s) => s.reachable === true))
  assert.ok(result.maxErrorMm <= 5 && result.wristPeak <= 32 && result.heldPeak <= 24)
  assert.ok(result.forearmSpanMm <= 0.1 && result.palmSpanMm <= 0.1)
  assert.ok(still.length > 1 && result.rootDriftMm < 0.01)
  const after = await snapshot(p)
  assert.equal(after.completed, 1)
  assert.deepEqual(after.appearance, before.appearance)
  await click(p, '#undo')
  await waitForHabitat(p)
  assert.equal((await snapshot(p)).completed, 0)
}

async function ferry(p) {
  const before = await snapshot(p)
  const game = () => p.evaluate(() => window.__habitat.home)
  await click(p, '#home-play')
  const start = p.locator('[data-ferry=action]')
  await start.waitFor()
  const trip = await game()
  assert.equal(trip.place, 'ferry')
  assert.equal(trip.aiCompanion.id, before.home.aiCompanion.id)
  assert.equal(trip.userAvatar.id, before.home.userAvatar.id)
  assert.equal(trip.aiCompanion.appearance, 'beacon')
  assert.equal(trip.userAvatar.appearance, 'boat')
  await start.click()
  const guide = p.locator('[data-ferry=guide]')
  await guide.click()
  assert.equal((await game()).control, 'companion-guided')
  for (let i = 0; i < 8; i++) {
    await p.waitForFunction(
      (i) => {
        const g = window.__habitat.home.game
        return g.round === i && !g.caught
      },
      i,
      { polling: 60, timeout: 10000 },
    )
    const lane = await p.locator('[data-ferry-lane].is-guided').getAttribute('data-ferry-lane')
    if (i === 3) {
      await guide.click()
      assert.equal((await game()).control, 'user')
    }
    await click(p, '[data-ferry-lane="' + lane + '"]')
    assert.equal((await game()).game.score, i + 1)
    if (i === 3) await guide.click()
  }
  await p.waitForFunction(() => window.__habitat.home.game.phase === 'won')
  await shot(p, 'ferry')
  await start.click()
  await waitForHabitat(p)
  const back = await snapshot(p)
  assert.equal(back.home.place, 'home')
  assert.equal(back.home.control, 'user')
  assert.equal(back.revision, before.revision)
  assert.deepEqual(back.home.aiCompanion, before.home.aiCompanion)
  assert.deepEqual(back.home.userAvatar, before.home.userAvatar)
  assert.deepEqual(back.home.earned, ['asset://forma/star-lantern@1'])
  assert.deepEqual(back.appearance, before.appearance)
  assert.deepEqual(back.skills, before.skills)
  checkJacket(back)
  report.ferry = {
    score: 8,
    companion: back.home.aiCompanion,
    user: back.home.userAvatar,
    control: back.home.control,
    earned: back.home.earned,
    skills: back.skills,
  }
  await shot(p, 'return')
}
async function query(p, expected, name) {
  const previous = await snapshot(p)
  await click(p, '#world-query-open')
  await p.fill('#world-query-search', 'mug')
  const attached = (await snapshot(p)).home.query
  assert.equal(attached.selected, 'desk_cup')
  assert.deepEqual(attached.results, [expected])
  const lit = (await snapshot(p)).lamp
  assert.ok(lit > 0)
  await click(p, '#wq-lamp_remote')
  await waitForHabitat(p)
  const dark = await snapshot(p)
  assert.equal(dark.lamp, 0)
  assert.deepEqual(dark.appearance, previous.appearance)
  await shot(p, name + '-room-skill')
  await click(p, '#world-query-undo')
  await waitForHabitat(p)
  assert.equal((await snapshot(p)).lamp, lit)
  await click(p, '#world-query-close')
  await waitForHabitat(p)
  report[name + 'Query'] = {
    cup: expected.id,
    skills: expected.capabilities,
    before: lit,
    remote: dark.lamp,
  }
}
async function switchRig(p) {
  const before = await snapshot(p)
  await click(p, '#companion')
  await click(p, '#select-vrm')
  await ready(p, 'vrm')
  const other = await snapshot(p)
  assert.equal(other.guide.vrm, '1')
  assert.equal(await p.locator('[data-morph],[data-garment],#look-apply').count(), 0)
  assert.deepEqual(other.appearance, before.appearance)
  assert.equal(other.home.aiCompanion.id, before.home.aiCompanion.id)
  await shot(p, 'vrm')
  await click(p, '#select-anime-code')
  await ready(p)
  const again = await snapshot(p)
  checkJacket(again)
  assert.deepEqual(again.appearance, before.appearance)
  assert.deepEqual(again.home.aiCompanion, before.home.aiCompanion)
  assert.deepEqual(again.home.earned, before.home.earned)
  assert.equal(await p.locator('[data-morph]').count(), 5)
  report.adapter = { vrm: other.guide.name, sliders: [5, 0, 5], restored: again.home.aiCompanion.id }
  await click(p, '#companion-close')
  await waitForHabitat(p)
}
function publicIR(ir) {
  assert.equal(ir.world.character.actor, pilot)
  assert.ok(!('appearance' in ir.world.character))
  assert.doesNotMatch(
    JSON.stringify(ir),
    /"morphs"|"adapterData"|"profileId"|"garments"|cropped-jacket/,
  )
}
async function sources(p) {
  await click(p, '#world-open')
  const source = JSON.parse(await p.inputValue('#world-ir'))
  publicIR(source)
  await click(p, '#world-copy')
  const copy = JSON.parse(await p.evaluate(() => navigator.clipboard.readText()))
  publicIR(copy)
  assert.deepEqual(copy, source)
  const [file] = await Promise.all([p.waitForEvent('download'), click(p, '#world-download')])
  const data = await readFile(await file.path())
  const downloaded = JSON.parse(data)
  publicIR(downloaded)
  assert.deepEqual(downloaded, source)
  await writeFile(join(out, 'Public.world.json'), data)
  await p.keyboard.press('Escape')
  await p.locator('#sheet').waitFor({ state: 'hidden' })
  report.blueprint = {
    editor: true,
    clipboard: true,
    download: true,
    bytes: data.length,
    sha256: sha(data),
  }
}
async function publish(p, name, privateId) {
  await click(p, '#export')
  const [transfer] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  const file = join(out, name + '.html')
  await transfer.saveAs(file)
  const bytes = await readFile(file)
  const html = bytes.toString('utf8')
  const data = JSON.parse(html.match(/id="portable">([^<]+)</)[1])
  publicIR(data.worldIR)
  assert.doesNotMatch(
    JSON.stringify(data),
    /"morphs"|"adapterData"|"profileId"|"garments"|cropped-jacket|sharedMemory|apiKey/,
  )
  for (const value of [...names, privateId, '私藏离线造型'])
    assert.ok(!html.includes(value), 'leaked ' + value)
  const resources = JSON.parse(html.match(/id="forma-world-resources">([^<]+)</)[1])
  // The five appearance assets and the separate, named motion cache
  // must both survive export. Reject undeclared files in either directory.
  const root = '/plugins/actor-anime-code/'
  const keys = Object.keys(resources).filter((k) => k.startsWith(root)).sort()
  const expected = [
    ...pilotFiles,
    ...motionCatalog.clips.map((c) => ({ file: 'motion/' + c.id + '.fpm', sha256: c.pilotSha256 })),
    { file: 'motion/NOTICE.txt', sha256: sha(await readFile('public' + root + 'motion/NOTICE.txt')) },
  ]
  assert.deepEqual(keys, expected.map(({ file }) => root + file).sort())
  for (const { file, sha256 } of expected) {
    const value = resources[root + file]
    const gzip = /^gzip:([1-9]\d*):/.exec(value)
    const data = Buffer.from(value.slice(gzip?.[0].length ?? 0), 'base64')
    const unpacked = gzip ? gunzipSync(data) : data
    if (gzip) assert.equal(unpacked.length, Number(gzip[1]), file)
    assert.equal(sha(unpacked), sha256, file)
  }
  report.bytes[name] = { bytes: bytes.length, sha256: sha(bytes), resources: keys }
  return pathToFileURL(file).href + '?diagnostics'
}
async function offline(file, cup) {
  const p = await pageFor('file', file)
  const start = await snapshot(p)
  assert.equal(start.appearance, undefined)
  assert.deepEqual(start.guide.garments, original)
  assert.deepEqual(start.home.earned, [])
  await query(p, cup, 'file')
  await click(p, '#companion')
  assert.equal(await p.locator('[data-look]').count(), 0)
  await tryOn(p)
  await chooseColors(p)
  await saveLook(p, '私藏离线造型')
  await click(p, '#look-apply')
  await click(p, '#companion-close')
  const local = await snapshot(p)
  checkJacket(local)
  await p.reload()
  await ready(p)
  const reopened = await snapshot(p)
  assert.equal(reopened.revision, 0)
  checkJacket(reopened)
  await click(p, '#companion')
  assert.equal(await p.locator('[data-look][aria-pressed=true]').textContent(), '私藏离线造型')
  await click(p, '#look-nav-profiles')
  await frame(p, 'full', 37)
  await shot(p, 'offline-restored')
  await slider(p, 'waistCurve', 0.5)
  await click(p, '#look-cancel')
  checkJacket(await snapshot(p))
  await click(p, '#companion-close')
  await quiet(p, 'fileReopen')
  const again = await publish(p, 'Public-Remix', local.appearance.profileId)
  // Same browser origin, different path. The sender's selection must not follow it.
  await p.goto(again)
  await ready(p)
  assert.deepEqual((await snapshot(p)).guide.garments, original)
  await click(p, '#companion')
  assert.equal(await p.locator('[data-look]').count(), 0)
  await frame(p, 'full')
  await shot(p, 'public-default')
  await quiet(p, 'publicFile')
  await p.close()
  const fresh = await pageFor('recipient', file)
  assert.deepEqual((await snapshot(fresh)).guide.garments, original)
  await quiet(fresh, 'freshRecipient')
  await fresh.close()
}
async function lifetime() {
  const p = await pageFor('switch', site.url + 'habitat.html?diagnostics#project-island')
  const handles = () => p.evaluate(() => ({ ...window.liveGL }))
  await click(p, '#companion')
  await click(p, '#select-turntable')
  await ready(p, 'turntable')
  const baseline = await handles()
  await click(p, '#select-anime-code')
  await ready(p)
  await tryOn(p)
  await click(p, '#look-apply')
  await waitForHabitat(p)
  const mounted = await handles()
  assert.ok(mounted.Buffer > baseline.Buffer)
  await click(p, '#select-turntable')
  await ready(p, 'turntable')
  const released = await handles()
  report.handles = { baseline, mounted, released }
  assert.equal(Object.keys(baseline).length, 10)
  assert.deepEqual(released, baseline)
  await quiet(p, 'released')

  // A deliberately corrupt GLB in a separate online switch must be disclosed.
  // It cannot erase the selected look or enable a non-functional slider.
  const match = '**/actor-anime-code/pilot.glb'
  await p.route(match, (route) =>
    route.fulfill({ contentType: 'model/gltf-binary', body: 'invalid GLB fixture' }),
  )
  await click(p, '#select-anime-code')
  await p.waitForFunction(() => window.__habitat.stage.guide?.substitute?.ready, null, { polling: 100 })
  const failed = await snapshot(p)
  assert.equal(failed.guide.fallback, 'turntable')
  assert.deepEqual(failed.appearance.garments, jacket)
  assert.equal(await p.locator('[data-morph],[data-garment],#look-apply').count(), 0)
  assert.match(await p.innerText('#companion-panel'), /无法试穿/)
  await shot(p, 'fallback')
  await p.unroute(match)
  await click(p, '#select-turntable')
  await ready(p, 'turntable')
  await click(p, '#select-anime-code')
  await ready(p)
  const restored = await snapshot(p)
  assert.deepEqual(restored.guide.garments, jacket)
  assert.deepEqual(restored.appearance, failed.appearance)
  report.fallback = {
    injected: 'invalid GLB fixture',
    displayed: failed.guide.fallback,
    recovered: restored.actor,
  }
  await p.close()
}

async function mobile() {
  const p = await pageFor('touch', home, true)
  await p.tap('#companion')
  await p.waitForSelector('#companion-close', { state: 'visible', timeout: 30_000 })
  await waitForHabitat(p)
  await shot(p, 'phone')
  await p.tap('#look-nav-wardrobe')
  await p.tap('#garment-cropped-jacket')
  await p.tap('#garment-hair-clip')
  await p.tap('#look-apply')
  await ready(p)
  assert.deepEqual((await snapshot(p)).guide.garments, jacket)
  await shot(p, 'phone-wardrobe')
  await saveLook(p, '手机造型')
  await p.tap('#look-apply')
  await ready(p)
  // The remote panel mounts asynchronously. Chrome can report non-zero boxes
  // inside a closed <details> even though its children cannot receive a tap.
  await p.tap('#look-nav-actors')
  await p.tap('#remote-companion > summary')
  await p.locator('#remote-companion[open] #remote-load').waitFor()
  // Reveal the optional rig field locally without submitting or fetching a URL.
  await p.fill('#remote-url', 'https://example.invalid/fit.spz')
  await p.locator('#remote-rig-url').waitFor()
  // The original mobile probe covers all four rooms outside the fitting
  // room. Scroll each actual editor control into view and hit-test its centre.
  const check = await p.evaluate(() => {
    const panel = document.querySelector('#companion-panel')
    const small = [],
      obscured = [],
      overflow = []
    for (const el of [document.documentElement, panel, panel.querySelector('.look-scroll')])
      if (el.scrollWidth > el.clientWidth) overflow.push([el.id, el.scrollWidth, el.clientWidth])
    let targets = 0,
      minWidth = Infinity,
      minHeight = Infinity
    for (const el of panel.querySelectorAll('button, input, summary, select')) {
      if (!el.offsetWidth || !el.offsetHeight) continue
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const b = el.getBoundingClientRect()
      const id = el.id || el.getAttribute('aria-label') || el.innerText
      minWidth = Math.min(minWidth, b.width)
      minHeight = Math.min(minHeight, b.height)
      targets++
      if (b.width < 44 || b.height < 44) small.push([id, b.width, b.height])
      if (!el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)))
        obscured.push(id)
    }
    return { targets, minWidth, minHeight, small, obscured, overflow }
  })
  report.touch = check
  console.log('touch emulation', check)
  assert.ok(check.targets >= 72)
  for (const key of ['small', 'obscured', 'overflow']) assert.deepEqual(check[key], [])
  await quiet(p, 'touch')
  await p.close()
}

async function run() {
  const p = await pageFor('home', home)
  const cup = await setupTea(p)
  await tea(p, 'original')
  const appearance = await fitting(p)
  await tea(p, 'cropped')
  const { original: a, cropped: b } = report.hands
  assert.ok(Math.abs(a.cuff.nearestCuffVertexToWristMm - b.cuff.nearestCuffVertexToWristMm) < 0.1)
  await tea(p, 'interrupted', true)
  await quiet(p, 'interrupted')
  await ferry(p)
  await quiet(p, 'returned')
  await switchRig(p)
  await query(p, cup, 'home')
  await sources(p)
  const file = await publish(p, 'Public-Home', appearance.profileId)
  assert.deepEqual((await snapshot(p)).appearance, appearance)
  await p.close()
  await offline(file, cup)
  await lifetime()
  await mobile()
  for (const stats of Object.values(report.pages)) {
    assert.equal(stats.models, 0)
    if (stats.offline) assert.equal(stats.http, 0)
  }
  assert.deepEqual(site.errors, [])
  assert.deepEqual(report.errors, [])
}

try {
  await run()
  report.finished = new Date().toISOString()
  console.log('D1 verified', report.history, report.deltas, report.bytes)
} catch (e) {
  report.failure = e.stack
  console.error(report.errors)
  for (const ctx of browser.contexts())
    for (const p of ctx.pages())
      await p.screenshot({ path: join(out, 'failure.png'), timeout: 4000 }).catch(() => {})
  throw e
} finally {
  await json('observations', report)
  await browser.close()
  await site.close()
}
