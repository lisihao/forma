// One production-room pass. --deliver records the canvas without changing the
// actor clock; CI never asks a model, reaches a bridge or writes outside .local.
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { mkdir, writeFile, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'
import { servePages } from '../pages-static.mjs'

const started = performance.now()
const local = process.argv.includes('--deliver')
const real = process.argv.includes('--gnm')
const out = resolve((local && process.env.OUT) || (real ? '.local/motion-gnm' : '.local/motion'))
await mkdir(out, { recursive: true })
const site = await servePages()
const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const capture = {
  chrome: browser.version(),
  source: 'host_controls',
  actor: real ? 'gnm-real' : 'anime-code',
  requests: [],
  errors: [],
  poses: {},
  network: [],
  quiet: [],
  stageMs: {},
}
// Measure real time in Node, independent of the paused/advanced page clock.
// units.sh buffers TAP. Keep completed spans visible even if the child times out.
let last = started
function checkpoint(name) {
  const now = performance.now()
  const ms = Math.round(now - last)
  last = now
  capture.stageMs[name] = ms
  const line = `[motion-time] ${capture.actor} ${name} ${ms} ms (total ${Math.round(now - started)} ms)`
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + line + '\n')
}
const createPage = () =>
  browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: software ? 0.375 : local && real ? 1.5 : 1,
  })
let page = await createPage()
const click = (id) => page.click('#' + id)
const read = () => page.evaluate(() => window.__habitat.stage.motion)
const shot = async (name) => {
  if (!local) return
  // Use the browser compositor. WebGL invalidates the back buffer after a swap.
  await page.locator('#scene').screenshot({ path: join(out, name + '.png') })
}
const save = async (name) => {
  const m = await read()
  capture.poses[name] = { ...m, events: undefined }
  console.log(name, m.frame?.phase, m.posture?.pose, m.report?.gapsMm, m.report?.soleMm)
  await shot(name)
  return m
}
const settled = async () => {
  await page.waitForFunction(() => {
    const m = window.__habitat.stage.motion
    return !!m?.frame && !m.pending && !m.active && m.report?.epoch === m.frame.epoch
  })
}
const begin = async (key) => {
  const n = await page.evaluate(() => window.__habitat.stage.motion.events.at(-1)?.id)
  await click('motion-' + key)
  await page.waitForFunction((last) => window.__habitat.stage.motion.events.at(-1)?.id !== last, n)
  const m = await read()
  assert.ok(!m.events.at(-1).reason, JSON.stringify(m.events.at(-1)))
}
const doMove = async (key, name = key) => {
  await begin(key)
  await settled()
  return save(name)
}
const phase = (name) =>
  page.waitForFunction((name) => window.__habitat.stage.motion.frame?.phase === name, name)
const record = async (on) => {
  if (!local) return
  if (on === true)
    await page.evaluate((real) => {
      const stream = document.querySelector('#scene').captureStream(30)
      const recorder = new MediaRecorder(stream, {
        mimeType: 'video/webm;codecs=vp8',
        videoBitsPerSecond: real ? 12_000_000 : 6_800_000,
      })
      const chunks = []
      recorder.ondataavailable = (e) => chunks.push(e.data)
      window.stopRecording = () =>
        new Promise((done) => {
          recorder.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop())
            const reader = new FileReader()
            reader.onload = () => done(reader.result.split(',')[1])
            reader.readAsDataURL(new Blob(chunks))
          }
          recorder.stop()
        })
      recorder.start(1000)
    }, real)
  else
    await writeFile(
      join(out, on === 'stand' ? 'stand.webm' : 'performance.webm'),
      Buffer.from(await page.evaluate(() => window.stopRecording()), 'base64'),
    )
}
async function probe(key, start) {
  if (start)
    return page.evaluate(() => {
      const frames = []
      let next
      const frame = (t) => {
        const m = window.__habitat.stage.motion
        if (m.frame && m.report)
          frames.push({
            t,
            ...m.report,
            base: m.frame.base?.id,
            turn: m.frame.travel / m.frame.stride || 0,
            goal: m.frame.goal,
            u: m.frame.u,
            layers: m.frame.layers.length,
          })
        next = requestAnimationFrame(frame)
      }
      window.endSample = () => {
        cancelAnimationFrame(next)
        return frames
      }
      next = requestAnimationFrame(frame)
    })
  const samples = await page.evaluate(() => window.endSample())
  if (local) await writeFile(join(out, key + '.json'), JSON.stringify(samples))
  const mm = (a, b) => 1000 * Math.hypot(...a.map((x, i) => x - b[i]))
  const anchors = [new Map(), new Map()]
  let drift = 0,
    lockFrames = 0,
    wristStep = 0,
    maxSpeed = 0,
    kneeDrift = 0,
    cycleStep = 0,
    maxGap = 0
  let movingHands = 0
  const order = []
  for (const [i, v] of samples.entries()) {
    const prev = samples[i - 1]
    if (key === 'walk' && v.phase !== 'approach') continue
    if (key === 'swap' && v.stack) {
      const s = v.stack
      if (v.phase === 'release') assert.ok(s.upperW <= s.lowerW + 1e-6)
      if (v.phase === 'settle') assert.ok(s.lowerW >= s.upperW - 1e-6)
      if ((s.upperW > 0 && s.upperW < 1) || (s.lowerW > 0 && s.lowerW < 1)) movingHands++
      if (order.at(-1) !== v.phase) order.push(v.phase)
    }
    for (const j of [0, 1]) {
      if (key === 'walk' && v.support[j]) {
        // SwiftShader can skip the entire swing. Compare each lock against
        // the first sample of the *same* footfall, never the next footprint.
        const footfall = Math.floor(v.turn + (v.base === 'mesh-walk-female' ? 0.5 : 0) + j * 0.5)
        if (!anchors[j].has(footfall)) anchors[j].set(footfall, v.feet[j])
        drift = Math.max(drift, mm(v.feet[j], anchors[j].get(footfall)))
        assert.ok(Math.abs(v.soleMm[j]) <= 3)
        lockFrames++
      }
      if (
        prev &&
        prev.phase === 'approach' &&
        v.phase === 'approach' &&
        Math.floor(v.turn) !== Math.floor(prev.turn)
      )
        cycleStep = Math.max(cycleStep, mm(v.feet[j], prev.feet[j]))
      if (prev && v.t > prev.t) {
        const dx = mm(v.wrists[j], prev.wrists[j])
        wristStep = Math.max(wristStep, dx)
        maxSpeed = Math.max(maxSpeed, dx / (v.t - prev.t))
      }
      if (key === 'talk') {
        kneeDrift = Math.max(kneeDrift, mm(v.knees[j], samples[0].knees[j]))
        assert.equal(v.phase, 'seated')
      }
      maxGap = Math.max(maxGap, Math.abs(v.gapsMm[j] ?? 0))
    }
  }
  const result = {
    samples: samples.length,
    lockFrames,
    footfalls: anchors[0].size + anchors[1].size,
    stanceDriftMm: drift,
    cycleBoundaryFrameStepMm: cycleStep,
    maxWristFrameMm: wristStep,
    maxWristMps: maxSpeed,
    maxKneeDriftMm: kneeDrift,
    maxProxyGapMm: maxGap,
    movingHands,
    order,
  }
  console.log(key, JSON.stringify(result))
  if (key === 'walk' && lockFrames) assert.ok(drift < 0.1, JSON.stringify(result))
  if (key === 'talk') assert.ok(kneeDrift <= 5 && maxGap <= 5, JSON.stringify(result))
  if (key === 'swap' && local)
    assert.ok(order.includes('release') && order.includes('transfer') && order.includes('settle'))
  capture[key] = result
}
try {
  await instrumentGL(page)
  await instrumentLifetime(page)
  page.on('pageerror', (e) => capture.errors.push(e.message))
  page.on('request', (r) => {
    if (/\.fpm|\.vrma|motion-director|pose-clips|\/motion\//.test(r.url()))
      capture.requests.push(r.url().split('/').at(-1))
  })
  page.setDefaultTimeout(software ? 60_000 : 20_000)
  await page.goto(site.url + 'habitat.html?diagnostics#seaside-residence')
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await waitForHabitat(page)
  capture.bootMotion = [...capture.requests]
  assert.deepEqual(capture.bootMotion, [])
  checkpoint('boot')
  if (real) {
    await click('companion')
    await click('select-gnm-real')
    await page.waitForFunction(
      () => window.__habitat?.stage?.guide?.format === 'GNR1' && window.__habitat.stage.guide.ready,
    )
    await click('companion-close')
    await waitForHabitat(page)
    assert.equal(capture.requests.filter((x) => x.endsWith('.vrma')).length, 0)
  }
  await click('room-apps-open')
  await click('apps-motion')
  await page.waitForSelector('#motion-sit')
  if (local) {
    await page.screenshot({ path: join(out, 'controls.png') })
    await page.addStyleTag({
      content:
        '.studio-dock,#design-tools,#atelier,.room-tools,#tour,#home-shots,.tool-strip,#shape-open,#world-open,#apps-status,#studio-apps{opacity:0!important}',
    })
  }
  if (real) capture.before = await page.evaluate(() => window.__habitat.stage.guide.motionBinding)
  checkpoint('setup')
  await record(true)
  await probe('walk', true)
  await begin('sit')
  if (local) {
    await phase('approach')
    await page.waitForTimeout(750)
    await save('approach')
    await phase('descent')
    await page.waitForTimeout(1030)
    await save('descent')
  }
  await settled()
  await probe('walk', false)
  const closed = await save('closed')
  assert.equal(closed.posture.pose, 'closed')
  checkpoint('approach-sit')
  if (local || real) {
    await doMove('sideL')
    await doMove('anklesL')
  }
  const left = await doMove('crossL')
  assert.equal(left.posture.pose, 'crossL')
  assert.equal(left.report.stack.upperW, 1)
  checkpoint('seated-poses')
  await probe('talk', true)
  await begin('talk')
  if (local) {
    await page.waitForTimeout(1070)
    await save('conversation')
  }
  await settled()
  await probe('talk', false)
  assert.deepEqual((await read()).posture, left.posture)
  checkpoint('talk')
  await probe('swap', true)
  await begin('swap')
  if (local) {
    await phase('transfer')
    await page.waitForTimeout(1000)
    await save('changing')
  }
  await settled()
  await page.waitForFunction(() => {
    const { events, frame, posture, report } = window.__habitat.stage.motion
    const end = events.at(-1)
    return (
      end?.event === 'settled' &&
      end.id === frame?.requestId &&
      end.epoch === report?.epoch &&
      frame.phase === 'seated' &&
      frame.pose === 'crossR' &&
      posture?.pose === 'crossR'
    )
  })
  await probe('swap', false)
  const right = await save('crossR')
  assert.equal(right.posture.pose, 'crossR')
  checkpoint('swap')
  if (local) {
    await page.waitForTimeout(300)
    if (real) {
      // A continuous take including standing up. Restore the preceding
      // seated state with a real undo for the detail views and offline test.
      await begin('stand')
      await phase('rise')
      await page.waitForTimeout(700)
      await save('rise-live')
      await settled()
      await save('standing-live')
      await record(false)
      await click('apps-hide')
      await click('undo')
      await page.waitForFunction(() => window.__habitat.stage.motion?.posture?.pose === 'crossR')
      await settled()
      await click('room-apps-open')
      await click('apps-motion')
      await click('motion-full')
    } else await record(false)
  }
  for (const v of ['side', 'hands', 'feet', 'full']) {
    if (!local) break
    await click('motion-' + v)
    await page.waitForTimeout(160)
    await save('detail-' + v)
  }
  if (real) {
    capture.liveBinding = await page.evaluate(() => window.__habitat.stage.guide.motionBinding)
    assert.ok(capture.liveBinding.clips.includes('accad-walk-cycle'))
    assert.equal(capture.liveBinding.grip, false)
    assert.equal(capture.requests.filter((x) => x.endsWith('.fpm')).length, 0)
  }
  capture.quiet.push(await measureQuiet(page))
  checkpoint('quiet-online')
  // Software GL can skip the entire 840 ms release. Keep the clock pinned
  // through history restore too: resuming on cancellation floods SwiftShader
  // with virtual rAF draws before the browser can paint the export dialog.
  if (software) {
    const now = Date.now()
    await page.clock.install({ time: new Date(now) })
    await page.clock.pauseAt(new Date(now + 4000))
  }
  try {
    let interrupted
    const previous = await page.evaluate(() => {
      const id = window.__habitat.stage.motion.events.at(-1)?.id
      document.querySelector('#motion-swap').click()
      return id
    })
    for (let i = 0; i < 10 && !interrupted; i++) {
      if (software) await page.clock.fastForward(48)
      interrupted = await page.evaluate(
        async ({ previous, software }) => {
          if (!software) await new Promise(requestAnimationFrame)
          const { pending, frame, events, report } = window.__habitat.stage.motion
          if (
            pending &&
            pending !== previous &&
            frame?.requestId === pending &&
            frame.phase === 'release' &&
            report?.epoch === frame.epoch &&
            document.querySelector('#studio-apps').dataset.phase === 'idle'
          ) {
            document.querySelector('#motion-cancel').click()
            return pending
          }
          if (!pending && events.at(-1)?.id !== previous) throw Error('The release frame was missed')
        },
        { previous, software },
      )
    }
    assert.ok(interrupted, 'Stop must be pressed during release')
    if (software) await page.clock.fastForward(48)
    await page.waitForFunction((id) => {
      const m = window.__habitat.stage.motion,
        end = m.events.at(-1)
      return (
        end?.id === id &&
        end.event === 'cancelled' &&
        m.frame?.epoch === end.epoch &&
        m.frame.phase === 'seated' &&
        m.report?.epoch === end.epoch &&
        !m.active &&
        !m.pending
      )
    }, interrupted)
    const stopped = await read()
    assert.deepEqual(stopped.posture, right.posture)
    capture.cancelled = stopped.events.at(-1)
    assert.equal(capture.cancelled.reason, 'cancelled')
    checkpoint('cancel')
    await click('apps-hide')
    // History commits the document before the asynchronous seat restore paints.
    // Do not start the next operation on an old report or require an idle
    // demand-rendered scene to deliver another animation callback.
    let epoch = stopped.frame.epoch
    for (const [action, target] of [
      ['undo', left.posture],
      ['redo', right.posture],
    ]) {
      // Keep the deadline on Node's wall clock. Each enabled history control
      // receives exactly one click, never a retry.
      const revision = await page.evaluate(() => window.__habitat.revision)
      if (software) {
        await page.evaluate((id) => {
          const button = document.getElementById(id)
          if (!button || button.disabled || !button.getClientRects().length)
            throw Error('History control unavailable: ' + id)
          button.click()
        }, action)
      } else await click(action)
      const until = Date.now() + (software ? 60_000 : 20_000)
      for (;;) {
        // Restoring a seat also starts a room transition. A pose receipt alone
        // can leave dozens of virtual rAF draws ahead of the next native click.
        if (software) await page.clock.fastForward(300)
        const state = await page.evaluate(() => {
          const { stage, spec, revision } = window.__habitat
          const m = stage.motion
          return {
            revision,
            saved: spec.character.posture,
            posture: m?.posture,
            phase: m?.frame?.phase,
            pose: m?.frame?.pose,
            epoch: m?.frame?.epoch,
            rendered: m?.report?.epoch,
            settled: !stage.animated && !stage.metrics.queued,
            active: m?.active,
            pending: m?.pending,
          }
        })
        const matches = (p) =>
          p?.pose === target.pose && p.seat === target.seat && p.hands === target.hands
        if (
          state.revision !== revision &&
          matches(state.saved) &&
          matches(state.posture) &&
          !state.active &&
          !state.pending &&
          state.phase === 'seated' &&
          state.pose === target.pose &&
          state.epoch > epoch &&
          state.rendered === state.epoch &&
          (!software || state.settled)
        ) {
          epoch = state.epoch
          console.log(action, 'restored', state.pose, 'epoch', epoch)
          checkpoint(action)
          break
        }
        if (Date.now() >= until) throw Error(action + ' did not settle: ' + JSON.stringify(state))
        if (!software) await new Promise((resolve) => setTimeout(resolve, 80))
      }
    }
    capture.undoRedo = true
  } finally {
    if (software) await page.clock.resume()
  }
  const file = join(out, 'Forma-Studio.html')
  await click('export')
  // Check native actionability before starting the download timeout. A trial
  // dispatches no click; arm the listener before the single real activation.
  const share = page.locator('#sheet[open] #share-download:enabled')
  await share.click({ trial: true })
  checkpoint('export-ready')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    share.click().then(() => checkpoint('export-click')),
  ])
  await download.saveAs(file)
  capture.bytes = (await stat(file)).size
  assert.ok(capture.bytes > 0, 'Empty portable HTML download')
  console.log('Saved HTML', capture.bytes)
  checkpoint('export')
  // Reopen in a fresh, disconnected recipient profile. No author clock,
  // cache, session, service worker or pending operation may carry across.
  await page.close()
  page = await createPage()
  page.setDefaultTimeout(software ? 60_000 : 20_000)
  await instrumentGL(page)
  await instrumentLifetime(page)
  page.on('pageerror', (e) => capture.errors.push(e.message))
  const offline = []
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) offline.push(r.url())
  })
  await page.context().setOffline(true)
  await page.goto(pathToFileURL(file).href + '?diagnostics')
  // A fresh file:// context compiles the scene and actor programs again before
  // the first pose can be painted. The saved specification alone isn't a frame.
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await page.waitForFunction(() => {
    const m = window.__habitat?.stage?.motion
    return (
      m?.frame?.phase === 'seated' &&
      m.frame.pose === 'crossR' &&
      !m.pending &&
      !m.active &&
      m.report?.epoch === m.frame.epoch
    )
  })
  const reopened = await save('reopened')
  assert.deepEqual(reopened.posture, right.posture)
  checkpoint('reopen-offline')
  // Count built-in and independently registered clips separately. Both
  // the clip and its credit must survive a trip through the real exporter.
  const manifest = await page.evaluate(() => {
    const keys = Object.keys(JSON.parse(document.getElementById('forma-world-resources').textContent))
    const addons = window.__habitat.plugins
      .filter((p) => p.enabled && p.id.startsWith('motion-') && p.id !== 'motion-poise')
      .flatMap((p) => p.extensions.flatMap((e) => e.resources ?? []))
      .filter((p) => p.startsWith('/plugins/motion-packs/'))
    return {
      files: keys.filter((k) => k.startsWith('/plugins/motion-packs/')).sort(),
      expected: addons.sort(),
    }
  })
  assert.deepEqual(manifest.files, manifest.expected)
  capture.communityAssets = manifest.files
  if (real) {
    assert.equal(await page.evaluate(() => window.__habitat.stage.guide.format), 'GNR1')
    assert.ok(
      await page.evaluate(() => {
        const files = JSON.parse(document.getElementById('forma-world-resources').textContent)
        const keys = Object.keys(files)
        return (
          keys.filter((k) => k.startsWith('/plugins/motion-poise/standard/') && k.endsWith('.vrma'))
            .length === 12 &&
          !keys.some((k) => k.endsWith('.fpm')) &&
          keys.includes('/plugins/motion-poise/NOTICE.txt')
        )
      }),
    )
  }
  await click('room-apps-open')
  await click('apps-motion')
  await page.waitForSelector('#motion-stand')
  if (local) {
    await page.addStyleTag({
      content:
        '.studio-dock,#design-tools,#atelier,.room-tools,#tour,#home-shots,.tool-strip,#shape-open,#world-open,#apps-status,#studio-apps{opacity:0!important}',
    })
    await record(true)
  }
  await begin('stand')
  if (local) {
    await phase('rise')
    await page.waitForTimeout(640)
    await save('rising')
  }
  await settled()
  assert.equal((await save('standing')).frame.phase, 'standing')
  if (local) await record('stand')
  checkpoint('stand')
  await page.selectOption('#motion-seat', 'bay-chair')
  const other = await doMove('sit', 'other-seat')
  assert.notEqual(other.frame.seat.originWorldM[1], left.frame.seat.originWorldM[1])
  assert.notDeepEqual(other.frame.seat.front, left.frame.seat.front)
  await doMove('stand', 'other-standing')
  checkpoint('second-seat')
  if (!real) {
    await click('apps-devices')
    // Two separate C1 transactions. Wait for each invocation receipt, including
    // radio shutdown, before lending the actor to the next device. Under software
    // GL advance the recipient clock in bounded steps so shader compilation cannot
    // exhaust the 12.8 s reach window. The original fingertip gate still applies.
    await page.waitForSelector('#apps-play')
    checkpoint('devices-open')
    if (software) {
      const now = Date.now()
      await page.clock.install({ time: new Date(now) })
      await page.clock.pauseAt(new Date(now + 4000))
    }
    // A 300 ms clock jump submits a frame without waiting for SwiftShader
    // to draw it. Limit outstanding work even on a two-core runner, so that
    // the last action doesn't inherit the whole walk's GPU backlog.
    let pendingFrames = 0
    async function drain() {
      if (!pendingFrames) return
      const fence = await page.evaluateHandle(() => {
        const gl = document.querySelector('#scene').getContext('webgl2')
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        if (!sync) throw Error('Cannot fence device frames')
        gl.flush()
        return { gl, sync }
      })
      try {
        await page.waitForFunction(
          ({ gl, sync }) => {
            const result = gl.clientWaitSync(sync, 0, 0)
            if (result === gl.WAIT_FAILED) throw Error('Device frame fence failed')
            return result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED
          },
          fence,
          { polling: 50 },
        )
        pendingFrames = 0
      } finally {
        await fence.evaluate(({ gl, sync }) => gl.deleteSync(sync))
        await fence.dispose()
      }
    }
    async function step() {
      await page.clock.fastForward(300)
      if (++pendingFrames === 6) await drain()
    }
    try {
      for (const id of ['play', 'off', 'browse']) {
        const before = await page.evaluate(() => window.__habitat.roomApps.log.length)
        await page.locator('#apps-' + id).click({ force: software })
        const accepted = ({ before, id }) => {
          const { log, device, observation } = window.__habitat.roomApps
          if (document.querySelector('#studio-apps').dataset.phase !== 'idle') return false
          const receipt = log
            .slice(before)
            .find((l) => l.tool === (id === 'browse' ? 'desktop.browser' : 'desktop.radio'))
          if (!receipt) return false
          if (id === 'off') return !device.on
          return observation?.contact && (id === 'play' ? device.on : observation.device === 'browser')
        }
        if (software) {
          for (let i = 0; i < 50; i++) {
            await step()
            if (await page.evaluate(accepted, { before, id })) break
          }
          assert.ok(await page.evaluate(accepted, { before, id }), 'Unacknowledged device action ' + id)
        } else await page.waitForFunction(accepted, { before, id })
        checkpoint('device-' + id)
      }
      // A contact receipt precedes the 1.5 s release timer and the walk back.
      // Resuming here would queue a full-rate burst of SwiftShader draws ahead
      // of the browser frames Playwright needs to check the real close button.
      if (software) {
        const returned = () => {
          const { workTask, animated, metrics } = window.__habitat.stage
          return workTask === null && !animated && !metrics.queued
        }
        for (let i = 0; i < 50 && !(await page.evaluate(returned)); i++) await step()
        assert.ok(await page.evaluate(returned), 'Actor did not return after device contact')
        checkpoint('device-return')
        await drain()
        checkpoint('device-drained')
      }
      capture.deviceActions = await page.evaluate(() =>
        window.__habitat.roomApps.log.map((l) => l.tool),
      )
      // Closing the device panel queues a final shadow update. Keep the
      // page clock paused until the normal click and its acknowledgement
      // complete. Then paint that update before resuming real-time checks.
      await click('apps-close')
      assert.ok(
        await page.evaluate(
          () =>
            !document.getElementById('studio-apps') &&
            document.getElementById('room-apps-open')?.getAttribute('aria-expanded') === 'false' &&
            !window.__habitat.roomApps,
        ),
        'Device panel did not hand back control',
      )
      checkpoint('apps-close')
      if (software) {
        await step()
        await drain()
      }
    } finally {
      if (software) await page.clock.resume()
    }
  } else {
    await click('apps-close')
    checkpoint('apps-close')
  }
  capture.quiet.push(await measureQuiet(page))
  capture.network = offline
  assert.deepEqual(offline, [])
  assert.deepEqual(capture.errors, [])
  capture.handlesAfterDisposal = await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return { ...window.liveGL }
  })
  assert.equal(Object.keys(capture.handlesAfterDisposal).length, 10)
  assert.ok(
    Object.values(capture.handlesAfterDisposal).every((v) => v === 0),
    JSON.stringify(capture.handlesAfterDisposal),
  )
  console.log('Done', JSON.stringify(capture.quiet))
  checkpoint('quiet-dispose')
} catch (e) {
  console.error(
    e,
    await page.evaluate(() => [
      document.querySelector('#apps-status')?.textContent,
      {
        shareOpen: document.querySelector('#sheet')?.open,
        downloadDisabled: document.querySelector('#share-download')?.disabled,
        packing: document.querySelector('#export')?.hasAttribute('aria-busy'),
        issue: document.querySelector('#sheet[open] [role=alert], #feedback.issue')?.textContent,
      },
      window.__habitat?.stage?.motion?.events?.slice(-2),
      window.__habitat?.spec.character.posture,
      window.__habitat?.stage?.motion?.frame,
      window.__habitat?.stage?.motion?.report?.epoch,
      window.__habitat?.roomApps?.observation,
    ]),
  )
  // A failing renderer must not mask the first failure with a second timeout.
  await page
    .screenshot({ path: join(out, 'problem.png'), timeout: 3000 })
    .catch((cause) => console.warn('Diagnostic screenshot unavailable:', cause.message.slice(0, 160)))
  process.exitCode = 1
} finally {
  await writeFile(join(out, 'host.json'), JSON.stringify(capture, null, 2))
  await browser.close()
  await site.close()
}
