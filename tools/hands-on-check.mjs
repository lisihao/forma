/** Run against the actual static build. --deliver retains Chrome's unmodified
 * frames and the two downloaded HTML files. Only a loopback fixture receives the synthetic PNG. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentLifetime, instrumentGL, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const deliver = process.argv.includes('--deliver')
const out = resolve('deliverables/Habitat-Q4C1-HandsOn')
const images = resolve('docs/habitat/splat-companion')
const scratch = resolve('.local/q4c1')
await mkdir(scratch, { recursive: true })
const work = await mkdtemp(join(scratch, 'live-'))
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = { chrome: browser.version(), hand: {}, quiet: {}, offline: [], errors: [], photos: [] }
const file = (name) => pathToFileURL(join(work, name)).href + '?diagnostics'
const direct = (id) => site.url + 'habitat.html?diagnostics#' + id
const click = (p, selector) => p.locator(selector).first().click()
const sleep = (p, ms) => p.waitForTimeout(ms)
const isSpark = (url) => /\/spark\.module-[^/]+\.js/.test(url)
const initial = []
console.log(work)
async function open(url, mobile = false) {
  const offline = url.startsWith('file:')
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
    acceptDownloads: true,
  })
  p.setDefaultTimeout(25_000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  if (offline) await p.context().setOffline(true)
  p.on('pageerror', (e) => report.errors.push(e.message.slice(0, 350)))
  p.on('console', (e) => {
    if (e.type() === 'error') report.errors.push(e.text().slice(0, 350))
  })
  p.on('websocket', (ws) => report.errors.push('socket ' + ws.url()))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) (offline ? report.offline : initial).push(r.url())
  })
  await p.goto(url)
  if (offline) assert.equal(await p.evaluate(() => navigator.onLine), false)
  await p.waitForFunction(() => {
    const s = window.__habitat?.stage
    return s?.guide?.ready && Object.values(s.widgets).every((w) => w.phase === 'ready')
  })
  await waitForHabitat(p)
  return p
}
async function shot(p, name) {
  const overflow = await p.evaluate(() => {
    const panel = document.querySelector('#companion-panel')
    return Math.max(
      document.documentElement.scrollWidth - innerWidth,
      document.documentElement.scrollHeight - innerHeight,
      panel.hidden ? 0 : panel.scrollWidth - panel.clientWidth,
    )
  })
  assert.equal(overflow, 0, name)
  const frame = await p.screenshot({ scale: 'css', animations: 'disabled' })
  await writeFile(join(work, name + '.png'), frame)
  report.photos.push(name)
}
async function download(p, name, withSplat = false) {
  await click(p, '#export')
  if (withSplat) {
    assert.equal(await p.locator('#share-splat').isChecked(), false)
    await p.locator('#share-splat').check()
    assert.equal(await p.locator('#share-public-imports').isChecked(), false)
    await p.locator('#share-public-imports').check()
  }
  const [item] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  await item.saveAs(join(work, name))
  const html = await readFile(join(work, name), 'utf8')
  assert.doesNotMatch(html, /never-render-this-token|q4c1-private-url|input-photo-secret/)
  return html
}
async function tap(p, id) {
  const at = await p.evaluate((id) => {
    const m = window.__habitat.stage.coords['widget/' + id]
    const box = document.getElementById('scene').getBoundingClientRect()
    return { x: m.x + box.left, y: m.y + box.top }
  }, id)
  if (p.viewportSize().width === 390) await p.touchscreen.tap(at.x, at.y)
  else await p.mouse.click(at.x, at.y)
}
async function checkSignal(p, nextProject) {
  await tap(p, 'beacon')
  await p.waitForFunction((expected) => {
    const cue = window.__habitat.stage.metrics.presence
    return cue?.id.startsWith('risk:') && cue.intent === 'point' && cue.targetId === expected
  }, nextProject)
  await waitForHabitat(p)
}
async function quiet(p, key) {
  // Sample immediately after the host declares rest, with no grace period.
  report.quiet[key] = await measureQuiet(p)
  const state = await p.evaluate(() => ({
    gl: document.getElementById('scene').getContext('webgl2').getError(),
    errors: window.__habitat.pluginErrors,
    bill: window.__habitat.bill,
  }))
  assert.deepEqual(state, { gl: 0, errors: [], bill: { calls: 0, input: 0, output: 0, unknown: 0 } })
  if (p.url().startsWith('file:')) report.offlineBill = state.bill
}
const business = (p) =>
  p.evaluate(() => {
    const { facts, workspace, archive, stage } = window.__habitat
    return {
      facts,
      workspace,
      archive,
      entities: stage.interaction?.entities,
      slots: stage.physics?.observation.slots,
      joints: stage.physics?.observation.joints,
    }
  })
async function begin(p, action) {
  await action()
  await p.waitForFunction(() => window.__habitat.stage.metrics.presence?.grip?.phase === 'reach')
  await p.evaluate(() => {
    const log = (window.contactSamples = [])
    function sample() {
      const { stage } = window.__habitat
      const h = stage.metrics.presence?.grip
      if (!h) {
        window.recordingGrip = false
        return
      }
      const hand = stage.guide.grip
      const palm = hand?.palm
      const error = palm && 1000 * Math.hypot(...palm.map((v, i) => v - h.position[i]))
      // Measure the actual bone origins. Position error alone cannot detect a
      // wrist bent almost at right angles while the palm remains on the handle.
      const wrist = hand?.wrist,
        elbow = hand?.elbow,
        palmRoot = hand?.palmRoot
      let wristDeg = null,
        forearmMm = null,
        palmMm = null
      if (
        [wrist, elbow, palmRoot].every(
          (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
        )
      ) {
        const forearm = wrist.map((v, i) => v - elbow[i])
        const palmAxis = palmRoot.map((v, i) => v - wrist[i])
        const a = Math.hypot(...forearm),
          b = Math.hypot(...palmAxis)
        if (a > 1e-9 && b > 1e-9) {
          const cosine = forearm.reduce((sum, v, i) => sum + v * palmAxis[i], 0) / (a * b)
          wristDeg = (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI
          forearmMm = a * 1000
          palmMm = b * 1000
        }
      }
      log.push({
        phase: h.phase,
        anchor: h.anchorId,
        wristAngleDeg: hand?.wristAngleDeg,
        weight: h.weight,
        closure: h.closure,
        error,
        point: h.position,
        root: stage.guide.root,
        center: h.objectCenter,
        stream: !!stage.interaction?.stream,
        wristDeg,
        forearmMm,
        palmMm,
        angle: stage.physics?.observation.joints.oven_door,
        slide: stage.physics?.observation.joints.drawer_slide,
      })
      requestAnimationFrame(sample)
    }
    window.recordingGrip = true
    sample()
  })
}
const during = (p, signal) => p.waitForFunction(signal)
async function finish(p, key, max = 5) {
  await p.waitForFunction(() => !window.recordingGrip, undefined, { polling: 80 })
  const samples = await p.evaluate(() => window.contactSamples)
  // Keep the raw sample even if a later wrist or contact assertion fails.
  await writeFile(join(work, key + '.json'), JSON.stringify(samples))
  const hold = samples.filter((s) => s.phase === 'grasp')
  const touch = samples.filter((s) => s.phase === 'reach' && s.weight >= 0.9999)
  const metric = (rows) => ({
    samples: rows.length,
    maxMm: Math.max(...rows.map((s) => s.error)),
    meanMm: rows.reduce((s, r) => s + r.error, 0) / rows.length,
  })
  const result = { touch: metric(touch), grasp: metric(hold) }
  // The default anime actor performs tea service in all these cases. Require
  // telemetry on every sampled frame rather than silently skipping a missing
  // palmRoot or accepting a partial stream/release recording.
  const teaRig =
    /^(?:island|meadow|phone|warm-pour|anime-code-(?:engine|market|visual|mobile|film))$/.test(key)
  if (teaRig) {
    assert.ok(
      samples.every((s) => [s.wristDeg, s.wristAngleDeg, s.forearmMm, s.palmMm].every(Number.isFinite)),
      key + ' missing or invalid wrist telemetry',
    )
    assert.ok(
      samples.every((s) => s.anchor === 'loop' && Math.abs(s.wristDeg - s.wristAngleDeg) < 1e-4),
      key + ' expected the compact loop and matching measured and reported wrist angles',
    )
    const wristMetric = (rows) => {
      assert.ok(rows.length, key + ' missing wrist phase')
      const angles = rows.map((s) => s.wristDeg).sort((a, b) => a - b)
      const middle = Math.floor(angles.length / 2)
      const extent = (field) => {
        const lengths = rows.map((s) => s[field])
        const min = Math.min(...lengths),
          max = Math.max(...lengths)
        return { min, max, span: max - min }
      }
      return {
        samples: rows.length,
        peakDeg: angles.at(-1),
        medianDeg: angles.length % 2 ? angles[middle] : (angles[middle - 1] + angles[middle]) / 2,
        forearmMm: extent('forearmMm'),
        palmMm: extent('palmMm'),
      }
    }
    result.wrist = {
      reach: wristMetric(touch),
      hold: wristMetric(hold),
      pour: wristMetric(hold.filter((s) => s.stream)),
      release: wristMetric(samples.filter((s) => s.phase === 'release')),
      all: wristMetric(samples),
    }
  }
  // A perfect palm constraint can mask a rapidly oscillating torso. Check
  // the default rig's independent world origin while the anchor is still.
  if (Array.isArray(hold[0]?.root)) {
    const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
    const still = []
    for (let i = 1; i < hold.length; i++) {
      const a = hold[i - 1],
        b = hold[i]
      if (distance(a.point, b.point) < 1e-9) still.push(distance(a.root, b.root) * 1000)
    }
    assert.ok(still.length > 1 && Math.max(...still) < 0.01, key + ' unstable stance')
    result.stance = { pairs: still.length, maxMm: Math.max(...still) }
  }
  if (samples.some((s) => s.wristAngleDeg !== undefined)) {
    assert.ok(
      samples.every((s) => Number.isFinite(s.wristAngleDeg) && s.wristAngleDeg <= 48.01),
      key + ' wrist bend',
    )
    result.pilotWrist = {
      max: Math.max(...samples.map((s) => s.wristAngleDeg)),
      held: Math.max(...hold.map((s) => s.wristAngleDeg)),
    }
    if (samples.some((s) => s.anchor === 'loop')) {
      assert.ok(result.pilotWrist.max <= 32 && result.pilotWrist.held <= 24, key + ' small pot wrist')
    }
  }
  report.hand[key] = result
  console.log(key, JSON.stringify(result))
  if (teaRig) {
    assert.ok(result.wrist.all.peakDeg <= 32, key + ' wrist bent beyond 32 degrees')
    assert.ok(result.wrist.hold.peakDeg <= 24, key + ' wrist bent beyond 24 degrees while holding')
    assert.ok(
      result.wrist.all.forearmMm.span <= 0.1 && result.wrist.all.palmMm.span <= 0.1,
      key + ' arm or palm bone length changed by more than 0.1 mm',
    )
  }
  assert.ok(
    touch.length && hold.length >= 4 && samples.some((s) => s.phase === 'release'),
    key + ' missing stage',
  )
  assert.ok(
    [...hold, ...touch].every((s) => Number.isFinite(s.error) && s.error <= max),
    key + ' contact error',
  )
  return hold
}
async function offlineFitting(p, key) {
  const before = await business(p)
  await click(p, '#companion')
  await click(p, '#select-splat-gnm')
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.selfcheck,
  )
  assert.equal(await p.locator('#splat-token,#splat-url,#splat-photo').count(), 0)
  assert.match(
    await p.locator('#splat-source').textContent(),
    /仅整体姿态，需同时导入 splat-rig.json 才可亲手操作/,
  )
  for (const angle of ['full', 'face', 'back'])
    assert.ok(await p.locator('#companion-view-' + angle).isVisible())
  await p.locator('#remote-url').fill('https://example.invalid/demo.spz')
  await click(p, '#remote-load')
  assert.match(await p.locator('#remote-status').textContent(), /当前离线/)
  const { model, rig } = await splatFixture()
  await p.locator('[data-import-actor="splat-gnm"]').setInputFiles([
    { name: 'selfcheck.spz', mimeType: 'application/octet-stream', buffer: model },
    { name: 'splat-rig.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rig)) },
  ])
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.rig?.bones[0] === 'torso',
  )
  await quiet(p, key + 'FileImport')
  assert.match(await p.locator('#splat-source').textContent(), /右臂或掌心数据不完整/)
  assert.equal(await p.evaluate(() => window.__habitat.stage.guide.canManipulate), false)
  await click(p, '#splat-reset')
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.selfcheck && window.__habitat.stage.guide.ready,
  )
  await click(p, '#select-anime-code')
  await click(p, '#companion-close')
  await quiet(p, key + 'Restored')
  const after = await business(p)
  assert.deepEqual(after.facts, before.facts)
  assert.deepEqual(after.entities, before.entities)
  assert.deepEqual(after.joints, before.joints)
}
async function island() {
  const p = await open(direct('project-island'))
  const name = 'HandsOn-Island.html'
  const lean = await download(p, 'Standard.html')
  assert.ok(!lean.includes('id="forma-splat-companion"'))
  assert.ok(!lean.includes('/plugins/actor-splat-gnm/selfcheck.spz'))
  assert.ok(
    !initial.some(
      (url) => url.endsWith('/selfcheck.spz') || url.endsWith('/forma-habitat-splat-runtime.html'),
    ),
  )
  const html = await download(p, name, true)
  assert.ok(html.includes('id="forma-splat-companion"'))
  assert.ok(html.includes('/plugins/actor-splat-gnm/selfcheck.spz'))
  report.offlinePlayerDelta = Buffer.byteLength(html) - Buffer.byteLength(lean)
  await p.close()
  const f = await open(file(name))
  const home = await business(f)
  await begin(f, () => tap(f, 'teapot'))
  await during(f, () => window.contactSamples.at(-1)?.stream)
  await click(f, '#undo')
  await f.waitForFunction(() => !window.recordingGrip && !window.__habitat.stage.interaction.stream)
  await quiet(f, 'interrupt')
  assert.deepEqual(await business(f), home)
  await click(f, '[data-project="engine"]')
  await begin(f, () => click(f, '#project-advance'))
  await during(f, () => {
    const s = window.contactSamples.at(-1)
    // Measure lift from the table. The two vessel sizes have different
    // outlet heights and the smaller pot pitches at a lower world Y.
    return s?.phase === 'grasp' && s.center[1] - window.contactSamples[0].center[1] > 0.165 && !s.stream
  })
  await shot(f, 'tea-lift')
  await during(f, () => window.contactSamples.at(-1)?.stream)
  await sleep(f, 240)
  await shot(f, 'tea-pour')
  const samples = await finish(f, 'island')
  assert.ok(samples.some((s) => s.stream))
  const result = await business(f)
  assert.equal(result.facts.completed, home.facts.completed + 1)
  assert.deepEqual(
    result.entities.find((e) => e.id === 'teapot'),
    home.entities.find((e) => e.id === 'teapot'),
  )
  await quiet(f, 'island')
  await offlineFitting(f, 'island')
  await click(f, '#companion')
  await click(f, '#select-turntable')
  await f.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.spec.character.actor === 'turntable',
  )
  await click(f, '#companion-close')
  await waitForHabitat(f)
  if (await f.locator('#project-back').isVisible()) await click(f, '#project-back')
  await click(f, '[data-project="market"]')
  await click(f, '#project-advance')
  await f.waitForFunction(() => !!window.__habitat.stage.interaction.stream)
  assert.equal(await f.evaluate(() => window.__habitat.stage.metrics.presence?.grip), undefined)
  await quiet(f, 'turntableFallback')
  assert.equal((await business(f)).facts.completed, result.facts.completed + 1)
  await f.close()
}
async function workshop() {
  const p = await open(direct('living-mechanics'))
  const name = 'HandsOn-Workshop.html'
  await download(p, name, true)
  await p.close()
  const f = await open(file(name))
  const start = await business(f)
  await begin(f, () => click(f, '#joint-oven_door'))
  await during(f, () => window.contactSamples.at(-1)?.angle === 105)
  await shot(f, 'oven-open')
  const arc = await finish(f, 'open')
  assert.ok(arc.some((s) => s.angle > 20 && s.angle < 85))
  assert.equal(arc.at(-1).angle, 105)
  await begin(f, () => click(f, '#slot-oven_slot'))
  await during(f, () => {
    const h = window.contactSamples.at(-1)
    return h?.center[1] > 0.97 && h.center[0] < 3.05
  })
  await shot(f, 'cup-carry')
  await during(f, () => {
    const h = window.contactSamples.at(-1)
    return h?.center[2] < 2.625 && h.center[1] < 0.916
  })
  await shot(f, 'cup-tray')
  await finish(f, 'place')
  const loaded = await business(f)
  assert.equal(loaded.slots.oven_slot, 'cup')
  await click(f, '#provider-physics-dynamics')
  await begin(f, () => click(f, '#joint-drawer_slide'))
  // L2 can rebound slightly after the first stop. Capture the settled end
  // of the slide while the fingers are still closed around the pull.
  await during(f, () =>
    window.contactSamples.slice(-4).every((s) => s.phase === 'grasp' && s.slide === 0.26),
  )
  assert.equal(await f.locator('[data-reading=drawer_slide]').innerText(), '0.260 m')
  await shot(f, 'drawer-pull')
  const slide = await finish(f, 'pull')
  assert.ok(slide.some((s) => s.slide > 0.04 && s.slide < 0.24))
  assert.ok(Math.abs(slide.at(-1).slide - 0.26) < 1e-6)
  await click(f, '#undo')
  assert.equal(await f.evaluate(() => window.__habitat.stage.physics.id), 'physics-dynamics')
  assert.deepEqual(await business(f), loaded)
  await click(f, '#redo')
  await begin(f, () => click(f, '#joint-drawer_slide'))
  await finish(f, 'push')
  await begin(f, () => click(f, '#slot-oven_slot'))
  await finish(f, 'take')
  const result = await business(f)
  assert.equal(result.slots.oven_slot, null)
  assert.deepEqual(result.entities, start.entities)
  await begin(f, () => click(f, '#joint-oven_door'))
  await finish(f, 'close')
  assert.deepEqual((await business(f)).joints, start.joints)
  await quiet(f, 'workshop')
  await offlineFitting(f, 'workshop')
  await f.close()
  // A fresh copy checks scene picking, including the blocked gate and an
  // in-flight cancellation. No panel button stands in for these four taps.
  const d = await open(file(name))
  const initial = await business(d)
  await tap(d, 'cup')
  assert.match(await d.locator('#feedback').innerText(), /请先打开箱门/)
  assert.deepEqual(await business(d), initial)
  for (const id of ['oven', 'cup']) {
    await begin(d, () => tap(d, id))
    await finish(d, 'direct-' + id)
  }
  await begin(d, () => click(d, '#joint-oven_door'))
  await finish(d, 'warm-close')
  await quiet(d, 'warm')
  const warm = await business(d)
  assert.equal(warm.facts.oven_slot_closed, 1)
  assert.ok(
    await d.evaluate(() => window.__habitat.stage.widgets.oven.litParts.includes('cavity_light')),
  )
  await begin(d, () => tap(d, 'drawer'))
  await during(d, () => window.contactSamples.at(-1)?.slide > 0.08)
  await click(d, '#undo')
  await quiet(d, 'interruptDrawer')
  assert.deepEqual(await business(d), warm)
  for (const id of ['drawer', 'ink']) {
    await begin(d, () => tap(d, id))
    await finish(d, 'direct-' + id)
  }
  assert.equal((await business(d)).slots.drawer_slot, 'ink')
  await quiet(d, 'ink')
  await d.close()
}
async function meadow() {
  const p = await open(direct('golden-meadow'))
  await click(p, '#field-projects')
  await click(p, '[data-project="visual"]')
  await begin(p, () => click(p, '#project-advance'))
  await during(p, () => window.contactSamples.at(-1)?.stream)
  await sleep(p, 260)
  await shot(p, 'golden-pour')
  await finish(p, 'meadow')
  await quiet(p, 'meadow')
  await p.close()
}
async function alternateRigs() {
  for (const id of ['anime-code', 'vrm', 'lin']) {
    for (const scene of ['project-island', 'living-mechanics']) {
      if (id === 'anime-code' && scene === 'living-mechanics') continue
      const p = await open(direct(scene))
      await click(p, '#companion')
      await click(p, '#select-' + id)
      await p.waitForFunction((id) => {
        const { stage, spec } = window.__habitat
        return (
          (spec.character.actor ?? 'lin') === id &&
          (id === 'lin' ? stage.guide?.id === 'host' : stage.guide?.ready)
        )
      }, id)
      await click(p, '#companion-close')
      await waitForHabitat(p)
      if (scene === 'project-island') {
        if (id === 'anime-code') await checkSignal(p, 'visual')
        for (const project of ['engine', 'market', 'visual', 'mobile', 'film']) {
          if (await p.locator('#project-back').isVisible()) await click(p, '#project-back')
          await click(p, '[data-project="' + project + '"]')
          await begin(p, () => click(p, '#project-advance'))
          const held = await finish(p, id + '-' + project)
          assert.ok(
            held.some((frame) => frame.stream),
            'the selected vessel did not receive tea',
          )
          await click(p, '#undo')
        }
      } else {
        for (const [key, button] of [
          ['door', '#joint-oven_door'],
          ['cup', '#slot-oven_slot'],
          ['drawer', '#joint-drawer_slide'],
        ]) {
          await begin(p, () => click(p, button))
          await finish(p, id + '-' + key)
        }
      }
      await quiet(p, id + '-' + scene)
      await p.close()
    }
  }
}

/** A one-pixel PNG, loopback and the abstract rendering fixture exercise the
 * browser transport and hot replacement. No inference takes place here. */
async function generateOnLoopback(p, model, rig) {
  const photo = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const received = []
  const worker = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    response.setHeader('Access-Control-Allow-Origin', new URL(site.url).origin)
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    response.setHeader('Access-Control-Allow-Methods', 'POST')
    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }
    received.push({
      path: request.url,
      method: request.method,
      type: request.headers['content-type'],
      token: request.headers.authorization === 'Bearer never-render-this-token',
      matches: Buffer.concat(chunks).equals(photo),
      referrer: request.headers.referer,
    })
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify({ spz: model.toString('base64'), rig }))
  })
  await new Promise((resolve, reject) => worker.once('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    await p.fill('#splat-url', 'http://127.0.0.1:' + worker.address().port)
    await p
      .locator('#splat-photo')
      .setInputFiles({ name: 'input-photo-secret.png', mimeType: 'image/png', buffer: photo })
    await click(p, '#splat-generate')
    await p.waitForFunction(
      () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.rig?.bones.length === 5,
    )
    assert.deepEqual(received, [
      {
        method: 'POST',
        path: '/api/generate-splat-companion',
        type: 'image/png',
        token: true,
        matches: true,
        referrer: undefined,
      },
    ])
    report.loopback = { posts: received.length, mode: 'fixture', inference: false }
    assert.equal(await p.locator('#splat-token').inputValue(), '')
    assert.equal(await p.locator('#splat-url').inputValue(), '')
    assert.equal(await p.locator('#splat-photo').inputValue(), '')
  } finally {
    await new Promise((resolve) => worker.close(resolve))
  }
}

async function splatFixture() {
  const model = await readFile('public/plugins/actor-splat-gnm/selfcheck.spz')
  const rig = {
    format: 'forma.splat-companion.v1',
    count: 3600,
    attribution: { author: 'Forma 管线自检', license: 'MITNC-1.0' },
    bones: [{ name: 'torso', pivot: [0, 0.9, 0], weights: [[0, 3600, 1]] }],
  }
  const articulated = {
    ...rig,
    palm: [-0.22, 0.715, 0.095],
    bones: [
      { name: 'torso', pivot: [0, 1.05, 0], weights: [[0, 1800, 1]] },
      { name: 'head', pivot: [0, 1.46, 0], weights: [[1800, 800, 1]] },
      { name: 'rightUpperArm', pivot: [-0.17, 1.34, 0], weights: [[2600, 400, 1]] },
      { name: 'rightForearm', pivot: [-0.21, 1.05, -0.06], weights: [[3000, 350, 1]] },
      { name: 'rightHand', pivot: [-0.22, 0.78, 0.08], weights: [[3350, 250, 1]] },
    ],
    expressions: { eyeBlink: { strength: 1, weights: [[2310, 20, 1]], delta: [0, -0.012, 0] } },
  }
  return { model, rig, articulated }
}

async function splatMechanics() {
  const p = await open(direct('living-mechanics'))
  await click(p, '#companion')
  await click(p, '#select-splat-gnm')
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.selfcheck && window.__habitat.stage.guide.ready,
  )
  const { model, articulated } = await splatFixture()
  await p.locator('[data-import-actor="splat-gnm"]').setInputFiles([
    { name: 'selfcheck.spz', mimeType: 'application/octet-stream', buffer: model },
    {
      name: 'selfcheck.SpLaT-RiG.JsOn',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(articulated)),
    },
  ])
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.rig?.bones.length === 5,
  )
  assert.match(await p.locator('#splat-source').textContent(), /支持亲手操作/)
  assert.equal(await p.evaluate(() => window.__habitat.stage.guide.canManipulate), true)
  await click(p, '#companion-close')
  await waitForHabitat(p)
  for (const [key, button] of [
    ['door', '#joint-oven_door'],
    ['cup', '#slot-oven_slot'],
    ['drawer', '#joint-drawer_slide'],
  ]) {
    await begin(p, () => click(p, button))
    await finish(p, 'splat-fixture-' + key)
  }
  await quiet(p, 'splatMechanics')
  await p.close()
}

async function fittingRoom() {
  const p = await open(direct('project-island'))
  assert.equal(initial.filter(isSpark).length, 0, 'eager Spark')
  await click(p, '#companion')
  const choose = async (id) => {
    await click(p, '#select-' + id)
    await p.waitForFunction((id) => {
      const { stage, spec } = window.__habitat
      return spec.character.actor === id && stage.guide?.ready
    }, id)
    await waitForHabitat(p)
  }
  // Warm both avatar paths before comparing the *same* figure/camera/context.
  await choose('turntable')
  await choose('anime-code')
  const cold = await p.evaluate(() => ({ ...window.liveGL }))
  await choose('splat-gnm')
  assert.equal(initial.filter(isSpark).length, 1)
  report.sparkRequests = { beforeSelection: 0, firstSelection: initial.filter(isSpark).length }
  assert.ok(await p.evaluate(() => window.__habitat.stage.guide.selfcheck))
  await quiet(p, 'spark')
  await shot(p, 'splat-check')
  await choose('anime-code')
  const returned = await p.evaluate(() => ({ ...window.liveGL }))
  assert.deepEqual(returned, cold, 'first on-demand load and unload')
  // Warm the actual tea stream, steam, lights, close camera and their
  // materials on the control actor too. Both cycles perform the same undo.
  const pour = async () => {
    await click(p, '#companion-close')
    if (await p.locator('#project-back').isVisible()) await click(p, '#project-back')
    await click(p, '[data-project="engine"]')
    await begin(p, () => click(p, '#project-advance'))
    await during(p, () => window.contactSamples.at(-1)?.stream)
  }
  const restore = async () => {
    await click(p, '#undo')
    await waitForHabitat(p)
    await click(p, '#companion')
    await waitForHabitat(p)
  }
  await pour()
  await finish(p, 'warm-pour')
  await quiet(p, 'warmAfterPour')
  await restore()
  const baseline = await p.evaluate(() => ({ ...window.liveGL }))
  console.log('WebGL before first load and after scene warmup', cold, baseline)
  await choose('splat-gnm')
  await click(p, '#splat-gpu summary')
  await p.locator('#splat-url').fill('http://127.0.0.1:8765')
  await p.locator('#splat-token').fill('never-render-this-token')
  await shot(p, 'splat-gpu')
  const { model, rig, articulated } = await splatFixture()
  await generateOnLoopback(p, model, articulated)
  await quiet(p, 'generatedFixture')
  await pour()
  const active = await p.evaluate(() => window.__habitat.stage.guide.rig)
  assert.ok(active.expressions && Math.hypot(...active.head.slice(0, 3)) > 0.01)
  await finish(p, 'splat-test-rig')
  await quiet(p, 'splatAfterPour')
  await restore()
  await p.locator('#companion-panel').evaluate((panel, bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(
      new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'selfcheck-drop.spz'),
    )
    for (const type of ['dragover', 'drop'])
      panel.dispatchEvent(
        new DragEvent(type, { dataTransfer: transfer, cancelable: true, bubbles: true }),
      )
  }, model.toString('base64'))
  await p.waitForFunction(
    () =>
      window.__habitat.stage.guide?.ready &&
      window.__habitat.stage.guide.rig === null &&
      document.querySelector('#splat-source').textContent.includes('selfcheck-drop.spz'),
  )
  assert.equal(
    await p.locator('dialog[open]').count(),
    0,
    'a drop must not open the spreadsheet importer',
  )
  const files = [
    { name: 'selfcheck-import.spz', mimeType: 'application/octet-stream', buffer: model },
    { name: 'splat-rig.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rig)) },
  ]
  const input = p.locator('[data-import-actor="splat-gnm"]')
  await input.setInputFiles({
    name: 'invalid.spz',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('not a model'),
  })
  await p.waitForFunction(() => document.querySelector('#splat-status').textContent.includes('SPZ'))
  assert.equal(await p.evaluate(() => window.__habitat.stage.guide.selfcheck), false)
  assert.match(await p.locator('#splat-source').textContent(), /selfcheck-drop/)
  await input.setInputFiles(files)
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.rig?.bones[0] === 'torso',
  )
  await click(p, '#companion-panel [data-angle="37"]')
  await quiet(p, 'imported')
  await shot(p, 'splat-import')
  await click(p, '#companion-panel [data-angle="0"]')
  await choose('anime-code')
  await click(p, '#companion-close')
  await waitForHabitat(p)
  await click(p, '#companion')
  await waitForHabitat(p)
  const released = await p.evaluate(() => ({ ...window.liveGL }))
  report.graphics = { cold, returned, baseline, released }
  assert.equal(Object.keys(baseline).length, 10)
  assert.deepEqual(released, baseline)
  await choose('splat-gnm')
  await click(p, '#splat-gpu summary')
  await p.fill('#splat-url', 'https://q4c1-private-url.invalid')
  await p.fill('#splat-token', 'never-render-this-token')
  await click(p, '#companion-close')
  const html = await download(p, 'Rig.html')
  assert.ok(html.includes('id="forma-splat-companion"'))
  await p.close()
  const f = await open(file('Rig.html'))
  await quiet(f, 'offlineSpark')
  const saved = await f.evaluate(() => window.__habitat.stage.guide)
  assert.equal(saved.count, rig.count)
  assert.deepEqual(saved.rig.attribution, rig.attribution)
  const next = await download(f, 'Rig-again.html')
  const packet = (s) => s.match(/id="forma-splat-companion">([^<]+)</)[1]
  assert.equal(packet(next), packet(html))
  await f.close()
}
async function phone() {
  const p = await open(direct('project-island'), true)
  await click(p, '#companion')
  await click(p, '#select-splat-gnm')
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.selfcheck && window.__habitat.stage.guide.ready,
  )
  await quiet(p, 'phoneSpark')
  await shot(p, 'phone-splat')
  await click(p, '#select-anime-code')
  await click(p, '#companion-close')
  await waitForHabitat(p)
  await begin(p, () => tap(p, 'teapot'))
  await during(p, () => window.contactSamples.at(-1)?.stream)
  await sleep(p, 260)
  await shot(p, 'phone-pour')
  await finish(p, 'phone')
  await quiet(p, 'phonePour')
  // After the pour the guide has already selected the first risk.
  // Tapping the lamp again must advance to the second risk.
  assert.match(await p.locator('#project-panel h2').innerText(), /视觉标杆/)
  await checkSignal(p, 'mobile')
  await p.close()
}
try {
  for (const task of [island, workshop, meadow, alternateRigs, fittingRoom, splatMechanics, phone]) {
    if (process.env.FORMA_CASE && !process.env.FORMA_CASE.split(',').includes(task.name)) continue
    console.log('Chrome', task.name)
    await task()
    report.paths = site.requests.size
    await writeFile(join(work, 'observations.json'), JSON.stringify(report, null, 2))
    assert.deepEqual(report.errors, [])
    assert.deepEqual(report.offline, [])
    assert.deepEqual(site.errors, [])
  }
  if (deliver && !process.env.FORMA_CASE) {
    await mkdir(images, { recursive: true })
    await mkdir(out, { recursive: true })
    await writeFile(join(images, 'observations.json'), JSON.stringify(report, null, 2) + '\n')
    for (const name of report.photos)
      execFileSync('cwebp', [
        '-quiet',
        '-q',
        '94',
        join(work, name + '.png'),
        '-o',
        join(images, name + '.webp'),
      ])
    for (const name of ['HandsOn-Island.html', 'HandsOn-Workshop.html'])
      await copyFile(join(work, name), join(out, name))
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await site.close()
  // Keep only the two accepted downloads in the local delivery folder.
  for (const name of [
    'Standard.html',
    'Rig.html',
    'Rig-again.html',
    'HandsOn-Island.html',
    'HandsOn-Workshop.html',
  ])
    await rm(join(work, name), { force: true })
  if (report.errors.length) console.error(report.errors)
}
