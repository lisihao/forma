// One continuous, real user path in the built player. No development services.
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from '../pages-static.mjs'
import { decodePng } from '../photoreal-ruler.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  waitForHabitat,
  measureQuiet,
} from '../habitat-gpu-check.mjs'

const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const report = process.argv.includes('--deliver') && !software && !process.env.CI
const out = resolve(process.env.OUT || '.local/showcase' + (software ? '-software' : ''))
await mkdir(out, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const metrics = {
  software,
  chrome: browser.version(),
  source: 'production_controls',
  errors: [],
  offline: [],
  quiet: [],
  handles: [],
  gpu: [],
  rimChecks: [],
}
const scripts = await Promise.all(
  (await readdir('dist/assets'))
    .filter((x) => x.endsWith('.js'))
    .map(async (name) => [name, await readFile('dist/assets/' + name, 'utf8')]),
)
const engines = scripts
  .filter(([, text]) => text.includes('particle-effect') && text.includes('radiusThickness'))
  .map(([name]) => name)
assert.ok(engines.length, 'NixieFX runtime absent')
const quick = scripts
  .filter(([, text]) => /quickjs-emscripten|QuickJSContext|quickjs-singlefile/.test(text))
  .map(([name]) => name)
const app = site.url + 'habitat.html?diagnostics#dusk-showcase'
let page
async function open(offline = false, narrow = false) {
  const p = await browser.newPage({
    viewport: narrow
      ? { width: 390, height: 844 }
      : software
        ? { width: 1100, height: 710 }
        : { width: 1600, height: 1000 },
    deviceScaleFactor: software ? 0.375 : 1,
    offline,
    hasTouch: narrow,
    isMobile: narrow,
  })
  p.setDefaultTimeout(software ? 90000 : 30000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    const api = WebGL2RenderingContext.prototype
    window.compiles = { compileShader: 0, linkProgram: 0 }
    for (const k of Object.keys(window.compiles)) {
      const run = api[k]
      api[k] = function (...args) {
        window.compiles[k]++
        return run.apply(this, args)
      }
    }
  })
  p.on('pageerror', (e) => metrics.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') metrics.errors.push(m.text().slice(0, 550))
  })
  if (offline)
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) metrics.offline.push(r.url())
    })
  return p
}
const shot = async (name) => {
  if (report) await page.screenshot({ path: join(out, name + '.png') })
}
// Fixed floor shot, normalized to both test viewports. The band covers the
// upper rim of both casts, excluding the actor's hair and the control bar.
// A clipped additive veil must never leave a trail of pure-black pixels.
function rimPixels(png) {
  const { data, width, height } = decodePng(png)
  const columns = new Set()
  let black = 0
  for (let y = Math.floor(height * 0.255); y < height * 0.615; y++) {
    for (let x = Math.floor(width * 0.415); x < width * 0.835; x++) {
      const i = (y * width + x) * 4
      if ((data[i] | data[i + 1] | data[i + 2]) === 0) {
        black++
        columns.add(x)
      }
    }
  }
  return { black, columns: columns.size, width }
}
async function checkRim(name, at) {
  await page.waitForFunction((at) => {
    const s = window.__habitat.showcase.sample
    return (
      document.getElementById('dusk').dataset.phase === 'casting' && s?.elapsed >= at && s.energy > 0.95
    )
  }, at)
  const image = await page.screenshot({ type: 'png' })
  const pixel = rimPixels(image)
  metrics.rimChecks.push({ name, ...pixel })
  if (report) await writeFile(join(out, name + '.png'), image)
  assert.ok(
    pixel.columns < Math.max(5, pixel.width * 0.01),
    name + ' black rim: ' + JSON.stringify(pixel),
  )
}
async function close() {
  metrics.quiet.push(await measureQuiet(page))
  const handles = await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return { ...window.liveGL }
  })
  metrics.handles.push(handles)
  assert.equal(Object.keys(handles).length, 10)
  assert.ok(
    Object.values(handles).every((v) => v === 0),
    JSON.stringify(handles),
  )
  await page.close()
}
const ready = () =>
  page.waitForFunction(() => document.getElementById('dusk')?.dataset.ready === 'true')
const live = () => page.evaluate(() => window.__habitat.showcase)
const readLook = () =>
  page.evaluate(() => {
    const { counts, values, programs } = window.__habitat.stage.guide.aesthetic
    return { counts, values, programs, ...window.compiles }
  })
const phase = (p) =>
  page.waitForFunction((p) => document.querySelector('#dusk')?.dataset.phase === p, p)
async function command(key, until = 'idle') {
  const n = (await live()).attempts.length
  if (key.startsWith('#')) await page.click(key)
  else {
    await page.fill('#dusk input', key)
    await page.press('#dusk input', 'Enter')
  }
  await page.waitForFunction((n) => window.__habitat.showcase.attempts.length > n, n)
  const state = await live()
  assert.ok(!state.attempts.at(-1).error, JSON.stringify(state.attempts.at(-1)))
  await phase(until)
  return state
}
async function draw() {
  await command('#dusk-draw', 'drawing')
  const { width: w, height: h } = page.viewportSize()
  // Draw a foreshortened stroke in CSS coordinates. This does not supply a
  // radius or world position to the application.
  const xy = (i) => [
    w * (0.626 + 0.141 * Math.cos((Math.PI * 2 * i) / 48)),
    h * (0.604 + 0.119 * Math.sin((Math.PI * 2 * i) / 48)),
  ]
  await page.mouse.move(...xy(0))
  await page.mouse.down()
  for (let i = 1; i <= 48; i++) {
    await page.mouse.move(...xy(i))
    if (i === 43) await shot('ground-ring')
  }
  await page.mouse.up()
  await checkRim('spell', 1.36)
  await phase('idle')
  const { sample, last } = await live()
  assert.ok(
    last?.radius > 0.16 && sample.peak > 0 && sample.energy === 0,
    JSON.stringify({ last, sample }),
  )
  metrics.circle = { ...sample, ...last }
}
const file = join(out, 'Forma-Studio.html')
try {
  page = await open()
  await page.goto(app)
  await ready()
  if (report) {
    await page.waitForFunction(() => window.__habitat.stage.motion?.frame?.layers[0]?.tS > 1.25)
    const pose = await page.evaluate(() => {
      const { stage, showcase } = window.__habitat,
        f = stage.motion.frame
      const [x, y, z] = showcase.intro.sun
      return {
        sun: [x, y, z],
        yaw: f.yaw,
        alignment: (Math.sin(f.yaw) * x + Math.cos(f.yaw) * z) / Math.hypot(x, z),
        clip: f.layers[0],
      }
    })
    metrics.shade = pose
    assert.ok(pose.alignment > 0.99)
    await shot('sun-facing')
  }
  await waitForHabitat(page)
  await shot('opening')
  const urls = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => e.name.split('/').at(-1)),
  )
  metrics.startup = {
    requests: urls.length,
    vfxChunks: engines,
    quickJSChunks: quick,
    vfxRequests: urls.filter((u) => engines.includes(u) || u.startsWith('vfx-nixie-')),
    quickJSRequests: urls.filter((u) => quick.includes(u)),
  }
  assert.deepEqual(metrics.startup.vfxRequests, [])
  assert.deepEqual(metrics.startup.quickJSRequests, [])
  const before = await readLook()
  await command('#dusk-look')
  await waitForHabitat(page)
  const after = await readLook()
  assert.equal(after.values.lipFinish, 'gloss')
  assert.equal(after.values.hosiery, 'sheer15')
  assert.equal(after.values.lustre, 'pearl')
  assert.equal(after.values.tint, '#ae3150')
  for (const k of ['projectIdentity', 'bodyFit', 'poiseFit', 'groomFit'])
    assert.equal(after.counts[k], before.counts[k], k)
  for (const k of ['compileShader', 'linkProgram', 'programs']) assert.equal(after[k], before[k], k)
  metrics.appearance = { before, after }
  console.log('look', JSON.stringify(metrics.appearance))
  await command('#dusk-portrait')
  await waitForHabitat(page)
  await shot('portrait')
  const portrait = await live()
  if (software) assert.equal(portrait.camera.optics, false)
  if (report && portrait.camera.capable) {
    const { sampleOptics } = await import('./measure.mjs')
    metrics.gpu = await sampleOptics(page)
  }
  console.log('portrait', portrait.camera, metrics.gpu)
  if (report) {
    // A drag anywhere on the main canvas must interrupt a running camera shot.
    await page.click('#dusk-wide')
    await page.waitForFunction(() => window.__habitat.showcase.camera.animating)
    await page.mouse.move(700, 340)
    await page.mouse.down()
    await page.mouse.move(740, 352, { steps: 3 })
    await page.mouse.up()
    assert.equal((await live()).camera.animating, false)
    await phase('idle')
    metrics.manualTakeover = true
  }
  await draw()
  assert.ok(
    (
      await page.evaluate(() =>
        performance.getEntriesByType('resource').map((e) => e.name.split('/').at(-1)),
      )
    ).some((u) => engines.includes(u)),
  )
  console.log('spell', metrics.circle)
  await command('#dusk-teach')
  const learned = await live()
  assert.deepEqual(learned.learned, learned.last)
  assert.ok(learned.tools.includes('showcase.recall'))
  await shot('taught')
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#dusk-share')])
  await download.saveAs(file)
  metrics.bytes = (await stat(file)).size
  assert.ok(metrics.bytes > 0)
  await close()
  page = await open(true)
  const offline = pathToFileURL(file).href + '?diagnostics'
  await page.goto(offline)
  await ready()
  await waitForHabitat(page)
  assert.deepEqual((await live()).learned, learned.learned)
  assert.deepEqual((await readLook()).values, after.values)
  console.log('offline ready', metrics.bytes)
  await shot('offline')
  const replay = command('再放一次星潮')
  if (report) await checkRim('offline-replay', 1.2)
  const result = await replay
  assert.equal(result.attempts.at(-1).source, 'local_rule')
  assert.deepEqual(result.last, learned.learned)
  assert.equal(result.sample.engine, 'nixie-fx@0.1.28')
  const packs = await readdir('public/plugins/showcase-packs', { withFileTypes: true }).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const expectedTools = packs
    .filter((p) => p.isDirectory())
    .map((p) => 'circle-' + p.name + '.cast')
    .sort()
  assert.deepEqual(result.tools.filter((id) => id.startsWith('circle-')).sort(), expectedTools)
  const extension = expectedTools[0]
  if (extension) {
    await page.click('#dusk-more')
    const option = '#dusk-' + extension.split('.')[0]
    assert.ok(await page.isVisible(option))
    const invocation = command(option)
    if (report) await checkRim('community', 1.1)
    const extended = await invocation
    assert.equal(extended.attempts.at(-1).id, extension)
    assert.ok(extended.sample.peak > 0 && extended.sample.energy === 0)
    metrics.community = { id: extension, ...extended.sample, palette: extended.last.palette }
  }
  await command('忘记星潮')
  assert.ok(!(await live()).learned && !(await live()).tools.includes('showcase.recall'))
  await page.click('#dusk-workbench')
  assert.ok(await page.isVisible('#export'))
  await page.click('#showcase-return')
  assert.ok(await page.isVisible('#dusk input'))
  await close()
  if (report) {
    page = await open(true, true)
    await page.goto(offline)
    await ready()
    await waitForHabitat(page)
    metrics.mobile = await page.evaluate(() => ({
      width: innerWidth,
      overflow: document.documentElement.scrollWidth > innerWidth,
      visible: [...document.querySelectorAll('#dusk button')]
        .filter((b) => b.getClientRects().length)
        .every(
          (b) => b.getBoundingClientRect().right <= innerWidth && b.getBoundingClientRect().left >= 0,
        ),
    }))
    assert.ok(!metrics.mobile.overflow && metrics.mobile.visible)
    await shot('mobile')
    await command('#dusk-portrait')
    assert.equal((await live()).camera.optics, false)
    await close()
  }
  assert.deepEqual(metrics.offline, [])
  assert.deepEqual(metrics.errors, [])
  console.log('verified', metrics.chrome, metrics.startup, metrics.quiet)
} catch (e) {
  console.log('failed', e.message, metrics.errors)
  if (page && !page.isClosed()) {
    console.log(
      await page
        .evaluate(() => [
          document.querySelector('#loading')?.textContent,
          document.querySelector('#dusk output')?.textContent,
          window.__habitat?.showcase?.attempts?.at(-1),
          window.__habitat?.pluginErrors,
        ])
        .catch(() => []),
    )
    await page.screenshot({ path: join(out, 'problem.png'), timeout: 4000 }).catch(() => {})
  }
  throw e
} finally {
  await writeFile(join(out, 'metrics.json'), JSON.stringify(metrics, null, 2))
  await browser.close()
  await site.close()
}
