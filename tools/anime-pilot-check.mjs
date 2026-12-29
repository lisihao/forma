/** Production Chrome, local /forma/ only. --deliver keeps PNGs, downloads and measurements. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const deliver = process.argv.includes('--deliver')
const out = resolve(deliver ? 'deliverables/Habitat-Q4C-Anime' : '.local/pilot-check')
const photos = join(out, 'screenshots')
await mkdir(photos, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = {
  chrome: browser.version(),
  shots: [],
  errors: [],
  offlineRequests: [],
  quiet: {},
  files: {},
  hand: {},
  light: {},
}
const pilot = '/plugins/actor-anime-code/'
const shots = (p, name) =>
  p.screenshot({ path: join(photos, name + '.png'), scale: 'css' }).then(() => report.shots.push(name))
const click = (p, sel) => p.locator(sel).first().click()
const guide = (p) => p.evaluate(() => window.__habitat.stage.guide)
const ready = async (p, id = 'anime-code') => {
  await p.waitForFunction(
    (id) => {
      const h = window.__habitat
      return (
        (h?.spec.character.actor ?? 'lin') === id &&
        (id === 'lin' ? h?.stage.guide?.id === 'host' : h?.stage.guide?.ready) &&
        Object.values(h?.stage.widgets ?? {}).every((w) => w.phase === 'ready')
      )
    },
    id,
    { polling: 90 },
  )
  await waitForHabitat(p)
}
async function quiet(p, name) {
  report.quiet[name] = await measureQuiet(p)
  const { errors, gl } = await p.evaluate(() => ({
    errors: window.__habitat.pluginErrors,
    gl: document.querySelector('#scene').getContext('webgl2').getError(),
  }))
  assert.deepEqual(errors, [])
  assert.equal(gl, 0)
}
async function open(id, { phone = false, offline = false } = {}) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    locale: 'zh-CN',
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1,
  })
  page.setDefaultTimeout(26000)
  page.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(OPERATION|VALUE|ENUM)/.test(m.text()))
      report.errors.push(m.text().slice(0, 600))
  })
  page.on('pageerror', (e) => report.errors.push(e.message))
  const requests = []
  page.on('request', (r) => {
    if (offline && /^https?:/.test(r.url())) report.offlineRequests.push(r.url())
    if (r.url().includes(pilot)) requests.push(r.url())
  })
  if (offline) await page.context().setOffline(true)
  await instrumentGL(page)
  await instrumentLifetime(page)
  // Observe only the live Three scene and renderer. Detail stills use an
  // additional lens on the same frame. No changes to bones, lights or props.
  await page.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail: r }) => {
      if (!r.isWebGLRenderer) return
      const draw = r.render.bind(r)
      r.render = (scene, camera) => {
        if (camera.isPerspectiveCamera && scene.getObjectByName('Torso')?.isSkinnedMesh)
          window.pilotView = { scene, camera, r, draw }
        return draw(scene, camera)
      }
    })
  })
  await page.goto(
    offline
      ? pathToFileURL(join(out, id + '.html')).href + '?diagnostics'
      : site.url + 'habitat.html?diagnostics#' + id,
  )
  return { p: page, requests }
}
async function save(p, name, expected = true) {
  const inspectorClosed = await p.isHidden('#inspector')
  if (inspectorClosed) await click(p, '#inspect')
  await p.waitForSelector('#estimate[data-bytes]', { state: 'attached' })
  const estimate = Number(await p.getAttribute('#estimate', 'data-bytes'))
  if (inspectorClosed) await click(p, '#hide')
  await click(p, '#export')
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  const path = join(out, name + '.html')
  await download.saveAs(path)
  const data = await readFile(path, 'utf8')
  assert.ok(
    data.includes('Copyright (c) 2026 Andrew DiZenzo') &&
      data.includes('https://github.com/andrewtdiz/anime-pilot'),
  )
  const files = JSON.parse(data.match(/id="forma-world-resources">([^<]+)</)[1])
  const included = Object.keys(files).filter((k) => k.startsWith(pilot))
  assert.equal(included.length, expected ? 4 : 0)
  for (const key of included)
    assert.deepEqual(decodeResource(files[key], key), await readFile('public' + key))
  const snapshot = JSON.parse(data.match(/id="portable">([^<]+)</)[1])
  assert.equal(Buffer.byteLength(data), estimate, name + ' export estimate')
  report.files[name] = {
    estimate,
    bytes: Buffer.byteLength(data),
    included,
    appearance: snapshot.worldIR?.world.character.appearance,
  }
  await p.locator('#feedback').waitFor({ state: 'hidden' })
}
async function speech(p) {
  await click(p, '#speak')
  await p.waitForFunction(() => {
    const g = window.__habitat.stage.guide
    return g.mouthSmile > 0.9 && g.jawOpen > 0.46 && g.eyeBlink < 0.2
  })
  const { image, ...reading } = await p.evaluate(() => {
    const { scene, camera, r, draw } = window.pilotView
    const face = scene.getObjectByName('Face').material.uniforms
    const center = scene.getObjectByName('Head').getWorldPosition(scene.position.clone())
    center.y += 0.066
    const lens = camera.clone()
    lens.fov = (Math.atan(0.179 / center.distanceTo(lens.position)) * 360) / Math.PI
    lens.zoom = 1
    lens.lookAt(center)
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    const prior = r.getRenderTarget()
    try {
      r.setRenderTarget(null)
      draw(scene, lens)
      return {
        image: r.domElement.toDataURL('image/png'),
        open: face.uMouthOpen.value,
        closed: face.uClosed.value,
        smile: window.__habitat.stage.guide.mouthSmile,
      }
    } finally {
      r.setRenderTarget(prior)
      draw(scene, camera)
    }
  })
  await writeFile(join(photos, 'speaking.png'), Buffer.from(image.split(',')[1], 'base64'))
  report.shots.push('speaking')
  report.speech = reading
  assert.ok(reading.open > 0.1 && reading.smile > 0.8)
  await waitForHabitat(p)
  assert.equal((await guide(p)).jawOpen, 0)
}

async function studio() {
  const { p, requests } = await open('project-island')
  await ready(p)
  report.gpu = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      pipeline: window.__habitat.stage.metrics.renderer,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    }
  })
  assert.equal((await guide(p)).pistol, false)
  await shots(p, 'rain-island')
  report.light.rain = (await guide(p)).lighting
  await speech(p)
  await click(p, '#companion')
  async function frame(name, button) {
    if (button) await click(p, button)
    await p.mouse.move(7, 82)
    await waitForHabitat(p)
    await shots(p, name)
  }
  await frame('portrait-front')
  report.light.studio = (await guide(p)).lighting
  await frame('portrait-three-quarter', '[data-angle="37"]')
  await frame('portrait-profile', '[data-angle="90"]')
  await frame('full-back', '#companion-view-back')
  await frame('full-front', '#companion-view-full')
  await frame('full-three-quarter', '[data-angle="37"]')
  await frame('full-profile', '[data-angle="90"]')
  await click(p, '#companion-view-face')
  await waitForHabitat(p)
  await p.locator('#scene').hover()
  await p.mouse.wheel(0, -184)
  await frame('face-detail')
  await click(p, '#companion-view-half')
  for (const [id, hex] of [
    ['iris', '#2e936b'],
    ['hair', '#703b4c'],
    ['highlight', '#da9970'],
  ])
    await p.locator('#companion-' + id).fill(hex)
  await frame('warm-tea', '#companion-outfit-maple')
  await frame('midnight', '#companion-outfit-breeze')
  await click(p, '#companion-view-full')
  await click(p, '[data-angle="37"]')
  await frame('gear-on', '#companion-pistol')
  assert.ok((await guide(p)).pistol)
  await click(p, '#undo')
  assert.equal((await guide(p)).pistol, false)
  await click(p, '#redo')
  assert.equal((await guide(p)).pistol, true)
  await click(p, '#companion-pistol')
  await quiet(p, 'studio')
  assert.equal(requests.length, 4)
  assert.equal(new Set(requests).size, 4)
  report.activeRequests = requests.map((u) => new URL(u).pathname)
  await click(p, '#companion-close')
  await save(p, 'Pilot-Remix')
  await p.close()
  const offline = await open('Pilot-Remix', { offline: true })
  await ready(offline.p)
  const saved = await guide(offline.p)
  for (const [key, v] of Object.entries({
    iris: '#2e936b',
    hair: '#703b4c',
    highlight: '#da9970',
    outfit: 'breeze',
    pistol: false,
  }))
    assert.equal(saved[key], v)
  await click(offline.p, '#companion')
  await click(offline.p, '#companion-outfit-maple')
  await click(offline.p, '#undo')
  assert.equal((await guide(offline.p)).outfit, 'breeze')
  await click(offline.p, '#redo')
  await click(offline.p, '#companion-close')
  await save(offline.p, 'Recipient')
  await offline.p.close()
  const recipient = await open('Recipient', { offline: true })
  await ready(recipient.p)
  assert.equal((await guide(recipient.p)).outfit, 'maple')
  await quiet(recipient.p, 'recipient')
  await recipient.p.close()
}
async function lifetime() {
  const { p, requests } = await open('')
  await ready(p, 'lin')
  await save(p, 'Control', false)
  assert.equal(requests.length, 0)
  report.inactiveRequests = requests.length
  await click(p, '#companion')
  const select = async (id) => {
    await click(p, '#select-' + id)
    await ready(p, id)
  }
  const live = () => p.evaluate(() => ({ ...window.liveGL }))
  await select('turntable')
  const baseline = await live()
  await select('anime-code')
  await click(p, '#companion-pistol')
  await waitForHabitat(p)
  const mounted = await live()
  await select('turntable')
  const released = await live()
  report.handles = { baseline, mounted, released }
  assert.equal(Object.keys(baseline).length, 10)
  assert.deepEqual(released, baseline)
  await quiet(p, 'unloaded')
  await p.close()
  const offline = await open('Control', { offline: true })
  await ready(offline.p, 'lin')
  await click(offline.p, '#companion')
  assert.equal(await offline.p.locator('#select-anime-code').isDisabled(), true)
  await offline.p.close()
}
async function detail(p, name, offset) {
  const result = await p.evaluate((offset) => {
    const { scene, camera, r, draw } = window.pilotView
    const grip = window.__habitat.stage.metrics.presence.grip
    const hand = window.__habitat.stage.guide.grip
    const close = camera.clone()
    const contact = close.position.clone().fromArray(grip.position)
    const center = contact.clone().lerp(close.position.clone().fromArray(hand.elbow), 0.21)
    const bone = (name) => scene.getObjectByName(name).getWorldPosition(scene.position.clone())
    const digits = {}
    for (const name of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
      const row = [1, 2, 3, 4].map((i) => bone(name + '_0' + i + (i === 4 ? '_leaf' : '') + '_r'))
      const [a, b, c] = row.slice(1).map((end, i) => end.clone().sub(row[i]))
      digits[name] = {
        jointsMm: row.map((q) =>
          q
            .sub(contact)
            .multiplyScalar(1000)
            .toArray()
            .map((v) => +v.toFixed(2)),
        ),
        bendDeg: [a.angleTo(b), b.angleTo(c)].map((v) => +((180 * v) / Math.PI).toFixed(2)),
      }
    }
    close.position.set(...offset[0]).add(center)
    close.fov = 26
    close.zoom = 1
    close.lookAt(center)
    close.updateProjectionMatrix()
    close.updateMatrixWorld()
    const prior = r.getRenderTarget()
    r.setRenderTarget(null)
    try {
      const images = offset.map((o, i) => {
        const pivot = i ? contact : center
        close.position.set(...o).add(pivot)
        close.lookAt(pivot)
        close.updateMatrixWorld()
        draw(scene, close)
        return r.domElement.toDataURL('image/png')
      })
      return {
        images,
        angle: hand.wristAngleDeg,
        closure: grip.closure,
        phase: grip.phase,
        digits,
        handle: grip.position,
        wrist: hand.wrist,
        elbow: hand.elbow,
        rotation: grip.rotation,
      }
    } finally {
      r.setRenderTarget(prior)
      draw(scene, camera)
    }
  }, offset)
  assert.equal(result.phase, 'grasp')
  assert.equal(result.closure, 1)
  for (const [i, url] of result.images.entries()) {
    const file = i ? name + '-' + i : name
    await writeFile(join(photos, file + '.png'), Buffer.from(url.split(',')[1], 'base64'))
    report.shots.push(file)
  }
  for (const [
    finger,
    {
      bendDeg: [bend, end],
    },
  ] of Object.entries(result.digits)) {
    assert.ok(Number.isFinite(bend + end))
    if (finger !== 'thumb')
      assert.ok(bend > 30 && bend < 106 && end > 12 && end < 75, name + ' ' + finger + ' curve')
  }
  const { images: _, ...reading } = result
  return reading
}
async function act(p, name, button, when, offset) {
  await click(p, button)
  await p.waitForFunction(() => !!window.__habitat.stage.metrics.presence?.grip)
  await p.evaluate(() => {
    const data = (window.contacts = [])
    const sample = () => {
      const s = window.__habitat.stage
      const g = s.metrics.presence?.grip
      if (!g) {
        window.recording = false
        return
      }
      const h = s.guide.grip
      // Independent angular check from the actual camera-visible bones.
      const { scene } = window.pilotView
      const at = (name) => scene.getObjectByName(name).getWorldPosition(scene.position.clone())
      const wrist = at('hand_r')
      const knuckles = at('index_01_r').add(at('middle_01_r')).add(at('ring_01_r')).divideScalar(3)
      const forearm = wrist.clone().sub(at('lowerarm_r'))
      const palm = knuckles.clone().sub(wrist)
      const angle = (forearm.angleTo(palm) * 180) / Math.PI
      data.push({
        phase: g.phase,
        closure: g.closure,
        weight: g.weight,
        angle,
        reported: h.wristAngleDeg,
        rootError: knuckles.distanceTo(knuckles.clone().fromArray(h.palmRoot)),
        forearmMm: forearm.length() * 1000,
        palmMm: palm.length() * 1000,
        slide: s.physics?.observation.joints.drawer_slide,
        errorMm: 1000 * Math.hypot(...g.position.map((v, i) => v - h.palm[i])),
      })
      requestAnimationFrame(sample)
    }
    window.recording = true
    sample()
  })
  if (name === 'tea-pour') {
    await p.waitForFunction(() => {
      const g = window.__habitat.stage.metrics.presence.grip
      return (
        g?.phase === 'grasp' && g.objectCenter[1] > 0.98 && !window.__habitat.stage.interaction.stream
      )
    })
    report.lift = await detail(p, 'tea-lift-grip', [[-0.53, 0.21, 0.46]])
    await shots(p, 'tea-lift')
  }
  await p.waitForFunction(when)
  const close = await detail(p, name + '-grip', [
    offset,
    ...({
      'tea-pour': [
        [0.3, 0.11, 0.1],
        [-0.28, 0.04, 0.05],
      ],
      'oven-105': [[-0.13, 0.27, 0.32]],
      'cup-carry': [
        [-0.26, 0.19, -0.045],
        [0.32, 0.17, -0.21],
        [0.22, 0.31, -0.16],
      ],
      drawer: [
        [0.28, -0.08, 0.22],
        [0.23, 0.22, 0.04],
      ],
    }[name] ?? []),
  ])
  if (name === 'tea-pour' || name === 'golden-pour') {
    await p.waitForFunction(() => {
      const { guide, interaction } = window.__habitat.stage
      return interaction.stream?.length > 0.05 && guide.eyeBlink < 0.05
    })
  }
  await shots(p, name)
  if (name === 'cup-carry') {
    await p.waitForFunction(() => {
      const g = window.__habitat.stage.metrics.presence.grip
      return g?.phase === 'grasp' && g.objectCenter[2] < 2.625 && g.objectCenter[1] < 0.916
    })
    await shots(p, 'cup-place')
  }
  await p.waitForFunction(() => !window.recording, null, { polling: 100 })
  const rows = await p.evaluate(() => window.contacts)
  const held = rows.filter((row) => row.phase === 'grasp')
  const span = (key) => {
    const lengths = rows.map((r) => r[key])
    return Math.max(...lengths) - Math.min(...lengths)
  }
  const result = {
    frames: rows.length,
    held: held.length,
    maxWrist: Math.max(...rows.map((r) => r.angle)),
    maxHeld: Math.max(...held.map((r) => r.angle)),
    closeWrist: close.angle,
    maxErrorMm: Math.max(...held.map((r) => r.errorMm)),
    forearmSpanMm: span('forearmMm'),
    palmSpanMm: span('palmMm'),
  }
  assert.ok(result.forearmSpanMm < 0.1 && result.palmSpanMm < 0.1, name + ' bone stretch')
  if (name === 'tea-pour' || name === 'golden-pour') {
    assert.ok(result.maxWrist <= 32 && result.maxHeld <= 24, 'pot wrist angle')
    const [x, y, z, w] = close.rotation
    result.tiltDeg = (Math.abs(Math.asin(2 * (x * y + z * w))) * 180) / Math.PI
    assert.ok(Math.abs(result.tiltDeg - 42) < 0.1, 'expected full pour')
  }
  console.log(name, result)
  result.close = close
  report.hand[name] = result
  assert.ok(
    held.length > 3 && rows.every((r) => r.rootError < 1e-6 && Math.abs(r.angle - r.reported) < 1e-4),
  )
  assert.ok(result.maxWrist <= 48.01 && result.maxErrorMm < 5, name + ' wrist or palm')
  await waitForHabitat(p)
}
async function island() {
  const { p } = await open('project-island')
  await ready(p)
  await save(p, 'Pilot-Island')
  await click(p, '[data-project="engine"]')
  await act(
    p,
    'tea-pour',
    '#project-advance',
    () => window.__habitat.stage.interaction.stream?.length > 0.05,
    [-0.56, 0.2, 0.42],
  )
  await quiet(p, 'tea')
  await p.close()
}
async function workshop() {
  const { p } = await open('living-mechanics')
  await ready(p)
  assert.equal((await guide(p)).pistol, false)
  await save(p, 'Pilot-Workshop')
  await act(
    p,
    'oven-105',
    '#joint-oven_door',
    () => window.__habitat.stage.physics.observation.joints.oven_door === 105,
    [-0.53, 0.18, 0.42],
  )
  await act(
    p,
    'cup-carry',
    '#slot-oven_slot',
    () => {
      const g = window.__habitat.stage.metrics.presence.grip
      return g?.phase === 'grasp' && g.objectCenter[1] > 0.97 && g.objectCenter[0] < 3.08
    },
    [0.45, 0.27, 0.43],
  )
  assert.equal(
    await p.evaluate(() => window.__habitat.stage.physics.observation.slots.oven_slot),
    'cup',
  )
  await shots(p, 'cup-in-tray')
  await click(p, '#provider-physics-dynamics')
  await act(
    p,
    'drawer',
    '#joint-drawer_slide',
    () => window.contacts.slice(-4).every((s) => s.phase === 'grasp' && s.slide === 0.26),
    [0.47, 0.29, 0.47],
  )
  await quiet(p, 'workshop')
  await p.close()
}
async function meadow() {
  const { p } = await open('golden-meadow')
  await ready(p)
  await click(p, '#field-projects')
  await click(p, '[data-project="visual"]')
  assert.equal((await guide(p)).pistol, false)
  await save(p, 'Pilot-Meadow')
  await act(
    p,
    'golden-pour',
    '#project-advance',
    () => window.__habitat.stage.interaction.stream?.length > 0.05,
    [-0.52, 0.23, 0.49],
  )
  report.light.meadow = (await guide(p)).lighting
  await quiet(p, 'golden')
  await p.close()
}
async function phone() {
  const { p } = await open('project-island', { phone: true })
  await ready(p)
  await click(p, '#companion')
  await waitForHabitat(p)
  await shots(p, 'phone-studio')
  await p.locator('#companion-pistol').scrollIntoViewIfNeeded()
  await shots(p, 'phone-controls')
  assert.equal(
    await p.evaluate(() =>
      Math.max(
        document.documentElement.scrollWidth - innerWidth,
        document.querySelector('#companion-panel').scrollWidth -
          document.querySelector('#companion-panel').clientWidth,
      ),
    ),
    0,
  )
  await click(p, '#companion-close')
  await waitForHabitat(p)
  const { x, y } = await p.evaluate(() => {
    const box = document.querySelector('#scene').getBoundingClientRect()
    const pos = window.__habitat.stage.coords['widget/teapot']
    return { x: pos.x + box.x, y: pos.y + box.y }
  })
  await p.touchscreen.tap(x, y)
  await p.waitForFunction(() => window.__habitat.stage.interaction.stream?.length > 0.05)
  await p.waitForTimeout(180)
  assert.ok(await p.evaluate(() => window.__habitat.stage.interaction.stream?.length > 0.05))
  await shots(p, 'phone-pour')
  await quiet(p, 'phone')
  await p.close()
}
try {
  for (const task of [lifetime, studio, island, workshop, meadow, phone]) {
    if (process.env.FORMA_CASE && !process.env.FORMA_CASE.split(',').includes(task.name)) continue
    console.log('Chrome', task.name)
    await task()
    assert.deepEqual(report.errors, [])
    assert.deepEqual(report.offlineRequests, [])
    assert.deepEqual(site.errors, [])
    await writeFile(join(out, 'observations.json'), JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  if (report.errors.length) console.error(report.errors)
  await browser.close()
  await site.close()
}
