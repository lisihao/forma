/** Exercise real controls on built Pages and in two disconnected Chrome profiles. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const ci = process.argv.includes('--ci')
const output = resolve(
  ci ? 'test-results/world-companion' : 'deliverables/Habitat-Q4E4-CompanionLiving',
)
await mkdir('test-results', { recursive: true })
const dir = await mkdtemp(resolve('test-results/world-companion-'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const report = {
  started: new Date().toISOString(),
  headAtRun: git('rev-parse', 'HEAD'),
  changes: git('status', '--porcelain', '--', 'src', 'plugins', 'tools', 'tests'),
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  pages: {},
  quiet: {},
  checks: {},
  photos: {},
  files: {},
  errors: [],
}
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
report.chrome = browser.version()
const logs = new WeakMap()
const zero = { calls: 0, input: 0, output: 0, unknown: 0 }
const bookEdge = {
  type: 'entity_state_changed',
  target: 'desk_book',
  field: 'open',
  to: true,
  actor: 'userAvatar',
}
const privateFields =
  /private-room-sentinel|private-credential-sentinel|private-model-sentinel|sharedMemory|pausedGoal|routineMemory|"earned"|"apiKey"|"wardrobe"|"outfit"/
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
  const log = (report.pages[name] = { offline, viewport, mobile, http: 0, actionHttp: 0, errors: 0 })
  logs.set(p, log)
  const issue = (msg) => {
    log.errors++
    report.errors.push(name + ' ' + String(msg).slice(0, 400))
  }
  context.on('request', (req) => {
    if (!/^https?:/.test(req.url())) return
    log.http++
    if (log.mounts) log.mounts.push(new URL(req.url()).pathname)
    if (log.actions) log.actionHttp++
    if (offline || log.actions || !req.url().startsWith(site.url)) issue('Unexpected HTTP ' + req.url())
  })
  await context.route(/^https?:/, (route) =>
    offline || !route.request().url().startsWith(site.url) ? route.abort() : route.continue(),
  )
  p.on('websocket', (ws) => issue('WebSocket ' + ws.url()))
  p.on('pageerror', (e) => issue(e.message))
  p.on('crash', () => issue('page crash'))
  p.on('response', (r) => {
    if (r.status() >= 400) issue(r.status() + ' ' + r.url())
  })
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(VALUE|ENUM|OPERATION)|context lost/i.test(m.text()))
      issue(m.text())
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    const scenes = new Set()
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
      if (detail.isScene) scenes.add(new WeakRef(detail))
    })
    window.liveCups = () => {
      const cups = []
      for (const scene of scenes)
        scene.deref()?.traverse((node) => {
          if (node.name === 'desk_cup')
            cups.push({ uuid: node.uuid, position: node.position.toArray() })
        })
      return cups
    }
  })
  if (!offline)
    await p.addInitScript(() => {
      // Capture the clipboard boundary without touching the machine's clipboard.
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copiedIR = text
          },
        },
      })
      localStorage.setItem(
        'forma.home.private.v1/co-built-home/traveller/lan',
        JSON.stringify({ version: 1, earned: [], sharedMemory: 'private-room-sentinel' }),
      )
    })
  await p.goto(url)
  await ready(p)
  const first = await read(p)
  assert.equal(first.home.skills.count, 0)
  assert.equal(first.home.routine.phase, 'idle')
  assert.equal(first.home.control, 'user')
  assert.equal(first.home.aiCompanion.appearance, 'anime-code')
  assert.notEqual(first.home.aiCompanion.id, first.home.userAvatar.id)
  assert.notDeepEqual(first.home.aiCompanion.stance.origin, first.home.userAvatar.stance.origin)
  console.log(name, url.startsWith('file:') ? 'file://' : 'Pages', viewport, 'ready')
  return p
}
async function ready(p) {
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
}
function sample({ phase, pauseGoal, inline }) {
  const { home, spec, revision, stage, bill, pluginErrors, status } = window.__habitat
  if (phase && home.routine.phase !== phase) {
    if (home.routine.phase === 'finished')
      throw Error('Already finished while waiting for ' + phase + ': ' + home.routine.reason)
    return false
  }
  if (pauseGoal && home.routine.goal !== pauseGoal) throw Error('Unexpected active goal')
  if (pauseGoal === 'close_book' && !(stage.guide.point > 0.1)) return false
  const observation = {
    home,
    revision,
    status,
    bill,
    pluginErrors,
    room: spec.widgets.find((w) => w.id === 'home_console').config.entities,
    outfit: spec.character.appearance?.outfit,
    cups: window.liveCups(),
    props: stage.outdoor.entities,
    practical: stage.outdoor.practical,
    cue: stage.metrics.presence,
    point: stage.guide.point,
  }
  if (pauseGoal) {
    const button = document.querySelector('#routine-control[data-command="pause"]:enabled')
    if (!button?.checkVisibility()) throw Error('Pause is not available during the action')
    const r = button.getBoundingClientRect()
    if (!button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      throw Error('Pause is obscured')
    // SwiftShader can spend the whole action window flushing GL and waiting for
    // two stable frames. Activate the visible pause control in this browser task,
    // before a delayed click could start a different chore on the same button.
    if (inline) button.click()
  }
  const gl = document.querySelector('#scene').getContext('webgl2')
  return { ...observation, glError: gl.getError() }
}
async function read(p, phase, pauseGoal) {
  const options = { phase, pauseGoal, inline: ci }
  let s
  if (phase) {
    const handle = await p.waitForFunction(sample, options, { polling: 45 })
    try {
      s = await handle.jsonValue()
    } finally {
      await handle.dispose()
    }
  } else s = await p.evaluate(sample, options)
  assert.equal(s.glError, 0)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.bill, zero)
  assert.deepEqual(s.home.intentBill, zero)
  const log = logs.get(p)
  log.bill = s.bill
  log.intentBill = s.home.intentBill
  assert.equal(s.cups.length, 1, 'exactly one live Three.js cup')
  assert.deepEqual(s.cups[0].position, s.props.cup)
  for (const trace of s.home.skills.traces)
    for (const key of ['calls', 'requests', 'inputTokens', 'outputTokens']) assert.equal(trace[key], 0)
  return s
}
async function settled(p) {
  await waitForHabitat(p)
  return read(p)
}
async function quiet(p, name) {
  const result = await measureQuiet(p)
  assert.ok(result.ms >= 1100, JSON.stringify(result))
  report.quiet[name] = result
}
async function shot(p, name) {
  const bytes = await p.screenshot({ path: join(dir, name + '.png'), scale: 'css' })
  report.photos[name] = { bytes: bytes.length, sha256: sha(bytes) }
}
async function press(p, selector) {
  const button = p.locator(selector)
  if (logs.get(p).mobile) await button.tap()
  else await button.click()
}
async function pauseAction(p, goal) {
  const acting = await read(p, 'acting', goal)
  if (!ci) {
    if (goal === 'close_book') {
      await p.waitForTimeout(440)
      await shot(p, 'book-gesture')
    }
    await press(p, '#routine-control[data-command="pause"]')
  }
  return acting
}
async function targets(p, name, root = 'body') {
  const checks = await p.locator(root).evaluate((parent) => {
    const rows = []
    for (const el of parent.querySelectorAll(
      'a[href], button, input:not([type=hidden]), select, textarea, summary',
    )) {
      if (
        !el.checkVisibility() ||
        !el.getClientRects().length ||
        getComputedStyle(el).visibility === 'hidden' ||
        el.closest('[inert]')
      )
        continue
      if (parent !== document.body) el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      rows.push({
        name: el.id || el.getAttribute('aria-label') || el.textContent.slice(0, 25),
        width: r.width,
        height: r.height,
        visible:
          el.contains(hit) &&
          r.left >= 0 &&
          r.right <= innerWidth + 1 &&
          r.top >= 0 &&
          r.bottom <= innerHeight + 1,
      })
    }
    return {
      rows,
      viewport: [innerWidth, innerHeight],
      overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
    }
  })
  assert.deepEqual(checks.viewport, [390, 844])
  assert.ok(checks.rows.length > 0 && checks.overflow <= 1)
  assert.deepEqual(
    checks.rows.filter((r) => r.width < 44 || r.height < 44 || !r.visible),
    [],
    name,
  )
  report.checks[name] = checks
}
async function query(p, id, action) {
  await press(p, '#world-query-open')
  await p.fill('#world-query-search', id)
  await p.waitForFunction((id) => window.__habitat.home.query?.selected === id, id, { polling: 60 })
  const control = '#wq-' + action
  if (action !== 'approach' && (await p.locator(control).isDisabled())) await press(p, '#wq-approach')
  const before = await read(p)
  await press(p, control)
  await press(p, '#world-query-close')
  const after = await settled(p)
  assert.equal(after.revision, before.revision + 1, 'one history entry including any derived effects')
  assert.equal(after.cups[0].uuid, before.cups[0].uuid)
  return { before, after }
}
async function time(p, value) {
  const before = await read(p)
  await press(p, '[data-time="' + value + '"]')
  const after = await settled(p)
  assert.equal(after.home.time, value)
  assert.deepEqual(after.room, before.room)
  noRule(before, after)
  return after
}
function noRule(a, b) {
  assert.deepEqual(b.home.skills, a.home.skills)
  assert.equal(b.practical, a.practical)
}
async function history(p, mode) {
  const before = await read(p)
  await press(p, '#' + mode)
  const after = await settled(p)
  assert.equal(after.revision, before.revision + 1)
  assert.deepEqual(after.home.skills, before.home.skills)
  return after
}
async function switchTo(p, id) {
  await press(p, '#choose-domain')
  await press(p, '[data-world="' + id + '"]')
  await p.waitForFunction((id) => window.__habitat.spec.meta.id === id, id, { polling: 100 })
  if (id === 'co-built-home') await ready(p)
  else await waitForHabitat(p)
  return p.evaluate(() => ({ ...window.liveGL }))
}
function released(s, goal) {
  assert.equal(s.home.control, 'user')
  assert.equal(s.home.routine.pausedGoal, goal)
  assert.equal(s.home.aiCompanion.goal, null)
  assert.equal(s.home.aiCompanion.target, null)
  assert.equal(s.home.aiCompanion.held, null)
  assert.equal(s.home.userAvatar.held, null)
  assert.equal(s.status, 'idle')
  assert.ok(!s.cue?.id?.startsWith('living/'))
}
async function interrupt(p, text) {
  const before = await read(p)
  await press(p, '#routine-control')
  const start = await read(p, 'approaching')
  assert.equal(start.home.control, 'autonomous')
  assert.equal(start.home.aiCompanion.target, 'desk_book')
  assert.equal(start.home.aiCompanion.goal, 'close_book')
  assert.equal(start.cue.intent, 'look')
  assert.deepEqual(start.cue.target, start.props.book)
  if (text) {
    if (ci) {
      await p.evaluate((value) => {
        const open = document.querySelector('#intent-open')
        if (!open || open.hidden || open.disabled) throw Error('Intent drawer unavailable')
        open.click()
        const input = document.querySelector('#intent-prompt')
        if (!input) throw Error('Intent prompt unavailable')
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      }, text)
    } else {
      await press(p, '#intent-open')
      await p.fill('#intent-prompt', text)
      await p.locator('#intent-prompt').press('Enter')
    }
  } else {
    const hand = await pauseAction(p, 'close_book')
    assert.ok(hand.point > 0.1)
    assert.equal(hand.cue.intent, 'point')
    assert.deepEqual(hand.cue.target, hand.props.book)
    assert.deepEqual(hand.home.routine.steps, ['approach'])
    assert.deepEqual(hand.home.userAvatar.stance, before.home.userAvatar.stance)
    report.checks.gesture = { cue: hand.cue, point: hand.point, routine: hand.home.routine }
  }
  const paused = await read(p, 'paused')
  released(paused, 'close_book')
  assert.equal(paused.revision, before.revision)
  assert.deepEqual(paused.room, before.room)
  assert.deepEqual(paused.home.skills, before.home.skills)
  return paused
}

async function ferry(p, mobile = false) {
  const before = await read(p)
  const { userAvatar, aiCompanion, routine } = before.home
  assert.equal(routine.phase, 'paused')
  await press(p, '#home-play')
  await press(p, '[data-ferry=action]')
  const guided = await read(p)
  assert.equal(guided.home.control, 'companion-guided')
  assert.equal(guided.home.aiCompanion.goal, 'guide')
  assert.equal(guided.home.userAvatar.id, userAvatar.id)
  assert.equal(guided.home.aiCompanion.id, aiCompanion.id)
  assert.equal(guided.home.game.mode, 'companion-guided')
  assert.equal(guided.home.userAvatar.stance.at, 'boat')
  assert.equal(guided.home.aiCompanion.stance.at, 'beacon')
  assert.equal(await p.locator('[data-ferry-lane].is-guided').count(), 1)
  if (mobile) await targets(p, 'ferryTouch', '#home-game')
  else {
    await p.waitForTimeout(350)
    await shot(p, 'ferry-guide')
  }
  await press(p, '[data-ferry=guide]')
  assert.equal((await read(p)).home.control, 'user')
  assert.equal(await p.locator('[data-ferry-lane].is-guided').count(), 0)
  await press(p, '[data-ferry=guide]')
  await p.waitForFunction(
    () => {
      const g = window.__habitat?.home?.game
      if (!g || g.phase !== 'playing' || g.caught) return false
      const remaining = g.startedAt + (g.round + 1) * 2000 - performance.now()
      return remaining >= 700 && !!document.querySelector('[data-ferry-lane].is-guided')
    },
    null,
    { polling: 40 },
  )
  await press(p, '[data-ferry-lane].is-guided')
  const caught = await read(p)
  assert.ok(caught.home.game.score > 0, 'the player caught a star following the visible guide')
  await press(p, '[data-ferry=close]')
  const returned = await settled(p)
  assert.equal(returned.home.place, 'home')
  assert.equal(returned.home.control, 'user')
  assert.equal(returned.home.game, undefined)
  assert.equal(returned.home.aiCompanion.goal, null)
  assert.deepEqual(returned.home.userAvatar.stance, userAvatar.stance)
  assert.deepEqual(returned.room, before.room)
  assert.equal(returned.revision, before.revision)
  assert.ok(returned.home.routine.observations > routine.observations)
  report.checks[mobile ? 'offlineReturn' : 'return'] = {
    before: routine,
    game: guided.home.game,
    caught: caught.home.game.score,
    after: returned.home.routine,
  }
  return returned
}
async function living(p) {
  const open = await query(p, 'desk_book', 'open_book')
  assert.ok(open.after.room.open)
  const paused = await interrupt(p)
  await p.waitForTimeout(1900)
  await quiet(p, 'paused')
  assert.deepEqual((await read(p)).home.routine, paused.home.routine, 'cancelled action never runs')
  await shot(p, 'paused')
  const { after: moved } = await query(p, 'desk_book', 'move_to_surface')
  assert.equal(moved.room.bookOn, 'window_shelf')
  await query(p, 'desk_cup', 'approach')
  const returned = await ferry(p)
  released(returned, 'close_book')
  assert.equal(returned.home.routine.on, 'window_shelf')
  assert.match(returned.home.routine.reason, /位置变了/)
  await shot(p, 'live-return')
  await press(p, '#routine-control')
  const next = await read(p, 'acting')
  assert.ok(next.home.routine.observations > returned.home.routine.observations)
  assert.equal(next.home.aiCompanion.stance.at, 'shelf')
  assert.equal(next.home.userAvatar.stance.at, 'desk')
  assert.equal(next.revision, returned.revision)
  await read(p, 'finished')
  const done = await settled(p)
  assert.equal(done.home.routine.outcome, 'completed')
  assert.deepEqual(done.home.routine.steps, ['approach', 'approach', 'close_book'])
  assert.equal(done.room.open, false)
  assert.equal(done.props.cover, 0)
  assert.deepEqual(done.home.userAvatar.stance, returned.home.userAvatar.stance)
  assert.equal(done.revision, returned.revision + 1)
  released(done, null)
  await quiet(p, 'finished')
  const undone = await history(p, 'undo')
  assert.deepEqual(undone.room, returned.room)
  const redone = await history(p, 'redo')
  assert.deepEqual(redone.room, done.room)
  report.checks.completed = {
    routine: done.home.routine,
    actor: done.home.aiCompanion,
    user: done.home.userAvatar,
    before: returned.room,
    after: done.room,
    undone: undone.room,
    redone: redone.room,
  }
  await query(p, 'desk_book', 'move_to_surface')
  // With a closed book the same controller now chooses the cup. Interrupt
  // after the approach and verify that a provisional hold really is released.
  await press(p, '#routine-control')
  const held = await pauseAction(p, 'store_cup')
  assert.equal(held.home.aiCompanion.held, 'desk_cup')
  const free = await read(p, 'paused')
  released(free, 'store_cup')
  assert.equal(free.revision, held.revision)
  const { after: stored } = await query(p, 'desk_cup', 'move_to_surface')
  await press(p, '#routine-control')
  const skipped = await read(p, 'finished')
  assert.equal(skipped.home.routine.outcome, 'skipped')
  assert.equal(skipped.revision, stored.revision)
  assert.deepEqual(skipped.room, stored.room)
  report.checks.cup = {
    held: held.home.routine,
    paused: free.home.routine,
    skipped: skipped.home.routine,
  }
  await query(p, 'desk_cup', 'move_to_surface')
}

function assertLit({ before, after }, surface) {
  assert.equal(before.home.time, 'night')
  assert.equal(before.room.open, false)
  assert.equal(before.room.lampOn, false)
  assert.equal(after.room.open, true)
  assert.equal(after.room.lampOn, true)
  assert.ok(
    after.practical > 0 && after.props.shade > 0 && after.props.bulb > 0 && after.props.cover > 0,
  )
  assert.equal(after.home.skills.count, before.home.skills.count + 1)
  const [trace] = after.home.skills.traces
  assert.equal(after.home.skills.traces.length, 1)
  assert.equal(trace.status, 'ok')
  assert.equal(trace.timeGuard, 'night')
  assert.equal(trace.executor, 'aiCompanion')
  assert.deepEqual(trace.trigger, bookEdge)
  assert.deepEqual(trace.steps, [
    { target: 'desk_cup', action: 'approach', on: surface },
    { target: 'desk_cup', action: 'lamp_remote', on: surface },
  ])
  assert.deepEqual(trace.changed, ['desk_lamp'])
  assert.deepEqual(after.home.userAvatar.stance, before.home.userAvatar.stance)
  assert.equal(after.home.aiCompanion.stance.at, surface === 'window_shelf' ? 'shelf' : 'desk')
  assert.deepEqual(after.cups, before.cups)
  return { trace, cup: after.cups[0], user: after.home.userAvatar.stance }
}
async function teach(p) {
  const { after: dark } = await query(p, 'desk_lamp', 'toggle_light')
  assert.equal(dark.practical, 0)
  await press(p, '#intent-open')
  await p.fill('#intent-prompt', '以后晚上我翻开书，就用这只杯子把灯点亮')
  await press(p, '#intent-plan')
  await p.locator('#intent-accept').waitFor({ state: 'visible' })
  const preview = await settled(p)
  assert.equal(preview.revision, dark.revision)
  assert.deepEqual(preview.room, dark.room)
  assert.match(await p.innerText('#intent-result'), /夜晚.*由我触发.*书本翻开时/)
  await shot(p, 'night-plan')
  await press(p, '#intent-accept')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  assert.match(await p.innerText('#skills-panel'), /夜晚.*由我触发.*书本翻开时/)
  await press(p, '#intent-close')
  const saved = await settled(p)
  assert.equal(saved.revision, preview.revision + 1)
  assert.equal(saved.home.skills.count, 0)
  assert.equal(saved.home.skills.items.length, 1)
  const [item] = saved.home.skills.items
  assert.deepEqual(item.trigger, bookEdge)
  assert.equal(item.timeGuard, 'night')
  assert.equal(item.executor, 'aiCompanion')
  assert.equal(saved.practical, 0)
  assert.deepEqual(saved.room.remotes, ['desk_cup'])
  assert.equal(saved.room.lampOn, false)
  report.checks.rule = { item, preview: preview.room, saved: saved.room }
  const negative = (report.checks.counterexamples = {})
  for (const hour of ['day', 'dusk']) {
    await time(p, hour)
    const { before, after } = await query(p, 'desk_book', 'open_book')
    noRule(before, after)
    assert.deepEqual(after.room, { ...before.room, revision: before.room.revision + 1, open: true })
    assert.deepEqual((await history(p, 'undo')).room, before.room)
    assert.deepEqual((await history(p, 'redo')).room, after.room)
    negative[hour] = {
      before: before.room,
      after: after.room,
      attempts: after.home.skills.count,
      extraEntries: after.revision - before.revision - 1,
    }
    const night = await time(p, 'night')
    assert.equal(night.room.open, true)
    assert.equal(night.practical, 0)
    negative[hour + 'ToNightWhileOpen'] = night.room
    await query(p, 'desk_book', 'close_book')
    await time(p, 'day')
  }
  negative.closedAtNight = (await time(p, 'night')).room
  const lit = await query(p, 'desk_book', 'open_book')
  report.checks.desk = assertLit(lit, 'study_desk')
  const { after: off } = await query(p, 'desk_lamp', 'toggle_light')
  assert.equal(off.practical, 0)
  assert.equal(off.home.time, 'night')
  for (const style of ['cinema', 'glamour', 'anime']) {
    await press(p, '[data-style="' + style + '"]')
    const changed = await settled(p)
    assert.equal(changed.home.style, style)
    assert.deepEqual(changed.room, off.room)
    noRule(off, changed)
  }
  await press(p, '#companion')
  await press(p, '#companion-outfit-maple')
  await press(p, '#companion-close')
  const skin = await settled(p)
  assert.equal(skin.outfit, 'maple')
  assert.deepEqual(skin.room, off.room)
  noRule(off, skin)
  const { after: moved } = await query(p, 'desk_cup', 'move_to_surface')
  assert.equal(moved.room.cupOn, 'window_shelf')
  assert.deepEqual(moved.cups[0].position, [5.93, 0.89, 0.55])
  assert.equal(moved.cups[0].uuid, dark.cups[0].uuid)
  noRule(off, moved)
  const { after: desk } = await query(p, 'desk_book', 'approach')
  noRule(off, desk)
  negative.manualOff = { before: off.room, after: desk.room, cup: desk.cups[0], outfit: skin.outfit }
  // A configured model must not receive takeover text or any compiled execution.
  await press(p, '#intent-open')
  await press(p, '#intent-settings')
  await p.fill('#home-model-baseUrl', site.url + 'unused-provider')
  await p.fill('#home-model-model', 'private-model-sentinel')
  await p.fill('#home-model-apiKey', 'private-credential-sentinel')
  await p.getByRole('button', { name: '使用模型', exact: true }).click()
  await press(p, '#intent-close')
  // Prove continuity across movement and firing in one Three.js mount as well
  // as across two fresh recipients (where UUIDs necessarily change).
  await query(p, 'desk_book', 'close_book')
  const sameMount = await query(p, 'desk_book', 'open_book')
  report.checks.sameMount = assertLit(sameMount, 'window_shelf')
  assert.equal(sameMount.after.cups[0].uuid, dark.cups[0].uuid)
  report.checks.originalCup = dark.cups[0]
  const manual = await query(p, 'desk_lamp', 'toggle_light')
  assert.equal(manual.after.practical, 0)
  const final = await query(p, 'desk_book', 'approach')
  noRule(manual.after, final.after)
  const paused = await interrupt(p, '先别收')
  assert.deepEqual(paused.room, final.after.room)
  return paused
}

function publicIR(ir) {
  assert.equal(ir.world.character.actor, 'anime-code')
  assert.equal(ir.world.character.appearance, undefined)
  assert.doesNotMatch(JSON.stringify(ir), privateFields)
  const config = ir.objects.find((o) => o.id === 'home_console').config
  assert.equal(config.skills.version, 1)
  assert.deepEqual(config.skills.items, [report.checks.rule.item])
  return config
}
async function blueprint(p) {
  await press(p, '#world-open')
  const code = JSON.parse(await p.inputValue('#world-ir'))
  publicIR(code)
  await press(p, '#world-copy')
  const clipboard = await p.evaluate(() => JSON.parse(window.copiedIR))
  assert.deepEqual(clipboard, code)
  const [file] = await Promise.all([p.waitForEvent('download'), press(p, '#world-download')])
  const bytes = await readFile(await file.path())
  assert.deepEqual(JSON.parse(bytes), code)
  await writeFile(join(dir, 'public.world.json'), bytes)
  report.checks.blueprint = { editor: true, clipboardBoundary: true, download: sha(bytes) }
  await press(p, '#close')
}
async function download(p, name) {
  const before = await settled(p)
  await press(p, '#export')
  const [file] = await Promise.all([p.waitForEvent('download'), press(p, '#share-download')])
  const path = join(dir, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path)
  const html = bytes.toString('utf8')
  const snapshot = JSON.parse(html.match(/id="portable">([^<]+)</)[1])
  const config = publicIR(snapshot.worldIR)
  const archive = snapshot.app.project.plan.habitat
  assert.equal(archive.character.actor, 'anime-code')
  assert.equal(archive.character.appearance, undefined)
  assert.deepEqual(config, archive.widgets.find((w) => w.id === 'home_console').config)
  assert.deepEqual(config.entities, before.room)
  assert.doesNotMatch(JSON.stringify(snapshot), privateFields)
  for (const marker of [
    'private-model-sentinel',
    'private-credential-sentinel',
    'private-room-sentinel',
  ])
    assert.equal(html.includes(marker), false)
  report.files[name] = {
    bytes: bytes.length,
    sha256: sha(bytes),
    worldIRBytes: Buffer.byteLength(JSON.stringify(snapshot.worldIR)),
    room: config.entities,
    time: config.time,
    style: config.style,
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function recipient(file, expected) {
  const p = await open('recipient', file, true)
  const original = await read(p)
  assert.equal(original.home.time, 'night')
  assert.deepEqual(original.room, expected)
  assert.equal(original.practical, 0)
  assert.equal(original.outfit, undefined)
  assert.deepEqual(original.home.earned, [])
  await targets(p, 'homeTouch')
  await quiet(p, 'offlineIdle')
  await shot(p, 'mobile-reopen')
  await interrupt(p, '等一下')
  await targets(p, 'pausedTouch')
  await quiet(p, 'offlinePaused')
  await query(p, 'desk_book', 'close_book')
  const skipped = await ferry(p, true)
  assert.equal(skipped.home.routine.outcome, 'skipped')
  assert.equal(skipped.room.open, false)
  assert.equal(skipped.practical, 0)
  await shot(p, 'mobile-skip')
  const result = await query(p, 'desk_book', 'open_book')
  report.checks.movedCup = assertLit(result, 'window_shelf')
  assert.equal(result.after.cups[0].uuid, original.cups[0].uuid)
  assert.deepEqual((await history(p, 'undo')).room, result.before.room)
  assert.deepEqual((await history(p, 'redo')).room, result.after.room)
  await shot(p, 'mobile-night')
  await press(p, '#world-query-open')
  await targets(p, 'queryTouch', '#world-query-panel')
  await press(p, '#world-query-close')
  await press(p, '#intent-open')
  await targets(p, 'intentTouch', '#intent-panel')
  await press(p, '#skills-open')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  assert.match(await p.innerText('#skill-trace'), /夜晚.*由我触发.*书本翻开时.*窗边矮柜.*茶杯/s)
  await targets(p, 'skillsTouch', '#intent-panel')
  await shot(p, 'mobile-trace')
  await press(p, '#intent-close')
  await press(p, '#routine-control')
  await read(p, 'approaching')
  await targets(p, 'activeTouch')
  await read(p, 'finished')
  const done = await settled(p)
  assert.equal(done.home.routine.outcome, 'completed')
  assert.equal(done.room.open, false)
  assert.equal(done.home.skills.count, 1)
  assert.deepEqual((await history(p, 'undo')).room, result.after.room)
  assert.deepEqual((await history(p, 'redo')).room, done.room)
  await quiet(p, 'offlineFinished')
  const { after: off } = await query(p, 'desk_lamp', 'toggle_light')
  assert.equal(off.practical, 0)
  await press(p, '[data-style=cinema]')
  const changed = await settled(p)
  assert.equal(changed.home.style, 'cinema')
  noRule(off, changed)
  const remix = await download(p, 'Companion-Remix')
  await p.context().close()
  const fresh = await open('remix', remix)
  const reopened = await read(fresh)
  assert.equal(reopened.home.style, 'cinema')
  assert.deepEqual(reopened.room, off.room)
  assert.equal(reopened.practical, 0)
  const lit = await query(fresh, 'desk_book', 'open_book')
  report.checks.remix = assertLit(lit, 'window_shelf')
  await quiet(fresh, 'remixLit')
  await shot(fresh, 'night-reading')
  await fresh.context().close()
}
async function main() {
  const url = site.url + 'habitat.html?diagnostics#co-built-home'
  const p = await open('site', url)
  const control = await switchTo(p, 'personal-study')
  await switchTo(p, 'co-built-home')
  // The site lazy-loads the cartridge catalogue and the appearance drawer's JS.
  // Account for their first mount explicitly, then cut the network for the entire story.
  const log = logs.get(p)
  log.mounts = []
  await press(p, '#companion')
  await p.locator('#remote-companion').waitFor({ state: 'attached' })
  await press(p, '#companion-close')
  await press(p, '#home-play')
  await press(p, '[data-ferry=close]')
  await quiet(p, 'idle')
  report.checks.firstMountRequests = log.mounts
  delete log.mounts
  await p.context().setOffline(true)
  log.actions = true
  await living(p)
  console.log('Interrupted chore, guided ferry, re-read, resume and history verified')
  const paused = await teach(p)
  logs.get(p).actions = false
  await p.context().setOffline(false)
  assert.equal(paused.home.routine.pausedGoal, 'close_book')
  await blueprint(p)
  const file = await download(p, 'Companion-Living')
  const releasedGL = await switchTo(p, 'personal-study')
  assert.equal(Object.keys(control).length, 10)
  assert.deepEqual(
    releasedGL,
    control,
    'all ten WebGL handle categories return to the control baseline',
  )
  report.checks.lifetime = { control, released: releasedGL }
  await p.goto(url.replace('?diagnostics', '?diagnostics&reopen'))
  await ready(p)
  const reloaded = await read(p)
  assert.equal(reloaded.home.skills.count, 0)
  assert.equal(reloaded.practical, 0)
  assert.equal(reloaded.home.routine.phase, 'idle')
  assert.deepEqual(reloaded.room, paused.room)
  assert.equal(reloaded.outfit, 'maple')
  await p.context().setOffline(true)
  logs.get(p).actions = true
  await query(p, 'desk_book', 'close_book')
  const sameRuntime = await query(p, 'desk_book', 'open_book')
  report.checks.localReopen = assertLit(sameRuntime, 'window_shelf')
  assert.equal(sameRuntime.after.cups[0].uuid, reloaded.cups[0].uuid)
  await p.context().close()
  console.log('Night guard, counterexamples and public archive verified')
  await recipient(file, paused.room)
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const log of Object.values(report.pages)) {
    assert.equal(log.errors, 0)
    assert.equal(log.actionHttp, 0)
    if (log.offline) assert.equal(log.http, 0)
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  await cp(dir, output, { recursive: true })
  console.log('Verified', output, report.files, report.quiet, report.pages)
} catch (error) {
  console.error('Failed attempt', dir, report.errors)
  for (const p of browser.contexts().flatMap((ctx) => ctx.pages())) {
    const s = await read(p).catch(() => null)
    console.error(s?.room, s?.home?.routine, s?.home?.intent, s?.home?.game)
    await p.screenshot({ path: join(dir, 'failure.png'), timeout: 10000 }).catch(() => {})
  }
  await writeFile(join(dir, 'attempt.json'), JSON.stringify(report, null, 2))
  throw error
} finally {
  await browser.close()
  await site.close()
}
