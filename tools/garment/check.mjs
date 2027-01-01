// Built player and a fresh, disconnected file:// recipient. No inference.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import {
  instrumentGL,
  instrumentLifetime,
  waitForHabitat,
  measureQuiet,
} from '../habitat-gpu-check.mjs'
import { servePages } from '../pages-static.mjs'
import installed from './installed.ts'
import { garmentId } from '../../plugins/actor-gnm-real/garment.ts'
import { gnrBinding } from '../../plugins/actor-gnm-real/finish.ts'
const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const photos = process.argv.includes('--deliver') && !software && !process.env.CI
const out = resolve(process.env.OUT || '.local/b3/' + (software ? 'software' : 'hardware'))
await mkdir(out, { recursive: true })
const file = join(out, 'Forma-Studio.html')
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const metrics = {
  method: 'L1',
  bakedMotion: false,
  meshDigest: gnrBinding.meshDigest,
  software,
  chrome: browser.version(),
  errors: [],
  http: [],
  quiet: [],
  released: [],
  checks: {},
  renders: [],
}
const create = async (offline = false) => {
  const p = await browser.newPage({
    offline,
    viewport: { width: software ? 1180 : 1600, height: software ? 774 : 1080 },
    deviceScaleFactor: software ? 0.375 : photos ? 1.3 : 1,
  })
  p.setDefaultTimeout(software ? 80000 : 30000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype
    window.compiles = { compileShader: 0, linkProgram: 0 }
    for (const key of Object.keys(window.compiles)) {
      const run = proto[key]
      proto[key] = function (...args) {
        window.compiles[key]++
        return run.apply(this, args)
      }
    }
  })
  p.on('pageerror', (e) => metrics.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') metrics.errors.push(m.text().slice(0, 350))
  })
  if (offline)
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) metrics.http.push(r.url())
    })
  return p
}
let page = await create()
const click = (id) => page.click('#' + id)
const wait = () => waitForHabitat(page)
const live = () =>
  page.evaluate(() => {
    const h = window.__habitat,
      actor = h.stage.guide,
      a = actor.aesthetic
    return {
      id: actor.garment?.id ?? null,
      garment: actor.garment,
      appearance: a.values,
      counts: {
        ...a.counts,
        ...window.compiles,
        programs: a.programs,
        rig: actor.motionBinding.generation,
      },
      digest: a.meshDigest,
      revision: h.revision,
    }
  })
const snap = async (name, clean = true) => {
  if (!photos) return
  const hide = clean
    ? await page.addStyleTag({
        content:
          '.studio-dock,#design-tools,#atelier,.room-tools,#tour,#home-shots,.tool-strip,#shape-open,#world-open,#apps-status,#studio-apps,#companion-panel{opacity:0!important}',
      })
    : null
  try {
    await page.locator('#scene').screenshot({ path: join(out, name + '.png') })
  } finally {
    await hide?.evaluate((n) => n.remove())
  }
}
async function close() {
  metrics.quiet.push(await measureQuiet(page))
  const handles = await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return { ...window.liveGL }
  })
  metrics.released.push(handles)
  assert.equal(Object.values(handles).length, 10)
  assert.ok(
    Object.values(handles).every((n) => n === 0),
    JSON.stringify(handles),
  )
  await page.close()
}
async function tool(id, phase) {
  await click('apps-' + id)
  await page.waitForFunction((v) => window.__habitat.roomApps?.phase === v, phase)
  await wait()
}
function compare(name, a, b) {
  const delta = Object.fromEntries(Object.keys(a.counts).map((k) => [k, b.counts[k] - a.counts[k]]))
  metrics.renders.push({ name, before: a.counts, after: b.counts, delta })
  for (const [key, value] of Object.entries(delta))
    if (key !== 'repaint') assert.equal(value, 0, name + ' ' + key)
  console.log('live', name, delta)
}
async function fit(name) {
  const s = await live(),
    g = s.garment
  metrics.checks[name] = s
  assert.ok(g && g.method === 'L1' && !g.nativeSatin && g.minSignedClearanceMm >= 0, JSON.stringify(g))
  assert.equal(s.digest, gnrBinding.meshDigest)
  return s
}
const [house, sample] = installed
async function dress(g, record = true) {
  const base = await live()
  await tool(garmentId(g), 'preview')
  const draft = await fit('preview-' + g.id)
  assert.equal(draft.id, g.id)
  await tool('adopt', 'idle')
  const adopted = await fit(g.id)
  assert.equal(adopted.id, g.id)
  assert.equal(adopted.revision, base.revision + 1)
  if (record) compare(g.id, base, adopted)
}
async function move(key) {
  const before = await page.evaluate(() => window.__habitat.stage.motion.events.at(-1)?.id)
  await click('motion-' + key)
  await page.waitForFunction((last) => {
    const m = window.__habitat.stage.motion
    return m.events.at(-1)?.id !== last && !m.active && !m.pending && m.report?.epoch === m.frame?.epoch
  }, before)
  await wait()
  const m = await page.evaluate(() => window.__habitat.stage.motion)
  assert.ok(!m.events.at(-1)?.reason, JSON.stringify(m.events.at(-1)))
  if (key === 'crossL' || key === 'swap') {
    assert.equal(m.frame.pose, key === 'crossL' ? 'crossL' : 'crossR')
    assert.equal(m.frame.stack?.upperW, 1)
  }
  if (key === 'stand' || key === 'walk') assert.equal(m.frame.phase, 'standing')
  if (key === 'sit') assert.equal(m.frame.phase, 'seated')
  console.log(key, (await fit(key)).garment.gapMm)
}
async function wind() {
  await click('apps-breeze')
  const parts = []
  for (const [j, dir] of [1, -1].entries()) {
    await page.waitForFunction((dir) => {
      const g = window.__habitat.stage.guide.garment
      return g.breeze && g.tipMm * dir > (dir === 1 ? 28 : 7)
    }, dir)
    const g = (await fit('breeze-' + j)).garment
    parts.push(g)
    await snap(j === 0 ? 'breeze-a' : 'breeze-b')
  }
  await click('apps-breeze')
  await wait()
  const rest = (await live()).garment
  assert.ok(!rest.breeze && !rest.settling && rest.tipMm === 0)
  metrics.wind = {
    hemTravelMm: Math.abs(parts[0].hemMm[0] - parts[1].hemMm[0]),
    tipTravelMm: Math.abs(parts[0].tipMm - parts[1].tipMm),
    rest,
  }
  assert.ok(metrics.wind.hemTravelMm > 20 && metrics.wind.tipTravelMm > 20)
  metrics.quiet.push(await measureQuiet(page))
}
// Set a clear fitting mark with the public World IR editor. This is part
// of the recipient's scene, not a hidden offset or an erased chair.
async function fittingMark(p) {
  await p.click('#world-open')
  await p.waitForSelector('.world-blueprint')
  if (!(await p.locator('#world-ir').isVisible())) await p.locator('.world-blueprint > summary').click()
  const area = p.locator('#world-ir')
  const ir = JSON.parse(await area.inputValue())

  ir.world.character.pose = { x: 0.8, z: 0.2, yaw: 2.6 }
  metrics.fittingMark = ir.world.character.pose
  await area.fill(JSON.stringify(ir, null, 2))
  await p.click('#world-compile')
  await p.waitForFunction(
    () =>
      document.querySelector('#world-enter:not([hidden]):enabled') ||
      document.querySelector('#world-status.hot')?.textContent.trim() ||
      window.__habitat?.spec?.character?.pose?.x === 0.8,
  )
  const err = await p
    .locator('#world-status.hot')
    .textContent({ timeout: 100 })
    .catch(() => '')
  if (err) throw Error(err)
  if (await p.isVisible('#world-enter')) await p.click('#world-enter')
  await p.waitForFunction(() => window.__habitat?.spec?.character?.pose?.x === 0.8)
  if (await p.isVisible('#sheet[open]')) await p.keyboard.press('Escape')
  await p.waitForSelector('#sheet', { state: 'hidden' })
  await waitForHabitat(p)
}
async function fullView() {
  await click('apps-garment-view')
  await wait()
}
try {
  await page.goto(site.url + 'habitat.html?diagnostics#seaside-residence')
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await fittingMark(page)
  await click('companion')
  await click('select-gnm-real')
  await page.waitForFunction(() => window.__habitat.stage.guide?.format === 'GNR1')
  await click('companion-close')
  await wait()
  await click('room-apps-open')
  await click('apps-mirror')
  await page.waitForSelector('#apps-' + garmentId(house))
  await wait()
  await dress(house)
  // Compare the same view and record the cost of revealing new background
  // objects separately. Moving this camera alone can compile a BasicMaterial.
  const wide = await live()
  await click('apps-view-lip')
  await wait()
  const before = await live()
  metrics.firstLensCompiles = before.counts.compileShader - wide.counts.compileShader
  await tool('finish-pack-rose-soiree', 'preview')
  await tool('adopt', 'idle')
  const rose = await fit('rose-soiree')
  assert.equal(rose.appearance.lipFinish, 'gloss')
  assert.equal(rose.appearance.hosiery, 'sheer15')
  assert.equal(rose.appearance.lustre, 'pearl')
  compare('rose-soiree', before, rose)
  await click('apps-view-room')
  await wait()
  if (!software) {
    await click('apps-view-neckline')
    await wait()
    await snap('neckline-closeup')
    await click('apps-view-room')
    await click('apps-close')
    await click('companion')
    await click('look-nav-wardrobe')
    await click('companion-view-full')
    await wait()
    await snap('refit-base')
    const base = await fit('base')
    await click('garment-plus10')
    await wait()
    const larger = await fit('plus10')
    assert.ok(Math.abs(larger.garment.widthMm.waist - base.garment.widthMm.waist - 20) < 0.1)
    await snap('refit-plus10mm')
    await click('look-cancel')
    await click('companion-close')
    await click('room-apps-open')
    await click('apps-mirror')
    await fullView()
    await snap('standing')
    await wind()
  }
  await click('apps-motion')
  await page.waitForSelector('#motion-sit')
  if (!software) await move('walk')
  await move('sit')
  await move('crossL')
  await snap('seated-cross')
  if (!software) {
    await move('swap')
    await snap('swapped')
    if (photos) {
      await click('motion-side')
      await wait()
      await snap('seated-profile')
    }
  }
  await move('stand')
  // Return to the fitting mark via the actual history, keeping the
  // wardrobe and finishes. The portable file opens away from the chair.
  await click('apps-hide')
  for (
    let i = 0;
    i < 6 && (await page.evaluate(() => !!window.__habitat.spec.character.posture));
    i++
  ) {
    const rev = await page.evaluate(() => window.__habitat.revision)
    await click('undo')
    await page.waitForFunction((last) => window.__habitat.revision !== last, rev)
    await wait()
  }
  assert.ok(!(await page.evaluate(() => window.__habitat.spec.character.posture)))
  await click('room-apps-open')
  await click('apps-mirror')
  await fullView()
  await wait()
  if (sample) {
    await dress(sample)
    await fullView()
    await snap('community-swap')
    await snap('wardrobe', false)
    await click('apps-hide')
    await click('undo')
    await page.waitForFunction((id) => window.__habitat.stage.guide.garment?.id === id, house.id)
    await click('redo')
    await page.waitForFunction((id) => window.__habitat.stage.guide.garment?.id === id, sample.id)
    metrics.undoRedo = true
  } else await click('apps-hide')
  await wait()
  await click('export')
  const share = page.locator('#sheet[open] #share-download:enabled')
  await share.click({ trial: true })
  const [download] = await Promise.all([page.waitForEvent('download'), share.click()])
  await download.saveAs(file)
  metrics.bytes = (await stat(file)).size
  await close()
  page = await create(true)
  await page.goto(pathToFileURL(file).href + '?diagnostics')
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.format === 'GNR1')
  await wait()
  const reopened = await fit('reopened')
  const active = sample ?? house
  assert.equal(reopened.id, active.id)
  assert.deepEqual(reopened.appearance, rose.appearance)
  await click('room-apps-open')
  await click('apps-mirror')
  await page.waitForSelector('#apps-' + garmentId(active))
  if (!software) {
    await fullView()
    await snap('offline-replay')
    await click('apps-motion')
    await move('walk')
    await click('apps-mirror')
  }
  await click('apps-hide')
  await click('inspect')
  await click('plugins')
  await page.locator('[data-toggle="' + garmentId(active) + '"]').click()
  await page.waitForFunction(() => !window.__habitat.stage.guide.garment)
  await click('hide')
  await click('room-apps-open')
  await click('apps-mirror')
  assert.equal(await page.locator('#apps-' + garmentId(active)).count(), 0)
  metrics.disabled = active.id
  await click('apps-hide')
  await close()
  if (!software) {
    // The production showcase resolves installed titles locally. Exercise
    // this path separately from the opt-in development model.
    page = await create()
    await page.goto(site.url + 'habitat.html?diagnostics#dusk-showcase')
    await page.waitForFunction(() => document.getElementById('dusk')?.dataset.ready)
    await wait()
    const portable = join(out, 'Forma-Dusk.html')
    const [saved] = await Promise.all([page.waitForEvent('download'), click('dusk-share')])
    await saved.saveAs(portable)
    metrics.duskBytes = (await stat(portable)).size
    await close()
    page = await create(true)
    await page.goto(pathToFileURL(portable).href + '?diagnostics')
    await page.waitForFunction(() => document.getElementById('dusk')?.dataset.ready)
    await wait()
    const text = '帮我换上「' + active.title + '」这件礼服。'
    await page.fill('#dusk input', text)
    await page.press('#dusk input', 'Enter')
    await page.waitForFunction(() => window.__habitat.showcase.attempts.length > 0)
    await wait()
    const turn = await page.evaluate(() => window.__habitat.showcase.attempts.at(-1))
    assert.equal(turn.source, 'local_rule', JSON.stringify(turn))
    assert.equal(turn.id, garmentId(active) + '.wear')
    assert.equal(turn.turns.length, 0)
    assert.equal((await fit('local-rule')).id, active.id)
    await snap('dusk-dress', false)
    metrics.localRule = { text, turn }
    await close()
  }
  assert.deepEqual(metrics.errors, [])
  assert.deepEqual(metrics.http, [])
  console.log('garment room', metrics.bytes, metrics.quiet, metrics.disabled)
} catch (err) {
  console.log('garment error', err.message, metrics.errors, await live().catch(() => null))
  await page.screenshot({ path: join(out, 'problem.png'), timeout: 3500 }).catch(() => {})
  throw err
} finally {
  await writeFile(join(out, 'metrics.json'), JSON.stringify(metrics, null, 2))
  await browser.close()
  await site.close()
}
