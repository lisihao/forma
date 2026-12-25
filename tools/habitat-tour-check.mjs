/** Exercise only production controls and real wall-clock time, including file://.
 * No timeline API, synthetic clock, alternate content, or injected model result. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preview } from 'vite'
import { chromium } from 'playwright-core'
import { waitForHabitat as ready, measureQuiet } from './habitat-gpu-check.mjs'
import { openPlayer, state, capture, out, hash } from './habitat-phase4-browser.mjs'

const directory = process.argv[2]
const server = directory
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const report = { time: new Date().toISOString(), chrome: browser.version(), runs: [] }
const cue = async (p, name) => {
  await p.waitForFunction(
    (s) => window.__habitat.tour.cue === s || window.__habitat.tour.phase === 'interrupted',
    name,
    { polling: 80, timeout: 15000 },
  )
  const current = await state(p)
  assert.equal(current.tour.cue, name, JSON.stringify(current.tour))
  assert.notEqual(current.tour.phase, 'interrupted', await p.innerText('#feedback'))
  return current
}
async function interrupted(r) {
  const { page: p, click, mobile } = r
  const s = await state(p)
  const focused = s.spec.ledger.find((e) => e.id === s.spec.portals[0].ledgerId)
  // Seed a real edit in the caller. Exit must restore its exact session and undo stack.
  const box = await p.locator('#scene').boundingBox()
  const at = s.stage.coords['entry/' + focused.id]
  await (mobile
    ? p.touchscreen.tap(box.x + at.x, box.y + at.y)
    : p.mouse.click(box.x + at.x, box.y + at.y))
  await ready(p)
  const before = await state(p)
  assert.notEqual(before.facts.spent, s.facts.spent)
  await click('#tour')
  assert.equal((await cue(p, 'table')).mode, 'table')
  await cue(p, 'enter')
  await p.waitForTimeout(750)
  const canvas = await p.locator('#scene').boundingBox()
  const point = [canvas.x + canvas.width * 0.61, canvas.y + canvas.height * 0.26]
  const started = await state(p)
  if (mobile) await p.touchscreen.tap(...point)
  else {
    await p.mouse.move(...point)
    await p.mouse.down()
    assert.equal((await state(p)).tour.phase, 'interrupted')
    await p.mouse.move(point[0] + 68, point[1], { steps: 8 })
    await p.mouse.up()
  }
  const stopped = await state(p)
  assert.equal(stopped.tour.phase, 'interrupted')
  if (!mobile)
    assert.ok(
      Math.abs(stopped.stage.yaw - started.stage.yaw) > 0.22,
      'first drag must already belong to the user',
    )
  await ready(p)
  await p.waitForTimeout(3500)
  const later = await state(p)
  assert.deepEqual(later.tour, stopped.tour)
  assert.equal(later.stage.yaw, stopped.stage.yaw)
  assert.deepEqual(later.workspace, stopped.workspace)
  const edit = later.stage.coords['task/edit']
  assert.ok(edit.visible)
  await (mobile
    ? p.touchscreen.tap(canvas.x + edit.x, canvas.y + edit.y)
    : p.mouse.click(canvas.x + edit.x, canvas.y + edit.y))
  assert.equal((await state(p)).facts.pending, 3)
  await click('#undo')
  assert.deepEqual((await state(p)).workspace, later.workspace)
  await click('#tour-replay')
  await cue(p, 'table')
  await p.keyboard.press('ArrowLeft')
  assert.equal((await state(p)).tour.phase, 'interrupted')
  await click('#tour-exit')
  await ready(p)
  const restored = await state(p)
  assert.equal(restored.tour.phase, 'idle')
  assert.equal(restored.domain, before.domain)
  assert.deepEqual(restored.workspace, before.workspace)
  assert.deepEqual(restored.archive, before.archive)
  assert.equal(restored.revision, before.revision)
  assert.equal(restored.audio.scene.enabled, before.audio.scene.enabled)
  await click('#undo')
  await ready(p)
  assert.deepEqual((await state(p)).archive, s.archive)
  return {
    input: mobile ? 'touch' : 'mouse drag',
    cue: stopped.tour.cue,
    atMs: stopped.tour.elapsed,
    editedAndUndone: true,
    replayKeyboardTakeover: true,
    restoredOriginalUndo: true,
  }
}
async function walkthrough(r, prefix) {
  const { page: p, click } = r
  const record = { cues: [] }
  const observe = async (name, delay = 0) => {
    const s = await cue(p, name)
    record.cues.push({
      cue: name,
      ms: s.tour.elapsed,
      spent: s.facts.spent,
      pending: s.facts.pending,
      weather: s.environment.weather,
      skin: s.stage.skin,
      camera: s.stage.metrics.camera,
    })
    if (delay) await p.waitForTimeout(delay)
    if (
      [
        'table',
        'window',
        'proof',
        'harvest',
        'doors',
        'carry',
        'mix',
        'studio',
        'source',
        'idle',
      ].includes(name)
    )
      await capture(p, prefix + 'tour-' + name)
    return delay ? state(p) : s
  }
  const base = await state(p)
  // A returning developer may have left the inspector on its plugin tab.
  await click('#inspect')
  await click('#plugins')
  assert.ok(await p.isVisible('#plugin-list'))
  await click('#hide')
  await click('#tour')
  const table = await observe('table', 400)
  assert.equal(table.mode, 'table')
  assert.equal(table.spec.meta.id, 'personal-study')
  assert.equal(table.facts.spent, 11400)
  const room = await observe('enter', 650)
  assert.equal(room.mode, 'space')
  assert.equal(room.stage.skin, 'jiangnan-study')
  assert.equal(room.audio.contextState, 'running')
  assert.equal(room.audio.scene.rain, 1)
  assert.deepEqual(Object.values(room.audio.sampleSources), ['recording', 'recording', 'recording'])
  await observe('balance')
  const sweep = await observe('window', 600)
  await p.waitForFunction(
    () => {
      const { stage, tour } = window.__habitat
      return tour.cue === 'window' && Math.abs(stage.metrics.ae.target - stage.metrics.ae.ev) > 0.01
    },
    null,
    { polling: 30, timeout: 3000 },
  )
  record.sweep = (await state(p)).stage.metrics.ae
  const clean = await observe('clean', 180)
  assert.equal(clean.stage.metrics.camera, 'clean')
  const real = await observe('real', 350)
  assert.equal(real.stage.metrics.camera, 'handheld-real')
  assert.equal(clean.stage.yaw, real.stage.yaw)
  assert.notEqual(sweep.stage.elevation, room.stage.elevation)
  await observe('wide')
  await observe('law')
  assert.equal(await p.inputValue('#channel'), 'rules')
  const proof = await observe('proof', 450)
  assert.equal(proof.status, 'preview')
  assert.equal(proof.bill.calls, 0)
  record.proof = await p.locator('#proof .cases > div').allInnerTexts()
  assert.deepEqual(
    record.proof.map((s) => s.replace(/\s+/g, '')),
    ['¥2,700不触发', '¥3,000不触发', '¥3,300触发'],
  )
  const accepted = await observe('accept')
  assert.equal(accepted.status, 'idle')
  assert.equal(accepted.spec.envBindings.length, table.spec.envBindings.length + 2)
  await observe('remove', 1250)
  const sun = await observe('harvest', 2500)
  assert.equal(sun.facts.spent, 4600)
  assert.equal(sun.stage.frame.weather, 1)
  assert.equal(sun.stage.frame.fruitCount, 1)
  assert.equal(sun.audio.scene.birds, 1)
  assert.equal(sun.audio.scene.rain, 0)
  assert.ok(room.stage.tilt < 0 && sun.stage.tilt > 0)
  await observe('return')
  const doors = await observe('doors', 1400)
  assert.deepEqual(
    doors.stage.portals.panes.map((v) => v.frame.weather),
    [0, 1],
  )
  const orbit = await observe('orbit', 2400)
  assert.ok(Math.abs(orbit.stage.yaw - doors.stage.yaw) > 0.17)
  assert.equal(doors.stage.metrics.shadowUpdates, orbit.stage.metrics.shadowUpdates)
  await observe('align')
  const book = await observe('book', 650)
  assert.deepEqual(
    book.futures.map((f) => f.pending),
    [4, 3],
  )
  const carry = await observe('carry', 850)
  assert.deepEqual(carry.reality, sun.archive)
  const hybrid = await observe('mix', 1250)
  assert.deepEqual(hybrid.reality, sun.archive)
  assert.equal(hybrid.facts.spent, 11400)
  assert.equal(hybrid.facts.pending, 3)
  assert.equal(hybrid.stage.frame.weather, 0)
  assert.equal(await p.innerText('#choice-1 strong'), 'C')
  const live = await observe('adopt', 1100)
  assert.deepEqual(live.archive, hybrid.archive)
  assert.equal(live.revision, sun.revision + 1)
  assert.equal(live.stage.portals, undefined)
  const undo = await observe('undo', 1300)
  assert.deepEqual(undo.workspace, sun.workspace)
  assert.deepEqual(undo.archive, sun.archive)
  const modern = await observe('studio', 1400)
  assert.equal(modern.stage.skin, 'modern-studio')
  assert.deepEqual(modern.workspace, undo.workspace)
  const sprint = await observe('sprint', 900)
  assert.equal(sprint.spec.meta.id, 'sprint-board')
  assert.equal(sprint.facts.spent, 25)
  await observe('inspect')
  await p.waitForFunction(() => document.querySelector('#idle').textContent === '0', null, {
    polling: 150,
  })
  await observe('source', 1000)
  assert.ok(await p.isVisible('#source'))
  const src = await p.inputValue('#source')
  assert.deepEqual(JSON.parse(src), sprint.spec)
  record.sourceLines = src.split('\n').length
  assert.equal(record.sourceLines, 40)
  if (!r.mobile) {
    const fits = await p
      .locator('#source')
      .evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1 &&
          el.getBoundingClientRect().bottom <=
            document.querySelector('#tour-strip').getBoundingClientRect().top,
      )
    assert.ok(fits, 'The full declaration must fit in the filmed desktop inspector')
  }
  await observe('idle', 700)
  assert.equal(await p.innerText('#idle'), '0')
  record.quiet = await measureQuiet(p)
  const end = await observe('end')
  assert.equal(end.tour.phase, 'finished')
  assert.ok(end.tour.elapsed >= 60000 && end.tour.elapsed <= 90000)
  assert.equal(end.bill.calls, 0)
  record.durationMs = end.tour.elapsed
  record.bill = end.bill
  await click('#tour-exit')
  await ready(p)
  const restored = await state(p)
  assert.deepEqual(restored.workspace, base.workspace)
  assert.deepEqual(restored.archive, base.archive)
  assert.equal(restored.stage.skin, base.stage.skin)
  return record
}
async function run(mobile, file) {
  const name = file ?? 'production'
  const url = file
    ? join(directory, file + '.html')
    : 'http://127.0.0.1:' + server.httpServer.address().port + '/habitat.html'
  const r = await openPlayer(browser, url, mobile)
  const entry = {
    source: name,
    mobile,
    counts: r.counts,
    sha256: await hash(file ? url : 'dist/habitat.html'),
  }
  try {
    await r.load()
    entry.takeover = await interrupted(r)
    console.log('✓', name, entry.takeover)
    entry.tour = await walkthrough(r, (mobile ? 'phone-' : '') + (file ? file + '-' : ''))
    report.runs.push(entry)
    console.log('✓', name, mobile ? 'mobile' : 'desktop', entry.tour.durationMs, 'ms', entry.counts)
  } catch (error) {
    await r.page.screenshot({ path: join(out, 'failure-tour.jpg') }).catch(() => {})
    throw error
  } finally {
    await r.finish()
  }
}
try {
  for (const mobile of [false, true])
    for (const file of directory ? ['With-Rule', 'Sprint-Board'] : [undefined]) await run(mobile, file)
  await writeFile(
    join(out, directory ? 'tour-offline.json' : 'tour.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
} finally {
  await browser.close()
  await server?.close()
}
