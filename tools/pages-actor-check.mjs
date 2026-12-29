import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { waitForHabitat as ready, measureQuiet } from './habitat-gpu-check.mjs'

const state = (p) => p.evaluate(() => window.__habitat)
export async function waitForRig(p, name = 'Atelier') {
  // A queued dynamic import is not an idle, rendered actor.
  await p.waitForFunction((name) => {
    const guide = window.__habitat?.stage?.guide
    return guide?.ready && guide.name === name
  }, name)
  await ready(p)
  const { stage } = await state(p)
  assert.ok(stage.coords.host?.visible)
  assert.equal(stage.guide.vrm, '1')
  assert.ok(stage.guide.bones >= 15 && stage.guide.meshes > 0)
}
export async function actorPanel(p) {
  if (await p.isHidden('#inspector')) await p.click('#inspect')
  if (await p.isHidden('#plugin-list')) await p.click('#plugins')
  await ready(p)
  assert.equal(
    await p
      .locator('.actor-picker button')
      .evaluateAll(
        (buttons) =>
          buttons.filter(
            (b) =>
              b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth + 1,
          ).length,
      ),
    0,
  )
}
export async function useVRM(p) {
  await actorPanel(p)
  await p.click('[data-use=vrm]')
  await waitForRig(p)
  await p.click('#hide')
  await ready(p)
}

async function orbit(p, mobile) {
  const before = (await state(p)).stage
  const box = await p.locator('#scene').boundingBox()
  const x = box.x + box.width * 0.48,
    y = box.y + box.height * 0.29
  if (mobile) {
    const session = await p.context().newCDPSession(p)
    for (let i = 0; i < 10; i++)
      await session.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: x + 5 * i, y: y + i }],
      })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await session.detach()
  } else {
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 60, y + 8, { steps: 10 })
    await p.mouse.up()
  }
  await ready(p)
  const after = (await state(p)).stage
  const frames = after.metrics.frames - before.metrics.frames
  const shadowUpdates = after.metrics.shadowUpdates - before.metrics.shadowUpdates
  assert.ok(frames > 0 && Math.abs(after.yaw - before.yaw) > 0.1)
  assert.equal(shadowUpdates, 0)
  await p.click('#home')
  await ready(p)
  return { frames, shadowUpdates }
}

async function cycles(p, rounds) {
  await actorPanel(p)
  const workspace = (await state(p)).workspace
  const history = []
  for (let i = 0; i < rounds + 2; i++) {
    const row = {}
    for (const [name, selector] of [
      ['lin', '[data-use=lin]'],
      ['vrm', '[data-use=vrm]'],
      ['disabled', '[data-toggle=actor-vrm]'],
      ['restored', '[data-toggle=actor-vrm]'],
    ]) {
      await p.click(selector)
      if (name === 'vrm' || name === 'restored') await waitForRig(p)
      else await ready(p)
      const s = await state(p)
      if (name === 'lin') assert.equal(s.stage.guide.id, 'host')
      if (name === 'disabled') assert.equal(s.stage.coords.host, undefined)
      assert.deepEqual(s.workspace, workspace, 'visual switch changed workspace values')
      assert.deepEqual(s.pluginErrors, [])
      row[name] = await p.evaluate(() => {
        const gl = document.querySelector('#scene').getContext('webgl2')
        if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL error')
        return window.liveGL
      })
    }
    assert.ok(row.disabled.Buffer < row.vrm.Buffer && row.disabled.Texture < row.vrm.Texture)
    assert.deepEqual(row.vrm, row.restored)
    if (i >= 2) history.push(row)
  }
  for (const row of history.slice(1)) assert.deepEqual(row, history[0], 'live GL handles drifted')
  await p.click('#hide')
  await ready(p)
  return { warmups: 2, rounds, switches: 4 * (rounds + 2), first: history[0], last: history.at(-1) }
}

export async function checkRig(page, mobile, rounds, ci = false) {
  await waitForRig(page)
  const { guide, metrics, coords } = (await state(page)).stage
  const box = await page.locator('#scene').boundingBox()
  // Exercise actual 3D ray picking, not a direct call to the plugin.
  const x = box.x + coords.host.x,
    y = box.y + coords.host.y
  // Sample each submitted frame. On SwiftShader a single frame can outlast
  // the entire blink. Only during this probe, bound the animation time step
  // on CI. Keep native frames and restore the clock before idle measurements.
  const maxFrameStepMs = ci ? 100 : null
  const probe = await page.evaluateHandle((step) => {
    const peak = { blink: 0, mouth: 0, breath: 0 }
    const request = window.requestAnimationFrame
    let previous, clock
    window.requestAnimationFrame = (callback) => {
      clock ??= performance.now()
      return request.call(window, (time) => {
        if (time !== previous) clock = step ? Math.min(time, clock + step) : time
        previous = time
        callback(clock)
        const actor = window.__habitat.stage.guide
        for (const name of Object.keys(peak)) peak[name] = Math.max(peak[name], Math.abs(actor[name]))
      })
    }
    return () => {
      window.requestAnimationFrame = request
      return peak
    }
  }, maxFrameStepMs)
  let peak
  try {
    if (mobile) await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await ready(page)
  } finally {
    peak = await probe.evaluate((stop) => stop())
    await probe.dispose()
  }
  assert.ok(peak.blink > 0 && peak.mouth > 0 && peak.breath > 0, JSON.stringify(peak))
  const end = (await state(page)).stage.guide
  assert.equal(end.blink, 0)
  assert.equal(end.mouth, 0)
  return {
    guide,
    peak,
    maxFrameStepMs,
    dpr: metrics.dpr,
    pixels: metrics.pixels,
    calls: metrics.sceneCalls,
    triangles: metrics.sceneTriangles,
    handles: await cycles(page, rounds),
    orbit: await orbit(page, mobile),
    idle: await measureQuiet(page),
  }
}

// Add an embedded PNG and change the identity. Matching the demo's file
// extension alone cannot pass the custom-model export and replay assertions.
export async function localModel(page) {
  const src = await readFile('public/plugins/actor-vrm/atelier.vrm')
  const length = src.readUInt32LE(12),
    doc = JSON.parse(src.toString('utf8', 20, 20 + length))
  doc.extensions.VRMC_vrm.meta.name = 'Local fabric'
  const image = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 16
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#f5ffff'
      ctx.fillRect(0, 0, 16, 16)
      return c.toDataURL().split(',')[1]
    }),
    'base64',
  )
  const bin = src.subarray(28 + length)
  doc.bufferViews.push({ buffer: 0, byteLength: image.length, byteOffset: bin.length })
  doc.images = [{ mimeType: 'image/png', bufferView: doc.bufferViews.length - 1 }]
  doc.textures = [{ source: 0 }]
  doc.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 }
  doc.buffers[0].byteLength = bin.length + image.length
  const json = Buffer.from(JSON.stringify(doc)),
    jsonN = Math.ceil(json.length / 4) * 4
  const binN = Math.ceil(doc.buffers[0].byteLength / 4) * 4,
    fixture = Buffer.alloc(28 + jsonN + binN)
  src.copy(fixture, 0, 0, 20)
  fixture.writeUInt32LE(fixture.length, 8)
  fixture.writeUInt32LE(jsonN, 12)
  fixture.fill(' ', 20, 20 + jsonN)
  json.copy(fixture, 20)
  fixture.writeUInt32LE(binN, 20 + jsonN)
  fixture.write('BIN\0', 24 + jsonN)
  bin.copy(fixture, 28 + jsonN)
  image.copy(fixture, 28 + jsonN + bin.length)
  return fixture
}
export async function localFileCheck(p, save) {
  await actorPanel(p)
  const file = await localModel(p)
  const upload = (buffer, name = 'local.vrm') =>
    p.locator('[data-actor-file=vrm]').setInputFiles({
      name,
      mimeType: 'application/octet-stream',
      buffer,
    })
  const start = await state(p)
  await p.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow.vrm') return read.call(this)
      File.prototype.arrayBuffer = read
      return new Promise((resolve) => {
        window.finishFile = () => resolve(read.call(this))
      })
    }
  })
  await upload(file, 'slow.vrm')
  await p.click('#hide')
  for (const id of ['sprint-board', 'personal-study']) {
    await p.click('#choose-domain')
    await p
      .locator('[data-world="' + id + '"]')
      .first()
      .click()
    await ready(p)
  }
  await p.evaluate(() => window.finishFile())
  await p.waitForTimeout(500)
  assert.deepEqual((await state(p)).archive, start.archive)
  await actorPanel(p)
  await upload(Buffer.from('broken'))
  await p.waitForSelector('.actor-picker .hot')
  assert.deepEqual((await state(p)).archive, start.archive)
  await upload(file)
  await waitForRig(p, 'Local fabric')
  const packed = await save(p)
  const entries = JSON.parse(packed.toString('utf8').match(/id="forma-world-resources">([^<]+)</)[1])
  assert.deepEqual(Buffer.from(entries['/plugins/actor-vrm/atelier.vrm'], 'base64'), file)
  await p.click('[data-reset-actor=vrm]')
  await waitForRig(p)
  return {
    bytes: file.length,
    packedBytes: packed.length,
    embeddedBytesMatch: true,
    staleFileDiscarded: true,
    invalidFilePreservedActor: true,
  }
}
