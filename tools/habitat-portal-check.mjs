/** Production and file:// input paths. Verify actual GL calls and live handles
 * as well as the workspace, camera projection, controls and visible outcomes. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { checkLighting, measureQuiet, waitForHabitat as ready } from './habitat-gpu-check.mjs'
import { capture, hash, openPlayer, out, state } from './habitat-phase4-browser.mjs'

const directory = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const server = directory
  ? null
  : await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
const report = { time: new Date().toISOString(), chrome: browser.version(), runs: [] }
const gl = (p) =>
  p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    return { ...window.liveGL, error: gl.getError() }
  })
const tapAt = async (p, mobile, point) =>
  mobile ? p.touchscreen.tap(...point) : p.mouse.click(...point)
async function position(p, side, key) {
  const pane = (await state(p)).stage.portals.panes[side]
  const c = pane.coords[key],
    box = await p.locator('#scene').boundingBox()
  assert.ok(c?.visible, key + ' must project into the pane')
  return [box.x + c.x, box.y + c.y]
}
async function sweep(p, mobile) {
  const before = (await state(p)).stage
  const bound = await p.locator('#scene').boundingBox()
  const { x, y, width, height } = before.portals.panes[0].viewport
  const start = [bound.x + x + width * 0.64, bound.y + y + height * 0.32]
  // This is an input-driven cadence, not the display's nominal refresh rate.
  const t0 = await p.evaluate(() => performance.now())
  const distance = mobile ? 45 : 64
  if (mobile) {
    const client = await p.context().newCDPSession(p)
    const send = (type, delta) =>
      client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: start[0] + delta, y: start[1] }],
      })
    await send('touchStart', 0)
    for (let n = 1; n <= 18; n++) await send('touchMove', (distance * n) / 18)
    await send('touchEnd', 0)
    await client.detach()
  } else {
    await p.mouse.move(...start)
    await p.mouse.down()
    await p.mouse.move(start[0] + distance, start[1], { steps: 24 })
    await p.mouse.up()
  }
  const sample = await p.evaluate(() => ({
    ms: performance.now(),
    frames: window.__habitat.stage.metrics.frames,
  }))
  await ready(p)
  const after = (await state(p)).stage
  assert.ok(Math.abs(after.yaw - before.yaw) > 0.05)
  const deltas = after.portals.panes.map(
    (pane, i) => pane.coords.pan.x - before.portals.panes[i].coords.pan.x,
  )
  assert.ok(deltas.every((x) => Math.abs(x) > 1))
  assert.ok(Math.abs(deltas[0] - deltas[1]) < 3, 'camera projections did not track together')
  assert.equal(after.metrics.shadowUpdates, before.metrics.shadowUpdates)
  return {
    yaw: [before.yaw, after.yaw],
    projectedPanDeltaPx: deltas,
    shadowUpdates: 0,
    ms: sample.ms - t0,
    frames: sample.frames - before.metrics.frames,
  }
}
async function checkPair(r, source, mobile, first) {
  const { page: p, click } = r
  await ready(p)
  const base = await state(p)
  const focus =
    base.spec.ledger.find((e) => e.id === base.spec.portals[0]?.ledgerId) ?? base.spec.ledger.at(-1)
  const key = 'entry/' + focus.id
  const entry = { domain: base.spec.meta.id, name: focus.name, before: base.facts, transfers: [] }
  const open = async () => {
    await click('#compare')
    await ready(p)
  }
  await open()
  const pair = await state(p),
    panes = pair.stage.portals.panes
  assert.equal(pair.stage.portals.phase, 'open')
  assert.equal(panes.length, 2)
  assert.equal(panes[0].viewport.width, mobile ? 390 : 720)
  assert.equal(
    mobile ? panes[1].viewport.y : panes[1].viewport.x,
    mobile ? panes[0].viewport.height : 720,
  )
  assert.ok(panes.every((p) => p.ae.state === 'locked' && p.ae.samples > 0))
  assert.equal(
    Math.round((pair.futures[0].spent - pair.futures[1].spent) * 100),
    Math.round(focus.amount * 100),
  )
  assert.ok(panes[0].tilt < panes[1].tilt)
  assert.deepEqual(pair.reality, base.archive)
  assert.equal(await p.inputValue('#transfer-key'), key)
  assert.deepEqual(
    panes.map((p) => p.frame.weather),
    [0, 1],
  )
  if (entry.domain === 'personal-study')
    assert.deepEqual(
      panes.map((p) => p.frame.fruitCount),
      [0, 1],
    )
  const slug = (mobile ? 'phone-' : '') + (source === 'production' ? '' : source + '-')
  entry.views = panes.map(({ viewport, frame, tilt, ae }, i) => ({
    viewport,
    frame,
    tilt,
    ae,
    facts: pair.futures[i],
  }))
  entry.metrics = pair.stage.metrics
  if (first) {
    await capture(p, slug + 'portals')
    entry.quietOpen = await measureQuiet(p)
    entry.orbit = await sweep(p, mobile)
    const submitted = await p.evaluate(() => window.presentations)
    assert.ok(submitted.some(([x, y]) => x === 0 && y === 0))
    assert.ok(
      submitted.some(([x, y]) => x > 0 || y > 0),
      'only one viewport was presented',
    )
    assert.ok(
      await p.evaluate(() => window.worldPasses >= 2),
      'both panes must render instanced 3D geometry',
    )
    entry.viewportCalls = submitted.slice(-2)
    await click('#portal-home')
    await ready(p)
    assert.equal((await state(p)).stage.yaw, 0)
    await p.evaluate(() => {
      const data = new DataTransfer()
      data.setData('text/plain', '名称,金额\n追加,2')
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
    })
    assert.equal(await p.isVisible('#sheet'), false)
  }
  // Leave a destination-only edit to prove the transfer doesn't merely switch to A.
  const book = base.spec.tasks.find((t) => !t.done)
  if (book) {
    await tapAt(p, mobile, await position(p, 1, 'task/' + book.id))
    await ready(p)
    const draft = await state(p)
    assert.equal(draft.stage.portals.active, 1)
    assert.equal(draft.facts.pending, base.facts.pending - 1)
    assert.equal(draft.futures[0].pending, base.facts.pending)
    assert.deepEqual(draft.reality, base.archive)
    assert.equal(await p.inputValue('#transfer-key'), 'task/' + book.id)
    await p.selectOption('#transfer-key', key)
  }
  if (first) await capture(p, slug + 'before-transfer')
  if (first && !mobile) {
    await p.mouse.move(...(await position(p, 0, key)))
    await p.mouse.down()
    await p.mouse.move(...(await position(p, 1, 'desk')), { steps: 26 })
    assert.equal(await p.getAttribute('#portal-ui', 'data-target'), '1')
    await p.mouse.up()
  } else await click('#transfer-0')
  await ready(p)
  const mixed = await state(p)
  const after = mixed.stage.portals.panes[1]
  assert.equal(mixed.stage.portals.active, 1)
  assert.equal(mixed.facts.spent, pair.futures[0].spent)
  assert.equal(mixed.facts.pending, base.facts.pending - Number(!!book))
  assert.deepEqual(mixed.reality, base.archive)
  assert.equal(after.frame.weather, 0)
  assert.equal(after.frame.fruitCount, 0)
  assert.ok(Math.abs(after.tilt - panes[0].tilt) < 1e-6)
  assert.equal(await p.innerText('#choice-1 strong'), 'C')
  assert.equal(await p.isDisabled('#transfer-0'), true)
  entry.transfers.push({
    key,
    method: first && !mobile ? 'cross-seam drag' : mobile ? 'tap' : 'button',
    facts: mixed.facts,
    tilt: after.tilt,
    frame: after.frame,
  })
  if (first) {
    await capture(p, slug + 'hybrid')
    await click('#undo')
    await ready(p)
    assert.equal((await state(p)).facts.spent, pair.futures[1].spent)
    assert.equal(await p.innerText('#choice-1 strong'), 'B')
    await click('#redo')
    await ready(p)
    assert.deepEqual((await state(p)).archive, mixed.archive)
  }
  // Commit through the door itself while the opposite pane is selected.
  await click('#choice-0')
  await click('[data-adopt="1"]')
  const during = await state(p)
  assert.equal(during.futures, undefined)
  assert.deepEqual(during.archive, mixed.archive)
  await ready(p)
  const live = await state(p)
  assert.equal(live.stage.portals, undefined)
  assert.equal(live.revision, base.revision + 1)
  assert.deepEqual(live.workspace, mixed.workspace)
  await click('#undo')
  await ready(p)
  const undo = await state(p)
  assert.deepEqual(undo.archive, base.archive)
  assert.deepEqual(undo.workspace, base.workspace)
  entry.restored = true
  if (first) {
    entry.quietClosed = await measureQuiet(p)
    const baseline = await gl(p)
    entry.cycles = []
    for (let i = 0; i < 4; i++) {
      await open()
      const opened = await gl(p)
      await click('#back')
      await ready(p)
      const closed = await gl(p)
      assert.equal(opened.error, 0)
      assert.equal(closed.error, 0)
      assert.deepEqual(closed, baseline, 'WebGL resources after closing ' + i)
      if (i) assert.deepEqual(opened, entry.cycles[0].opened)
      entry.cycles.push({ opened, closed })
    }
    if (book) {
      await open()
      const bookKey = 'task/' + book.id
      await tapAt(p, mobile, await position(p, 1, bookKey))
      await ready(p)
      await p.selectOption('#transfer-key', bookKey)
      await click('#transfer-1')
      await ready(p)
      const copied = await state(p)
      assert.equal(copied.stage.portals.active, 0)
      assert.equal(copied.facts.spent, pair.futures[0].spent)
      assert.equal(copied.facts.pending, base.facts.pending - 1)
      entry.transfers.push({ key: bookKey, method: mobile ? 'tap' : 'button', facts: copied.facts })
      await click('[data-adopt="0"]')
      await ready(p)
      assert.deepEqual((await state(p)).workspace, copied.workspace)
      await click('#undo')
      await ready(p)
      assert.deepEqual((await state(p)).archive, base.archive)
    }
  }
  return entry
}
// The live UI isolates the origin while the doors are open. Use the public
// production SDK for the second writer, with the same declaration in Chrome.
async function rejectedStaleFork(p) {
  const result = await p.evaluate(async () => {
    const { openHabitat, FutureBranchController, includeEntry } = await import('./composer.mjs')
    const { session } = openHabitat(window.__habitat.spec)
    const fork = new FutureBranchController(session)
    const before = JSON.stringify(session.save())
    const baseRevision = session.revision
    includeEntry(session, 'camera', false)
    session.undo()
    const revision = session.revision
    const failures = []
    for (const action of [() => fork.transfer(0, 'entry/camera'), () => fork.commit(1)]) {
      try {
        action()
      } catch (error) {
        failures.push(error.message)
      }
    }
    return {
      baseRevision,
      revision,
      after: session.revision,
      failures,
      sameArchive: before === JSON.stringify(session.save()),
      canRedo: session.canRedo,
    }
  })
  assert.equal(result.failures.length, 2)
  assert.ok(result.failures.every((message) => message.includes('分叉点已变')))
  assert.ok(result.sameArchive && result.canRedo)
  assert.ok(result.revision > result.baseRevision)
  assert.equal(result.after, result.revision)
  return result
}
// A pointer captured in a discarded fork cannot issue an edit against reality.
// Also exercise takeover during the half-second visual collapse, before the
// surviving view has expanded to fill the canvas.
async function rapidInput(p) {
  const base = await state(p)
  await p.click('#compare')
  await ready(p)
  await p.mouse.move(...(await position(p, 0, 'task/cover')))
  await p.mouse.down()
  await p.keyboard.press('Escape')
  await ready(p)
  await p.mouse.up()
  assert.deepEqual((await state(p)).archive, base.archive)
  await p.click('#compare')
  await ready(p)
  await p.click('[data-adopt="1"]')
  const point = await p.evaluate(() => {
    const stage = window.__habitat.stage
    const box = document.querySelector('#scene').getBoundingClientRect()
    const at = stage.coords['task/edit']
    return { x: box.x + at.x, y: box.y + at.y, phase: stage.portals?.phase }
  })
  assert.equal(point.phase, 'closing')
  await p.mouse.click(point.x, point.y)
  await ready(p)
  assert.equal((await state(p)).facts.pending, base.facts.pending - 1)
  await p.click('#undo')
  await p.click('#undo')
  await ready(p)
  assert.deepEqual((await state(p)).archive, base.archive)
  return { staleReleaseDiscarded: true, firstTapInCollapse: true }
}

async function verify(mobile, file) {
  const name = file ?? 'production'
  const url = file
    ? join(directory, file + '.html')
    : 'http://127.0.0.1:' + server.httpServer.address().port + '/habitat.html'
  const r = await openPlayer(browser, url, mobile)
  const { page: p, click } = r
  const row = {
    source: name,
    mobile,
    counts: r.counts,
    sha256: await hash(file ? url : 'dist/habitat.html'),
    domains: [],
  }
  report.runs.push(row)
  try {
    // Record genuine instanced scene draws by framebuffer, and the resolved
    // viewport submissions on the default framebuffer. No renderer mocks.
    await p.addInitScript(() => {
      window.worldPasses = 0
      const seen = new WeakSet()
      window.presentations = []
      const proto = WebGL2RenderingContext.prototype
      let viewport,
        buffer = null
      const hook = (name, fn) => {
        const orig = proto[name]
        proto[name] = function (...args) {
          fn(this, args)
          return orig.apply(this, args)
        }
      }
      hook('viewport', (_, args) => {
        viewport = args
      })
      hook('bindFramebuffer', (gl, [target, handle]) => {
        if (target !== gl.READ_FRAMEBUFFER) buffer = handle
      })
      hook('drawElementsInstanced', (_, args) => {
        if (args[4] > 1 && buffer && document.querySelector('#portal-ui:not([hidden])'))
          if (!seen.has(buffer)) {
            seen.add(buffer)
            window.worldPasses++
          }
      })
      hook('drawArrays', () => {
        if (!buffer && viewport) {
          window.presentations.push(viewport)
          if (window.presentations.length > 12) window.presentations.shift()
        }
      })
    })
    await r.load()
    row.lighting = await checkLighting(p)
    if (!file) {
      await click('#law')
      await click('#test-law')
      await click('#accept-law')
      await ready(p)
    }
    row.domains.push(await checkPair(r, name, mobile, true))
    console.log(
      '✓',
      name,
      mobile ? 'touch' : 'mouse',
      'dual views, orbit, edit, cross, adopt, undo, idle and handles',
    )
    if (!file) {
      row.stale = await rejectedStaleFork(p)
      if (!mobile) row.rapid = await rapidInput(p)
    }
    if (!file || file === 'With-Rule') {
      for (const id of ['sprint-board', 'cafe-day', 'studio-ops']) {
        await click('#choose-domain')
        await click('[data-world="' + id + '"]')
        row.domains.push(await checkPair(r, name, mobile, false))
      }
      await click('#shape-open')
      await p.fill(
        '#shape-source',
        '舱号,品类,净重(kg),状态,优先级\n北一,煤,3.01,open,P0\n北二,铁,5.99,open,P2\n北三,煤,7.01,blocked,P1',
      )
      await p.fill('#shape-threshold', '10')
      await click('#shape-confirm')
      await ready(p)
      assert.equal((await state(p)).spec.meta.measure.unit, 'kg')
      row.domains.push(await checkPair(r, name, mobile, false))
      console.log('✓', mobile ? 'touch' : 'mouse', 'Sprint, cafe, studio and CSV')
    }
    assert.equal((await state(p)).bill.calls, 0)
  } finally {
    await r.finish()
  }
}
try {
  for (const mobile of [false, true]) {
    for (const file of directory ? ['With-Rule', 'Sprint-Board'] : [undefined])
      await verify(mobile, file)
  }
  await writeFile(
    join(out, directory ? 'portals-offline.json' : 'portals.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
} finally {
  await browser.close()
  await server?.close()
}
