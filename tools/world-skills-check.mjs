/** Chrome acceptance for compiled skills. The model is never called. */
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
const output = resolve(ci ? 'test-results/world-skills' : 'deliverables/Habitat-Q4E3-CompiledSkills')
await mkdir('test-results', { recursive: true })
const dir = await mkdtemp(resolve('test-results/world-skills-'))
const hash = (b) => createHash('sha256').update(b).digest('hex')
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  headAtRun: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  workingChanges: execFileSync(
    'git',
    ['status', '--porcelain', '--', 'src', 'plugins', 'tools', 'tests'],
    { encoding: 'utf8' },
  )
    .trimEnd()
    .split('\n')
    .filter(Boolean),
  runtime: hash(await readFile('dist/forma-habitat-runtime.html')),
  chrome: browser.version(),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  pages: {},
  checks: {},
  quiet: {},
  photos: {},
  files: {},
  errors: [],
}
const pageInfo = new WeakMap()
const zeroBill = { calls: 0, input: 0, output: 0, unknown: 0 }
async function open(name, url, mobile = false) {
  const offline = url.startsWith('file:')
  const context = await browser.newContext({
    offline,
    locale: 'zh-CN',
    acceptDownloads: true,
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile && !ci ? 2 : 1,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(ci ? 90000 : 30000)
  const log = (report.pages[name] = { offline, mobile, http: 0, actionHttp: 0, errors: 0 })
  let actions = false
  pageInfo.set(p, {
    context,
    log,
    start: () => {
      actions = true
    },
    stop: () => {
      actions = false
    },
  })
  const issue = (s) => {
    log.errors++
    report.errors.push(name + ' ' + String(s).slice(0, 400))
  }
  context.on('request', (req) => {
    if (!/^https?:/.test(req.url())) return
    log.http++
    if (actions) {
      log.actionHttp++
      issue('HTTP during local action: ' + req.url())
    }
    if (offline || !req.url().startsWith(site.url)) issue('unexpected HTTP: ' + req.url())
  })
  await context.route(/^https?:/, (route) => {
    if (offline || !route.request().url().startsWith(site.url)) return route.abort()
    return route.continue()
  })
  p.on('pageerror', (e) => issue(e.message))
  p.on('crash', () => issue('page crashed'))
  p.on('websocket', (ws) => issue('websocket ' + ws.url()))
  p.on('response', (r) => {
    if (r.status() >= 400) issue(r.status() + ' ' + r.url())
  })
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(m.text()))
      issue(m.text())
  })
  await instrumentLifetime(p)
  await instrumentGL(p)
  await p.addInitScript(() => {
    const scenes = []
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
      if (detail.isScene) scenes.push(new WeakRef(detail))
    })
    window.skillCupIds = () => {
      const ids = []
      for (const scene of scenes)
        scene.deref()?.traverse((node) => {
          if (node.name === 'desk_cup') ids.push(node.uuid)
        })
      return ids
    }
  })
  if (!offline) {
    await p.addInitScript(() => {
      localStorage.setItem(
        'forma.home.private.v1/co-built-home/traveller/lan',
        JSON.stringify({
          version: 1,
          earned: [{ asset: 'asset://forma/star-lantern@1', title: '拾星灯', cartridge: 'starlight' }],
          sharedMemory: 'private-fixture',
        }),
      )
    })
  }
  await p.goto(url)
  const first = await ready(p)
  assert.deepEqual(first.home.earned, offline ? [] : ['asset://forma/star-lantern@1'])
  return p
}

async function ready(p) {
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat?.stage?.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
  const first = await state(p)
  assert.equal(first.home.skills.count, 0, 'opening an archive is not an event')
  return first
}
async function state(p) {
  await waitForHabitat(p)
  const s = await p.evaluate(() => {
    const { home, stage, revision, bill, pluginErrors } = window.__habitat
    const gl = document.querySelector('#scene').getContext('webgl2')
    return {
      home,
      room: window.__habitat.spec.widgets.find((w) => w.id === 'home_console').config.entities,
      entities: stage.outdoor.entities,
      practical: stage.outdoor.practical,
      revision,
      ids: window.skillCupIds(),
      handles: { ...window.liveGL },
      bill,
      pluginErrors,
      glError: gl.getError(),
    }
  })
  assert.equal(s.glError, 0)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.bill, zeroBill)
  assert.deepEqual(s.home.intentBill, zeroBill)
  assert.equal(s.ids.length, 1, 'exactly one scene cup')
  assert.ok(s.home.skills && Array.isArray(s.home.skills.items) && Array.isArray(s.home.skills.traces))
  for (const t of s.home.skills.traces) {
    for (const k of ['calls', 'inputTokens', 'outputTokens', 'requests'])
      assert.equal(t[k], 0, 'trace ' + k)
    assert.ok(Number.isFinite(t.elapsedMs) && t.elapsedMs >= 0)
  }
  return s
}
async function shot(p, name) {
  await waitForHabitat(p)
  const bytes = await p.screenshot({ path: join(dir, name + '.png'), scale: 'css' })
  report.photos[name] = { bytes: bytes.length, sha256: hash(bytes) }
}
async function press(p, selector) {
  return pressLocator(p, p.locator(selector))
}
async function openIntent(p) {
  await press(p, '#intent-open')
}
async function skills(p) {
  await press(p, '#skills-open')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
}
async function back(p) {
  await press(p, '#skills-back')
}
async function phase(p, expected) {
  await p.waitForFunction((value) => window.__habitat?.home?.intent?.phase === value, expected, {
    polling: 100,
  })
  return state(p)
}
async function plan(p, text) {
  const before = await state(p)
  await p.fill('#intent-prompt', text)
  await press(p, '#intent-plan')
  const preview = await phase(p, 'preview')
  assert.equal(preview.home.intent.status, 'ok')
  assert.equal(preview.revision, before.revision)
  assert.deepEqual(preview.room, before.room)
  assert.deepEqual(preview.entities, before.entities)
  assert.equal(preview.practical, before.practical)
  return preview
}
async function apply(p, text) {
  await plan(p, text)
  await press(p, '#intent-accept')
  return phase(p, 'applied')
}
async function time(p, value) {
  await press(p, '[data-time="' + value + '"]')
  await p.waitForFunction((v) => window.__habitat?.home?.time === v, value, { polling: 100 })
  return state(p)
}
function oneNew(before, after, type) {
  const old = new Set(before.home.skills.items.map((s) => s.id))
  const added = after.home.skills.items.filter((s) => !old.has(s.id))
  assert.equal(added.length, 1)
  assert.equal(added[0].trigger.type, type)
  assert.equal(added[0].enabled, true)
  return added[0].id
}
function item(s, id) {
  return s.home.skills.items.find((x) => x.id === id)
}
async function action(p, id, name) {
  assert.match(id, /^[a-z][a-z0-9_-]*$/)
  return press(p, '[data-skill-id="' + id + '"] [data-skill-action="' + name + '"]')
}
async function pressLocator(p, loc) {
  await loc.scrollIntoViewIfNeeded()
  if (pageInfo.get(p).log.mobile) await loc.tap()
  else await loc.click()
}
async function history(p, direction) {
  const before = await state(p)
  await press(p, '#intent-' + direction)
  const after = await state(p)
  assert.equal(after.revision, before.revision + 1)
  noTrigger(before, after)
  return after
}
function noTrigger(a, b) {
  assert.equal(b.home.skills.count, a.home.skills.count)
  assert.deepEqual(b.home.skills.traces, a.home.skills.traces)
}
function triggered(a, b, target = 'window_shelf') {
  assert.equal(b.home.skills.count, a.home.skills.count + 1, 'one and only one attempt')
  const trace = b.home.skills.traces.at(-1)
  assert.ok(
    trace &&
      trace.steps.some((s) => s.target === 'desk_cup' && s.action === 'lamp_remote' && s.on === target),
  )
  assert.equal(trace.status, 'ok')
  assert.ok(trace.changed.includes('desk_lamp'))
  assert.deepEqual(b.ids, a.ids)
  return trace
}
async function fitSkills(p, name) {
  const panel = p.locator('#intent-panel')
  const controls = panel.locator('button, select, input, textarea')
  const targets = []
  const scroll = await panel.evaluate((node) => node.scrollTop)
  for (const control of await controls.all()) {
    if (!(await control.isVisible())) continue
    await control.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const detail = await control.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      return {
        name: el.id || el.getAttribute('aria-label') || el.textContent,
        w: r.width,
        h: r.height,
        fits: el.tagName !== 'BUTTON' || el.scrollWidth <= el.clientWidth + 1,
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: innerWidth,
        height: innerHeight,
        hit: hit === el || el.contains(hit),
      }
    })
    assert.ok(
      detail.w >= 44 &&
        detail.h >= 44 &&
        detail.left >= 0 &&
        detail.right <= detail.width &&
        detail.top >= 0 &&
        detail.bottom <= detail.height &&
        detail.fits &&
        detail.hit,
      JSON.stringify(detail),
    )
    targets.push(detail)
  }
  assert.ok(targets.length)
  report.checks[name] = targets
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await panel.evaluate((node, value) => {
    node.scrollTop = value
  }, scroll)
  assert.ok(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth,
    ),
  )
}
async function download(p, name) {
  await press(p, '#export')
  const [file] = await Promise.all([p.waitForEvent('download'), press(p, '#share-download')])
  const path = join(dir, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path),
    html = bytes.toString('utf8')
  const match = html.match(/id="portable">([^<]+)</)
  assert.ok(match, 'portable snapshot exists')
  const snapshot = JSON.parse(match[1])
  const ir = snapshot.worldIR.objects.find((o) => o.id === 'home_console').config
  const archive = snapshot.app.project.plan.habitat.widgets.find((w) => w.id === 'home_console').config
  assert.deepEqual(ir, archive)
  assert.equal(ir.skills.version, 1)
  assert.equal(ir.skills.items.length, 2)
  assert.deepEqual(ir.skills.items, (await state(p)).home.skills.items)
  assert.doesNotMatch(
    JSON.stringify(ir.skills),
    /position|attach_capability|elapsedMs|inputTokens|outputTokens|apiKey|prompt/,
  )
  for (const character of [
    snapshot.worldIR.world.character,
    snapshot.app.project.plan.habitat.character,
  ]) {
    assert.equal(character.actor, 'anime-code')
    assert.equal(character.appearance, undefined)
  }
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /apiKey|sharedMemory|earned|private-fixture|private-model-placeholder/,
  )
  assert.doesNotMatch(html, /private-fixture|private-model-placeholder|fixture-secret-do-not-export/)
  report.files[name] = {
    bytes: bytes.length,
    sha256: hash(bytes),
    irBytes: Buffer.byteLength(JSON.stringify(snapshot.worldIR)),
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function query(p, target, op) {
  await press(p, '#world-query-open')
  await p.fill('#world-query-search', target)
  await p.waitForFunction((id) => window.__habitat?.home?.query?.selected === id, target, {
    polling: 100,
  })
  await press(p, '#wq-' + op)
  await state(p)
  await press(p, '#world-query-close')
  return state(p)
}
async function switchTo(p, id) {
  await press(p, '#choose-domain')
  // The closed sheet retains the previous list until the async choices arrive.
  await press(p, '#sheet[open] .domain-list [data-world="' + id + '"]')
  await p.waitForFunction((id) => window.__habitat.spec.meta.id === id, id, { polling: 100 })
  await waitForHabitat(p)
  return p.evaluate(() => ({ ...window.liveGL }))
}
async function close(p) {
  await pageInfo.get(p).context.close()
}
async function main() {
  const p = await open('site', site.url + 'habitat.html?diagnostics#co-built-home')
  const control = await switchTo(p, 'personal-study')
  await switchTo(p, 'co-built-home')
  const baseline = await state(p)
  assert.equal(Object.keys(control).length, 10)
  assert.equal(Object.keys(baseline.handles).length, 10)
  pageInfo.get(p).start()
  await openIntent(p)
  const preview = await plan(p, '天黑时用茶杯把桌灯关掉')
  assert.ok(preview.practical > 0)
  await shot(p, 'rule-preview')
  await press(p, '#intent-accept')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  let s = await state(p)
  let rule = oneNew(preview, s, 'time_changed')
  assert.equal(item(s, rule).trigger.to, 'night')
  assert.equal(s.practical, preview.practical, 'install must not execute rule')
  assert.equal(s.revision, preview.revision + 1)
  assert.deepEqual(s.room.remotes, ['desk_cup'])
  assert.deepEqual(s.ids, baseline.ids)
  await shot(p, 'rule-created')
  report.quiet.library = await measureQuiet(p)
  s = await history(p, 'undo')
  assert.equal(item(s, rule), undefined)
  assert.deepEqual(s.room, preview.room, 'one undo also removes the first-use grant')
  s = await history(p, 'redo')
  assert.ok(item(s, rule)?.enabled)
  s = await history(p, 'undo')
  assert.equal(item(s, rule), undefined)
  await press(p, '#intent-close')
  let before = await state(p)
  let after = await time(p, 'night')
  noTrigger(before, after)
  assert.deepEqual(after.room, before.room)
  assert.ok(after.practical > 0)
  await time(p, 'day')
  await openIntent(p)
  const replacement = await plan(p, '天黑时用茶杯把桌灯关掉')
  await press(p, '#intent-accept')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  s = await state(p)
  rule = oneNew(replacement, s, 'time_changed')
  await action(p, rule, 'toggle')
  assert.equal(item(await state(p), rule).enabled, false)
  await press(p, '#intent-close')
  before = await state(p)
  after = await time(p, 'night')
  noTrigger(before, after)
  assert.deepEqual(after.room, before.room)
  assert.ok(after.practical > 0)
  await time(p, 'day')
  await openIntent(p)
  await skills(p)
  await action(p, rule, 'toggle')
  assert.equal(item(await state(p), rule).enabled, true)
  await action(p, rule, 'delete')
  assert.equal(item(await state(p), rule), undefined)
  await press(p, '#intent-close')
  before = await state(p)
  after = await time(p, 'night')
  noTrigger(before, after)
  assert.deepEqual(after.room, before.room)
  assert.ok(after.practical > 0)
  await time(p, 'day')
  await openIntent(p)
  const restoredPreview = await plan(p, '天黑时用茶杯把桌灯关掉')
  await press(p, '#intent-accept')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  s = await state(p)
  rule = oneNew(restoredPreview, s, 'time_changed')
  await back(p)
  await apply(p, '用茶杯把桌灯打开')
  const beforeSkill = await state(p)
  await p.selectOption('#skill-guard', 'desk_lamp.on.false')
  await press(p, '#skill-save')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  s = await state(p)
  const manual = oneNew(beforeSkill, s, 'skill_invoke')
  await action(p, manual, 'run')
  const guard = await state(p)
  assert.equal(guard.home.skills.count, s.home.skills.count + 1)
  assert.equal(guard.home.skills.traces[0].status, 'precondition_failed')
  assert.deepEqual(guard.home.skills.traces[0].changed, [])
  assert.deepEqual(guard.room, s.room)
  assert.equal(guard.revision, s.revision)
  report.checks.guard = guard.home.skills.traces[0]
  await back(p)
  // Both declarations predate the move. Neither can depend on the old desk pose.
  const moved = await apply(p, '把茶杯搬到窗边矮柜')
  assert.deepEqual(moved.entities.cup, [5.93, 0.89, 0.55])
  assert.deepEqual(moved.ids, baseline.ids)
  assert.deepEqual(moved.home.skills.items, s.home.skills.items)
  await shot(p, 'moved-cup')
  await press(p, '#intent-close')
  before = await state(p)
  after = await time(p, 'dusk')
  noTrigger(before, after)
  assert.deepEqual(after.room, before.room)
  assert.ok(after.practical > 0)
  before = after
  after = await time(p, 'night')
  const trace = triggered(before, after)
  assert.equal(trace.id, rule)
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.practical, 0)
  assert.equal(after.room.lampOn, false)
  assert.equal(after.entities.bulb, 0)
  assert.equal(after.entities.shade, 0)
  assert.match(await p.locator('#home-voice').innerText(), /已执行事件规则/)
  await shot(p, 'night-trigger')
  // Clock change and rule effects form a single history entry.
  await openIntent(p)
  const undone = await history(p, 'undo')
  assert.equal(undone.home.time, 'dusk')
  assert.ok(undone.practical > 0)
  assert.deepEqual(undone.room, before.room)
  noTrigger(after, undone)
  const redone = await history(p, 'redo')
  assert.equal(redone.home.time, 'night')
  assert.equal(redone.practical, 0)
  assert.deepEqual(redone.room, after.room)
  noTrigger(after, redone)
  await press(p, '#intent-close')
  before = await state(p)
  after = await time(p, 'night')
  noTrigger(before, after)
  assert.equal(after.practical, 0)
  // Walk away using a real query action; the invocation must fail without changing the room.
  await query(p, 'reading_chair', 'approach')
  await openIntent(p)
  await skills(p)
  before = await state(p)
  await action(p, manual, 'run')
  after = await state(p)
  assert.equal(after.home.skills.count, before.home.skills.count + 1)
  const denied = after.home.skills.traces.at(-1)
  assert.equal(denied.status, 'unreachable')
  assert.match(denied.reason, /超出可达范围/)
  assert.deepEqual(denied.changed, [])
  assert.equal(before.revision, after.revision)
  assert.deepEqual(before.room, after.room)
  assert.match(await p.locator('#skill-trace').innerText(), /未执行.*超出可达范围/)
  await shot(p, 'refusal')
  assert.deepEqual(after.entities, before.entities)
  assert.equal(after.practical, before.practical)
  assert.deepEqual(after.ids, before.ids)
  report.quiet.refused = await measureQuiet(p)
  await press(p, '#intent-close')
  await query(p, 'desk_cup', 'approach')
  await openIntent(p)
  await skills(p)
  before = await state(p)
  await action(p, manual, 'run')
  after = await state(p)
  assert.equal(triggered(before, after).id, manual)
  assert.ok(after.practical > 0)
  assert.equal(after.room.lampOn, true)
  assert.ok(after.entities.bulb > 0 && after.entities.shade > 0)
  await shot(p, 'manual-skill')
  // Save and test a separate entity-state event, then delete it so the export
  // contains only the intended night rule and manual skill.
  await back(p)
  await apply(p, '走近茶杯，然后用茶杯把桌灯打开')
  before = await state(p)
  await p.selectOption('#rule-trigger', 'desk_book.open.true')
  await p.selectOption('#skill-guard', 'desk_lamp.on.false')
  await shot(p, 'save-actions')
  await press(p, '#rule-save')
  await p.locator('#skills-panel').waitFor({ state: 'visible' })
  after = await state(p)
  const bookRule = oneNew(before, after, 'entity_state_changed')
  await press(p, '#intent-close')
  // Turn the lamp off without crossing night and use the actual book control.
  await openIntent(p)
  await apply(p, '用茶杯把桌灯关掉')
  await press(p, '#intent-close')
  await query(p, 'desk_book', 'approach')
  before = await state(p)
  after = await query(p, 'desk_book', 'open_book')
  assert.equal(triggered(before, after).id, bookRule)
  assert.equal(after.room.open, true)
  assert.equal(after.room.at, 'shelf')
  assert.ok(after.practical > 0)
  assert.deepEqual(after.ids, baseline.ids)
  await openIntent(p)
  await skills(p)
  await action(p, bookRule, 'delete')
  assert.equal(item(await state(p), bookRule), undefined)
  await back(p)
  // Two mutually opposed real edges must settle in finite declaration order.
  const cycle = []
  for (const text of ['当桌灯熄灭时用茶杯打开桌灯', '当桌灯亮起时用茶杯关掉桌灯']) {
    before = await plan(p, text)
    await press(p, '#intent-accept')
    cycle.push(oneNew(before, await state(p), 'entity_state_changed'))
    await back(p)
  }
  before = await state(p)
  after = await apply(p, '用茶杯把桌灯关掉')
  assert.equal(after.home.skills.count, before.home.skills.count + 2)
  assert.deepEqual(
    after.home.skills.traces.map((t) => t.id),
    cycle,
  )
  assert.equal(after.practical, 0)
  assert.deepEqual((await history(p, 'undo')).room, before.room)
  report.checks.cycle = after.home.skills.traces
  await skills(p)
  for (const id of cycle) await action(p, id, 'delete')
  await back(p)
  // A configured provider must remain unused during all compiled operations.
  await press(p, '#intent-settings')
  await p.fill('#home-model-baseUrl', site.url + 'unused-provider')
  await p.fill('#home-model-model', 'private-model-placeholder')
  await p.fill('#home-model-apiKey', 'fixture-secret-do-not-export')
  await p.getByRole('button', { name: '使用模型', exact: true }).click()
  await press(p, '#intent-close')
  before = await state(p)
  after = await time(p, 'day')
  noTrigger(before, after)
  assert.deepEqual(after.room, before.room)
  const night = await time(p, 'night')
  assert.equal(triggered(after, night).id, rule)
  await openIntent(p)
  await skills(p)
  await action(p, manual, 'run')
  assert.equal(triggered(night, await state(p)).id, manual)
  await press(p, '#intent-close')
  await time(p, 'day')
  // Day, light on, moved cup and the two surviving rules form the export baseline.
  s = await state(p)
  assert.equal(s.home.time, 'day')
  assert.ok(s.practical > 0)
  assert.deepEqual(s.entities.cup, [5.93, 0.89, 0.55])
  assert.ok(item(s, rule)?.enabled && item(s, manual)?.enabled)
  report.quiet.site = await measureQuiet(p)
  pageInfo.get(p).stop()
  const file = await download(p, 'Compiled-Skills')
  const released = await switchTo(p, 'personal-study')
  assert.deepEqual(released, control, 'all 10 GL handle categories return to the control baseline')
  report.checks.lifetime = { control, released }
  await p.goto(site.url + 'habitat.html?diagnostics&reopen#co-built-home')
  const reloaded = await ready(p)
  assert.deepEqual(reloaded.home.skills.items, s.home.skills.items)
  assert.deepEqual(reloaded.room, s.room)
  assert.equal(reloaded.home.time, s.home.time)
  report.checks.reloaded = {
    items: reloaded.home.skills.items,
    room: reloaded.room,
    attempts: reloaded.home.skills.count,
  }
  await close(p)

  // Fresh context, no network, touch input. Replay, undo/redo, manual action,
  // then persist a meaningful recipient edit in a second independent export.
  const recipient = await open('recipient', file, true)
  let r = await state(recipient)
  assert.equal(r.home.time, 'day')
  assert.ok(r.practical > 0 && item(r, rule)?.enabled && item(r, manual)?.enabled)
  assert.deepEqual(r.entities.cup, [5.93, 0.89, 0.55])
  const recipientId = r.ids
  await openIntent(recipient)
  await skills(recipient)
  assert.match(await recipient.locator('#skill-trace').innerText(), /0\s*token/i)
  await fitSkills(recipient, 'managerTouch')
  await shot(recipient, 'mobile-skills')
  before = await state(recipient)
  await action(recipient, rule, 'time')
  after = await state(recipient)
  assert.equal(after.home.time, 'night')
  assert.equal(triggered(before, after).id, rule)
  assert.equal(await recipient.locator('[data-skill-action="time"]').isDisabled(), true)
  await shot(recipient, 'mobile-night')
  assert.equal(after.practical, 0)
  assert.deepEqual(after.ids, recipientId)
  r = await history(recipient, 'undo')
  assert.equal(r.home.time, 'day')
  assert.ok(r.practical > 0)
  noTrigger(after, r)
  r = await history(recipient, 'redo')
  assert.equal(r.home.time, 'night')
  assert.equal(r.practical, 0)
  noTrigger(after, r)
  before = await state(recipient)
  await action(recipient, manual, 'run')
  after = await state(recipient)
  triggered(before, after)
  assert.ok(after.practical > 0)
  await history(recipient, 'undo')
  assert.equal((await state(recipient)).practical, 0)
  await press(recipient, '#intent-close')
  await time(recipient, 'day')
  await openIntent(recipient)
  const edit = await apply(recipient, '把茶杯搬回书桌')
  await fitSkills(recipient, 'editorTouch')
  await shot(recipient, 'mobile-editor')
  assert.notDeepEqual(edit.entities.cup, [5.93, 0.89, 0.55])
  assert.deepEqual(edit.ids, recipientId)
  await skills(recipient)
  await action(recipient, manual, 'run')
  const desk = await state(recipient)
  assert.equal(triggered(edit, desk, 'study_desk').id, manual)
  await shot(recipient, 'mobile-desk')
  report.checks.recipient = {
    uuid: recipientId,
    initial: r.entities.cup,
    moved: desk.entities.cup,
    trace: desk.home.skills.traces,
  }
  await press(recipient, '#intent-close')
  report.quiet.recipient = await measureQuiet(recipient)
  await shot(recipient, 'offline-edited')
  const remix = await download(recipient, 'Compiled-Skills-Remix')
  await close(recipient)

  const reopened = await open('remix', remix)
  r = await state(reopened)
  assert.equal(r.home.time, 'day')
  assert.ok(r.practical > 0 && item(r, rule)?.enabled && item(r, manual)?.enabled)
  assert.deepEqual(r.entities.cup, edit.entities.cup)
  before = r
  after = await time(reopened, 'night')
  triggered(before, after, 'study_desk')
  assert.equal(after.practical, 0)
  report.quiet.remix = await measureQuiet(reopened)
  await shot(reopened, 'remix-trigger')
  await close(reopened)
  report.checks.remix = { uuid: after.ids, room: after.room, trace: after.home.skills.traces }
  report.checks.rule = {
    id: rule,
    manual,
    bookRule,
    trace,
    denied,
    cup: baseline.ids,
    before: baseline.entities.cup,
    after: moved.entities.cup,
    duplicates: moved.ids.length - 1,
    plannerBill: s.home.intentBill,
    bill: s.bill,
  }
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const page of Object.values(report.pages)) {
    assert.equal(page.errors, 0)
    if (page.offline) assert.equal(page.http, 0)
    else assert.equal(page.actionHttp, 0)
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  const gallery = Object.keys(report.photos)
    .map(
      (name) =>
        `<figure><img src="${name}.png" alt="${name}"><figcaption>${name}</figcaption></figure>`,
    )
    .join('\n')
  await writeFile(
    join(dir, 'index.html'),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Compiled Skills</title><style>body{font:16px system-ui;max-width:1100px;margin:auto;background:#101820;color:#fff}img{max-width:100%}figure{margin:2rem 0}</style><h1>Compiled Skills · Chrome acceptance</h1><p>Offline rules and skills; no real model call. See verified.json for measurements.</p>${gallery}</html>`,
  )
  await cp(dir, output, { recursive: true })
  console.log('Verified', output, report.quiet, report.files)
} catch (error) {
  console.error('Evidence for failed attempt', dir, report.errors)
  for (const p of browser.contexts().flatMap((context) => context.pages())) {
    console.error(await state(p).catch(() => null))
    await p.screenshot({ path: join(dir, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await site.close()
}
