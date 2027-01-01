// A real production habitat, no model requests. The separate Apple run is opt-in.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdir, writeFile, stat, readFile } from 'node:fs/promises'
import { servePages } from '../pages-static.mjs'
import {
  waitForHabitat,
  measureQuiet,
  instrumentGL,
  instrumentLifetime,
} from '../habitat-gpu-check.mjs'
import { gnrBinding, viewsForReview } from '../../plugins/actor-gnm-real/finish.ts'
import installed from './installed.ts'
import { calibrate } from './calibrate.mjs'
import { lipProfile } from './lip-profile.mjs'
import { verdict } from '../../src/aesthetic/core.ts'
import { finishSpec } from '../../plugins/actor-gnm-real/finish.ts'

const out = resolve(process.env.OUT || '.local/b1-check')
const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const demo = installed.find((r) => r.id === process.env.FORMA_RECIPE) ?? installed[0]
const sha = (data) => createHash('sha256').update(data).digest('hex')
const hash = (data) => sha(JSON.stringify(data))
const json = (name, value) => writeFile(join(out, name + '.json'), JSON.stringify(value, null, 2))
await mkdir(out, { recursive: true })
const asset = await readFile('public/plugins/actor-gnm-real/gnm-bg3-pack.bin')
assert.equal(sha(asset), gnrBinding.meshDigest)
const calibrated = calibrate()
assert.equal(calibrated.rows.length, 20)
assert.ok(calibrated.rows.every((r) => r.material > 0 && r.visible > 0 && r.visible <= r.material))
await json('calibration', calibrated)
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const evidence = {
  calibration: 'calibration.json',
  source: 'host_controls',
  browser: browser.version(),
  software,
  actor: gnrBinding.actor,
  bytes: asset.length,
  sha256: sha(asset),
  frames: [],
  lipFinishes: [],
  errors: [],
  offlineRequests: [],
  unsupported: ['independent-nail-bed', 'full-open-back'],
}
const open = async (offline) => {
  const p = await browser.newPage({
    offline,
    viewport: { width: 1380, height: 870 },
    deviceScaleFactor: software ? 0.5 : 1.35,
  })
  p.setDefaultTimeout(software ? 60000 : 16000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype
    window.compileCalls = { compileShader: 0, linkProgram: 0 }
    for (const key of Object.keys(window.compileCalls)) {
      const original = proto[key]
      proto[key] = function (...a) {
        window.compileCalls[key]++
        return original.apply(this, a)
      }
    }
  })
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') evidence.errors.push(m.text().slice(0, 450))
  })
  if (offline)
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) evidence.offlineRequests.push(r.url())
    })
  return p
}
let p = await open(false)
const click = (id) => p.click('#' + id)
const state = () =>
  p.evaluate(() => {
    const h = window.__habitat,
      g = h.stage.guide,
      m = h.stage.motion,
      a = g.aesthetic
    return {
      revision: h.revision,
      ref: h.spec.character.appearance?.adapterData?.['aesthetic-v1']?.parameters,
      counts: {
        ...a.counts,
        ...window.compileCalls,
        programs: a.programs,
        bindingGeneration: g.motionBinding.generation,
      },
      values: a.values,
      gaze: g.gaze,
      blink: g.eyelids.blink,
      posture: m?.posture,
      contact: m?.report?.gapsMm,
      support: m?.report?.soleMm,
      review: a.review,
    }
  })
const ready = () => p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
const phase = (key) => p.waitForFunction((k) => window.__habitat.roomApps?.phase === k, key)
const finish = async (key, mode = 'preview') => {
  await click('apps-' + key)
  await phase(mode)
  await waitForHabitat(p)
}
const snapshots = []
const sample = async (label) => {
  const { counts, values, revision, ref } = await state()
  snapshots.push({ label, counts, values, revision, ref })
  return snapshots.at(-1)
}
const names = viewsForReview.map((x) => x.id)
async function images(which, views = names) {
  for (const view of views) {
    await click('apps-view-' + view)
    await p.waitForFunction((v) => window.__habitat.stage.guide.aesthetic.review?.view === v, view)
    await waitForHabitat(p)
    const hide = await p.addStyleTag({
      content:
        '.studio-dock,#design-tools,#atelier,.room-tools,#tour,#home-shots,.tool-strip,#shape-open,#world-open,#apps-status,#studio-apps{opacity:0!important}',
    })
    const s = await state()
    const filename = view + '-' + which + '.png'
    const bytes = await p.locator('#scene').screenshot({ path: join(out, filename) })
    const end = await state()
    assert.deepEqual(end.review, s.review, 'render changed while capturing ' + filename)
    await hide.evaluate((el) => el.remove())
    const { bones, aim, hair, clock, vertexRevision, camera, projection, frame, light, exposure } =
      s.review
    assert.equal(bones.length, 88)
    assert.ok(frame > 0)
    const pose = {
      asset: evidence.sha256,
      clock,
      aim,
      bones: hash(bones),
      hair: hash(hair),
      vertexRevision,
      gaze: s.gaze,
      blink: s.blink,
      posture: s.posture,
    }
    const poseKey = hash(pose)
    if (!evidence.poseKey) {
      evidence.poseKey = poseKey
      evidence.pose = pose
    }
    assert.equal(poseKey, evidence.poseKey, 'drift in ' + filename)
    const size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
    const frameKey = hash({
      poseKey,
      view,
      frame,
      light,
      exposure,
      camera,
      projection,
      size,
      values: s.values,
    })
    const pixels = await p.evaluate(async (encoded) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + encoded
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const w = (ctx.canvas.width = img.width),
        h = (ctx.canvas.height = img.height)
      ctx.drawImage(img, 0, 0)
      const box = [Math.floor(0.35 * w), Math.floor(0.4 * h), Math.floor(0.3 * w), Math.floor(0.2 * h)]
      const data = ctx.getImageData(...box).data
      let white = 0,
        total = 0
      for (let i = 0; i < data.length; i += 4) {
        if (Math.min(data[i], data[i + 1], data[i + 2]) >= 250) white++
        total += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      }
      return {
        region: 'center crop, display RGB',
        box,
        n: data.length / 4,
        nearWhite: white / (data.length / 4),
        meanLuma: total / (data.length / 4),
      }
    }, bytes.toString('base64'))
    const data = {
      filename,
      sha256: sha(bytes),
      view,
      which,
      poseKey,
      frameKey,
      frame,
      camera,
      projection,
      light,
      exposure,
      size,
      pixels,
      values: s.values,
      soleMm: s.support,
      handContactProxyMm: s.contact,
      scope:
        view === 'dorsal'
          ? 'hair and covered shoulders'
          : view === 'hands'
            ? 'visible hand surface'
            : 'visible finish',
      ...(view === 'dorsal' && { openBack: 'unsupported', scapulaVisibility: 'unknown' }),
      ...(view === 'hands' && { nailBed: 'unsupported' }),
      ...(view === 'oblique' && { rimContinuity: 'unknown' }),
    }
    if (view === 'lip') {
      const { metrics, zoom } = await p.evaluate(lipProfile, bytes.toString('base64'))
      data.lipProfile = metrics
      console.log('lip profile', which, metrics)
      assert.ok(metrics.pass, 'Separate lip crease or lost mouth contrast: ' + JSON.stringify(metrics))
      const enlarged = Buffer.from(zoom, 'base64')
      if (which !== 'before')
        await writeFile(join(out, 'lip-zoom-' + s.values.lipFinish + '.png'), enlarged)
      if (which === 'after') await writeFile(join(out, 'lip-zoom-after.png'), enlarged)
      const gate = finishSpec().assertions[0]
      const reading = {
        view,
        frameKey,
        poseKey,
        n: pixels.n,
        target: gate.target,
        metric: gate.metric,
        units: gate.units,
        value: pixels.nearWhite,
        error: 1 / pixels.n,
      }
      data.foregroundCheck = {
        region: 'central lip crop, not a segmented mouth',
        reading,
        gate,
        status: verdict(gate, reading, frameKey, poseKey),
      }
    }
    const prev = evidence.frames.find((f) => f.view === view)
    if (prev) {
      for (const k of ['camera', 'projection', 'size', 'light', 'exposure'])
        assert.deepEqual(data[k], prev[k], view + ' ' + k + ' changed')
    }
    if (views === names) evidence.frames.push(data)
    else evidence.lipFinishes.push(data)
    console.log(filename, poseKey.slice(0, 12), pixels.meanLuma.toFixed(1))
  }
}
try {
  await p.goto(site.url + 'habitat.html?diagnostics#seaside-residence')
  await ready()
  await click('companion')
  await click('select-gnm-real')
  await p.waitForFunction(() => window.__habitat.stage.guide?.format === 'GNR1')
  await click('companion-close')
  await click('room-apps-open')
  await click('apps-motion')
  for (const key of ['sit', 'crossL']) {
    await click('motion-' + key)
    await p.waitForFunction(
      (pose) => {
        const m = window.__habitat.stage.motion
        return m.posture?.pose === pose && !m.pending && !m.active
      },
      key === 'sit' ? 'closed' : key,
    )
  }
  await click('apps-mirror')
  await waitForHabitat(p)
  await images('before')
  const original = await sample('before')
  for (const key of ['matte', 'opaque80', 'silk40']) {
    await finish('finish-' + key)
    const baseline = await sample('preview-' + key)
    assert.ok(Object.values(baseline.values).includes(key))
    await finish('discard', 'idle')
    const discarded = await sample('discard-' + key)
    assert.equal(discarded.revision, original.revision)
    assert.deepEqual(discarded.values, original.values)
  }
  const action = demo ? 'finish-pack-' + demo.id : 'finish-gloss'
  await finish(action)
  const preview = await sample('preview')
  if (demo) for (const [k, v] of Object.entries(demo.changes)) assert.equal(preview.values[k], v)
  await images('after')
  await finish('adopt', 'idle')
  const adopted = await sample('adopt')
  assert.equal(adopted.revision, original.revision + 1)
  assert.equal(evidence.frames.length, 10)
  assert.equal(new Set(evidence.frames.map((f) => f.frameKey)).size, 10)
  assert.equal(new Set(evidence.frames.map((f) => f.poseKey)).size, 1)
  assert.deepEqual(adopted.values, preview.values)
  for (const [id, expected] of [
    ['undo', original],
    ['redo', adopted],
  ]) {
    await click(id)
    await waitForHabitat(p)
    const current = await sample(id)
    assert.deepEqual(current.values, expected.values)
    assert.deepEqual(current.ref, expected.ref)
  }
  // Keep the adopted pigment fixed and change only the finish film.
  for (const style of ['matte', 'satin', 'gloss']) {
    if (style === adopted.values.lipFinish) continue
    await finish('finish-' + style)
    const film = await sample(style)
    assert.deepEqual(film.values, { ...adopted.values, lipFinish: style })
    await images(style, ['lip'])
    await finish('discard', 'idle')
    assert.deepEqual((await sample('discard-' + style)).ref, adopted.ref)
  }
  assert.deepEqual(Object.keys(adopted.ref).sort(), ['specSha256', 'specUri'])
  const delta = Object.fromEntries(
    Object.keys(original.counts).map((k) => [k, snapshots.at(-1).counts[k] - original.counts[k]]),
  )
  await json('rebind-metrics', {
    source: 'mounted GNR1 counters + WebGL2 compileShader/linkProgram',
    snapshots,
    delta,
  })
  for (const [k, v] of Object.entries(delta)) if (k !== 'repaint') assert.equal(v, 0, k)
  assert.ok(delta.repaint > 0)
  console.log('deltas', delta)
  await click('apps-view-room')
  await click('apps-hide')
  await waitForHabitat(p)
  const file = join(out, 'Forma-Studio.html')
  await click('export')
  const [download] = await Promise.all([p.waitForEvent('download'), click('share-download')])
  await download.saveAs(file)
  evidence.htmlBytes = (await stat(file)).size
  await p.close()
  p = await open(true)
  await p.goto(pathToFileURL(file).href + '?diagnostics')
  await ready()
  await p.waitForFunction(() => window.__habitat.stage.motion?.posture?.pose === 'crossL')
  await waitForHabitat(p)
  const restored = await state()
  assert.deepEqual(restored.values, adopted.values)
  assert.deepEqual(restored.ref, adopted.ref)
  evidence.restored = restored.ref
  await click('room-apps-open')
  await click('apps-mirror')
  if (demo) {
    await p.waitForSelector('#apps-finish-pack-' + demo.id)
    await click('apps-hide')
    await click('inspect')
    await click('plugins')
    await p.locator('[data-toggle="finish-' + demo.id + '"]').click()
    await p.waitForFunction(
      (id) => window.__habitat.plugins.some((f) => f.id === id && !f.enabled),
      'finish-' + demo.id,
    )
    await click('hide')
    await click('room-apps-open')
    await click('apps-mirror')
    assert.equal(await p.locator('#apps-finish-pack-' + demo.id).count(), 0)
    evidence.disabled = demo.id
  }
  const alternate = restored.values.lipFinish === 'matte' ? 'satin' : 'matte'
  await finish('finish-' + alternate)
  assert.equal((await state()).values.lipFinish, alternate)
  await finish('discard', 'idle')
  await click('apps-view-room')
  await click('apps-close')
  evidence.offlineQuiet = await measureQuiet(p)
  evidence.disposal = await p.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return window.liveGL
  })
  assert.equal(Object.keys(evidence.disposal).length, 10)
  assert.ok(
    Object.values(evidence.disposal).every((n) => n === 0),
    JSON.stringify(evidence.disposal),
  )
  assert.deepEqual(evidence.errors, [])
  assert.deepEqual(evidence.offlineRequests, [])
  console.log('offline', evidence.htmlBytes, evidence.offlineQuiet, evidence.disposal)
  await json('evidence', evidence)
} catch (e) {
  console.error(JSON.stringify(evidence.errors).slice(0, 520))
  console.error(
    await p
      .evaluate(() => [
        document.querySelector('#apps-status')?.textContent,
        window.__habitat?.pluginErrors,
        window.__habitat?.roomApps?.phase,
      ])
      .catch(() => null),
  )
  await p.screenshot({ path: join(out, 'failure.png'), timeout: 2500 }).catch(() => {})
  throw e
} finally {
  await browser.close()
  await site.close()
}
