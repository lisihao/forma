/** Exercise the production /forma/ build. All downloadable bytes come from
 * loopback fixtures or intercepted public API responses. No live model registry. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { splatFixtures } from './splat-format-fixtures.mjs'
import { requiredHabitatResources } from '../dist/composer.mjs'

const scratch = resolve('.local/q4c1-tail')
const out = resolve('deliverables/Habitat-Q4C1-HandsOn')
await mkdir(scratch, { recursive: true })
await mkdir(out, { recursive: true })
const captures = await mkdtemp(join(scratch, 'remote-'))
const original = await readFile('public/plugins/actor-splat-gnm/selfcheck.spz')
const spz = gzipSync(gunzipSync(original), { level: 1 })
assert.notDeepEqual(spz, original)
const rig = {
  format: 'forma.splat-companion.v1',
  count: 3600,
  attribution: { author: 'Forma 本地 HTTP 自检', license: 'MITNC-1.0' },
  bones: [{ name: 'torso', pivot: [0, 0.9, 0], weights: [[0, 3600, 1]] }],
}
const originalVRM = await readFile('public/plugins/actor-vrm/atelier.vrm')
// Give a legitimate local test model a distinct GLB JSON chunk. Verifying
// the archive against the original now detects accidental replacement.
const boundary = 20 + originalVRM.readUInt32LE(12)
const glb = Buffer.concat([
  originalVRM.subarray(0, boundary),
  Buffer.from('    '),
  originalVRM.subarray(boundary),
])
glb.writeUInt32LE(glb.length, 8)
glb.writeUInt32LE(boundary - 16, 12)
const files = {
  'companion.spz': spz,
  'splat-rig.json': Buffer.from(JSON.stringify(rig)),
  'companion.SpLaT-RiG.JsOn': Buffer.from(JSON.stringify(rig)),
  'test.vrm': glb,
  'test.glb': glb,
  'blocked.spz': spz,
  'slow.spz': spz,
  ...(process.argv.includes('--formats') ? splatFixtures() : {}),
}
const work = await mkdtemp(join(out, '.remote-'))
const requests = []
// A second origin simulates a signed object-store redirect. Only its
// origin is allowed in the reopened player's connection policy.
const cdn = createServer((req, res) => {
  if (req.url !== '/temporary?signature=DO-NOT-PERSIST') return res.writeHead(404).end()
  res
    .writeHead(200, { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*' })
    .end(spz)
})
await new Promise((done, fail) => cdn.once('error', fail).listen(0, '127.0.0.1', done))
const destination = 'http://127.0.0.1:' + cdn.address().port
const server = createServer((req, res) => {
  const name = req.url.slice(1)
  requests.push({
    name,
    auth: !!(req.headers.authorization || req.headers.cookie || req.headers.referer),
  })
  if (name === 'redirect.spz?raw=1')
    return res
      .writeHead(302, {
        'Access-Control-Allow-Origin': '*',
        Location: destination + '/temporary?signature=DO-NOT-PERSIST',
      })
      .end()
  if (!Object.hasOwn(files, name)) return res.writeHead(404).end()
  if (name !== 'blocked.spz') res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Content-Type', /\.json$/i.test(name) ? 'application/json' : 'application/octet-stream')
  res.setHeader('Content-Length', files[name].length)
  res.setHeader('Cache-Control', 'no-store')
  if (name === 'slow.spz') return setTimeout(() => res.end(files[name]), 1500)
  res.end(files[name])
})
await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
const base = 'http://127.0.0.1:' + server.address().port + '/'
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = {
  chrome: browser.version(),
  quiet: {},
  errors: [],
  formats: [],
  captures,
  offlineRequests: [],
  requests,
  negative: [],
}
const online = site.url + 'habitat.html?diagnostics#project-island'
const click = (p, selector) => p.locator(selector).first().click()
const fileslot = (html, id) => JSON.parse(html.split('id="' + id + '">')[1].split('</script>')[0])
const sparkRequests = () => [...site.requests].filter((url) => url.includes('/spark.module-'))
const metrics = (p) => p.evaluate(() => ({ ...window.liveGL }))
let lastPage
async function page({
  mobile = false,
  offline = false,
  negative = false,
  file = 'reference.html',
} = {}) {
  const p = (lastPage = await browser.newPage({
    locale: 'zh-CN',
    acceptDownloads: true,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  }))
  p.setDefaultTimeout(20000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  if (offline) await p.context().setOffline(true)
  p.on('pageerror', (e) => report.errors.push(e.message.slice(0, 260)))
  p.on('console', (e) => {
    if (e.type() !== 'error') return
    const expected =
      negative && (/CORS policy/.test(e.text()) || /blocked\.spz$/.test(e.location().url))
    ;(expected ? report.negative : report.errors).push(e.text().slice(0, 260))
  })
  p.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    if (offline && !p.permitLoad) report.offlineRequests.push(r.url())
    if (
      !r.url().startsWith(site.url) &&
      !r.url().startsWith(base) &&
      !r.url().startsWith(destination + '/') &&
      !p.intercepts?.some((s) => r.url().startsWith(s))
    )
      report.errors.push('Unexpected request ' + r.url())
  })
  await p.goto(offline ? pathToFileURL(join(work, file)).href + '?diagnostics' : online)
  if (!offline) await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await waitForHabitat(p)
  return p
}
async function capture(p, name) {
  const overflow = await p.evaluate(() => {
    const panel = document.querySelector('#companion-panel')
    return Math.max(
      document.documentElement.scrollWidth - innerWidth,
      document.documentElement.scrollHeight - innerHeight,
      panel.hidden ? 0 : panel.scrollWidth - panel.clientWidth,
    )
  })
  assert.equal(overflow, 0, name)
  return p.screenshot({ path: join(captures, name + '.png'), scale: 'css', animations: 'disabled' })
}
async function enter(p, url, rigUrl) {
  if (!(await p.locator('#remote-companion').evaluate((d) => d.open)))
    await click(p, '#remote-companion summary')
  await p.locator('#remote-url').fill('')
  await p.locator('#remote-url').focus()
  await p.keyboard.insertText(url)
  if (rigUrl) await p.locator('#remote-rig-url').fill(rigUrl)
  await click(p, '#remote-load')
}
async function loaded(p, url) {
  await p.waitForFunction((url) => {
    const input = document.querySelector('#remote-url')
    const guide = window.__habitat.stage.guide
    return (
      input?.value === url &&
      guide?.ready &&
      !guide.selfcheck &&
      document.querySelector('#remote-source')?.textContent.includes('远程引用') &&
      !document.querySelector('#remote-load').disabled
    )
  }, url)
  await waitForHabitat(p)
  return p.evaluate(() => window.__habitat.stage.guide)
}
async function quiet(p, name) {
  report.quiet[name] = await measureQuiet(p)
  console.log(name, report.quiet[name])
}
async function angles(p, prefix) {
  const frames = [],
    directions = []
  for (const name of ['full', 'face', 'back']) {
    await click(p, '#companion-view-' + name)
    await quiet(p, prefix + '-' + name)
    assert.equal(await p.locator('#companion-view-' + name).getAttribute('aria-pressed'), 'true')
    const frame = await capture(p, prefix + '-' + name)
    assert.ok(!frames.some((b) => b.equals(frame)))
    frames.push(frame)
    directions.push(await p.evaluate(() => window.__habitat.stage.navigation.direction))
  }
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)
  assert.ok(dot(directions[0], directions[1]) > 0.99 && dot(directions[0], directions[2]) < -0.99)
}
async function save(p, name, kind, withRig = false) {
  await click(p, '#export')
  if (kind)
    assert.match(
      await p.locator('#panel [role=status]').last().textContent(),
      /远程引用.*只保存公开链接/,
    )
  if (name === 'reference') await capture(p, 'remote-share')
  const [d] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  const path = join(work, name + '.html')
  await d.saveAs(path)
  const html = await readFile(path, 'utf8')
  const ref = fileslot(html, 'forma-remote-companion')
  if (kind) {
    assert.deepEqual(ref, {
      format: 'forma.remote-companion.v1',
      url: base + kind,
      ...(withRig ? { rigUrl: base + 'splat-rig.json' } : {}),
    })
    const via = kind.includes('redirect') ? ' ' + destination : ''
    assert.ok(html.includes('connect-src blob: data: ' + base.slice(0, -1) + via + ';'))
    assert.doesNotMatch(html, /DO-NOT-PERSIST|temporary\?signature/)
  } else {
    assert.equal(ref, null)
    assert.ok(!html.includes(base.slice(0, -1)))
  }
  if (html.includes('id="forma-splat-companion">'))
    assert.equal(fileslot(html, 'forma-splat-companion'), null)
  assert.ok(!html.includes(spz.toString('base64')) && !html.includes(glb.toString('base64')))
  assert.ok(!html.includes(rig.attribution.author))
  const key = '/plugins/actor-vrm/atelier.vrm'
  const files = fileslot(html, 'forma-world-resources')
  const snapshot = fileslot(html, 'portable')
  const required = requiredHabitatResources(snapshot, html)
  for (const path of required) assert.ok(files[path], 'missing declared resource ' + path)
  if (required.includes(key)) assert.deepEqual(decodeResource(files[key], key), originalVRM)
  else assert.equal(files[key], undefined, 'unselected stock VRM should not be included')
  assert.ok(!html.includes('id="forma-stock-vrm">'))
  return Buffer.byteLength(html)
}
async function primary() {
  const p = await page()
  await click(p, '#companion')
  await p.locator('#remote-companion').waitFor({ state: 'visible' })
  await waitForHabitat(p)
  assert.equal(sparkRequests().length, 0)
  // Compare the same re-mounted actor, camera and portrait lighting. The
  // initial world actor has also compiled the outdoor-only material variants.
  await click(p, '#select-turntable')
  await p.waitForFunction(() => window.__habitat.stage.guide?.frame)
  await click(p, '#select-anime-code')
  await p.waitForFunction(() => window.__habitat.stage.guide?.preset)
  await waitForHabitat(p)
  await angles(p, 'portrait')
  const before = await metrics(p)
  await enter(p, base + 'companion.spz', base + 'splat-rig.json')
  const actor = await loaded(p, base + 'companion.spz')
  assert.equal(actor.count, 3600)
  assert.equal(actor.selfcheck, false)
  assert.equal(actor.rig.attribution.author, rig.attribution.author)
  assert.equal(sparkRequests().length, 1)
  assert.deepEqual(
    requests.map((r) => r.name),
    ['companion.spz', 'splat-rig.json'],
  )
  report.formats.push('spz+rig')
  await angles(p, 'remote')
  await click(p, '#select-anime-code')
  await p.waitForFunction(() => window.__habitat.stage.guide?.preset)
  await waitForHabitat(p)
  await click(p, '#companion-view-back')
  await waitForHabitat(p)
  report.gl = { before, after: await metrics(p) }
  assert.deepEqual(report.gl.after, before)
  await click(p, '#select-splat-gnm')
  await loaded(p, base + 'companion.spz')
  assert.equal(requests.length, 2, 'session reuse')
  await click(p, '#companion-close')
  await waitForHabitat(p)
  report.exportBytes = await save(p, 'reference', 'companion.spz', true)
  await p.close()
  const f = await page({ offline: true })
  assert.equal(await f.evaluate(() => navigator.onLine), false)
  assert.equal(await f.evaluate(() => window.__habitat.stage.guide), undefined)
  await click(f, '#companion')
  await f.locator('#remote-load').waitFor({ state: 'visible' })
  assert.match(await f.locator('#remote-source').textContent(), /尚未联网/)
  await quiet(f, 'pending')
  await capture(f, 'remote-pending')
  await click(f, '#companion-close')
  await save(f, 'pending', 'companion.spz', true)
  assert.deepEqual(report.offlineRequests, [])
  f.permitLoad = true
  await f.context().setOffline(false)
  await click(f, '#companion')
  await click(f, '#remote-waiting button')
  const back = await loaded(f, base + 'companion.spz')
  assert.equal(back.rig.attribution.author, rig.attribution.author)
  await quiet(f, 'reconnected')
  await click(f, '#companion-close')
  await save(f, 'reconnected', 'companion.spz', true)
  await click(f, '#companion')
  await click(f, '#splat-reset')
  await f.waitForFunction(() => window.__habitat.stage.guide?.selfcheck)
  await click(f, '#companion-close')
  await save(f, 'reset')
  await f.close()
}
async function redirects() {
  const address = 'redirect.spz?raw=1'
  const p = await page()
  await click(p, '#companion')
  await p.locator('#remote-companion').waitFor()
  await enter(p, base + address)
  assert.equal((await loaded(p, base + address)).count, 3600)
  await click(p, '#companion-close')
  await save(p, 'redirect', address)
  await p.close()
  const f = await page({ offline: true, file: 'redirect.html' })
  assert.equal(await f.evaluate(() => window.__habitat.stage.guide), undefined)
  await save(f, 'redirect-pending', address)
  assert.deepEqual(report.offlineRequests, [])
  f.permitLoad = true
  await f.context().setOffline(false)
  await click(f, '#companion')
  await click(f, '#remote-load')
  assert.equal((await loaded(f, base + address)).count, 3600)
  await click(f, '#companion-close')
  await save(f, 'redirect-reloaded', address)
  await f.close()
  report.cdn = 'reconnected'
}
async function formats() {
  const p = await page()
  await click(p, '#companion')
  await p.locator('#remote-companion').waitFor()
  for (const ext of ['ply', 'splat', 'sog', 'rad', 'vrm', 'glb']) {
    if (!files['test.' + ext]) continue
    const input = base + 'test.' + ext
    await enter(p, input)
    const actor = await loaded(p, input)
    if (ext === 'glb') assert.equal(actor.format, 'glb')
    else if (ext === 'vrm') assert.ok(actor.vrm)
    else assert.equal(actor.count, 256)
    await click(p, '#companion-view-full')
    await quiet(p, ext)
    await capture(p, 'remote-' + ext)
    if (ext === 'vrm') {
      await click(p, '#companion-view-face')
      await waitForHabitat(p)
      await capture(p, 'remote-vrm-face')
    }
    report.formats.push(ext)
    if (ext === 'glb' || ext === 'vrm') {
      await click(p, '#companion-close')
      await waitForHabitat(p)
      await save(p, ext, 'test.' + ext)
      await click(p, '#companion')
    }
  }
  await p.close()
}
async function mobile() {
  const p = await page({ mobile: true })
  await click(p, '#companion')
  await click(p, '#select-splat-gnm')
  await p.locator('#remote-url').waitFor()
  await enter(p, base + 'companion.SpLaT-RiG.JsOn')
  const actor = await loaded(p, base + 'companion.spz')
  assert.equal(actor.rig.attribution.author, rig.attribution.author)
  assert.equal(actor.canManipulate, false)
  assert.match(await p.locator('#splat-source').textContent(), /右臂或掌心数据不完整/)
  await click(p, '#companion-view-full')
  await quiet(p, 'narrow')
  await capture(p, 'remote-mobile')
  await p.close()
}
async function unavailable() {
  const p = await page({ negative: true })
  await click(p, '#companion')
  await p.locator('#remote-companion').waitFor()
  await enter(p, base + 'unknown.rig')
  await p.locator('#remote-status').filter({ hasText: '未发现受支持' }).waitFor()
  await enter(p, base + 'blocked.spz')
  await p.locator('#remote-status').filter({ hasText: 'CORS' }).waitFor()
  await capture(p, 'remote-cors')
  assert.ok(await p.evaluate(() => window.__habitat.stage.guide.preset))
  await enter(p, base + 'slow.spz')
  await click(p, '#remote-cancel')
  await p.locator('#remote-status').filter({ hasText: '已取消' }).waitFor()
  await enter(p, base + 'slow.spz')
  await click(p, '#select-vrm')
  await p.waitForFunction(() => window.__habitat.stage.guide?.vrm)
  await waitForHabitat(p)
  assert.equal(await p.evaluate(() => window.__habitat.spec.character.actor), 'vrm')
  assert.equal(await p.locator('#remote-url').inputValue(), '')
  assert.ok(report.negative.some((t) => t.includes('CORS policy')))
  await p.close()
}
async function repository() {
  const p = await page()
  await click(p, '#companion')
  await p.locator('#remote-companion').waitFor()
  const sha = '2'.repeat(40)
  const api = 'https://api.github.com/repos/fixture/avatars'
  const raw = 'https://raw.githubusercontent.com/fixture/avatars/' + sha + '/people/'
  const hf = 'https://huggingface.co/'
  const calls = []
  p.intercepts = [api, raw, hf]
  const routes = new Map([
    [api, { default_branch: 'main' }],
    [api + '/commits/main', { sha }],
    [
      api + '/git/trees/' + sha + '?recursive=1',
      {
        tree: ['sample.spz', 'splat-rig.json', 'private.rig', 'example.vrm', 'still.glb'].map(
          (name) => ({ path: 'people/' + name, type: 'blob' }),
        ),
      },
    ],
    [raw + 'sample.spz', spz],
    [raw + 'splat-rig.json', rig],
    [
      hf + 'api/models/fixture/empty/tree/main?recursive=true&limit=1000',
      [{ type: 'file', path: 'unknown.rig' }],
    ],
    [
      hf + 'api/models/fixture/avatars/tree/main?recursive=true&limit=1000',
      [{ type: 'file', path: 'actor.spz' }],
    ],
    [hf + 'fixture/avatars/resolve/main/actor.spz', spz],
  ])
  for (const host of p.intercepts)
    await p.route(host + '**', (route) => {
      const url = route.request().url()
      const body = routes.get(url)
      calls.push(url)
      return route.fulfill({
        status: body ? 200 : 400,
        headers: { 'access-control-allow-origin': '*' },
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}),
      })
    })
  await enter(p, 'https://github.com/fixture/avatars')
  await p.locator('#remote-results [data-kind=spz]').waitFor()
  assert.equal(await p.locator('#remote-results button').count(), 4)
  assert.equal(calls.length, 3)
  await capture(p, 'remote-discovery')
  await click(p, '#remote-results [data-kind=spz]')
  assert.equal((await loaded(p, raw + 'sample.spz')).rig.attribution.author, rig.attribution.author)
  await enter(p, hf + 'fixture/empty')
  await p.locator('#remote-status').filter({ hasText: '未发现受支持' }).waitFor()
  assert.equal(
    await p.evaluate(() => window.__habitat.stage.guide.rig.attribution.author),
    rig.attribution.author,
  )
  await enter(p, hf + 'fixture/avatars')
  await click(p, '#remote-results [data-kind=spz]')
  assert.equal((await loaded(p, hf + 'fixture/avatars/resolve/main/actor.spz')).rig, null)
  assert.deepEqual(calls, [...routes.keys()])
  report.mockedRepositoryRequests = calls.length
  await p.close()
}

console.log(captures)
try {
  const cases = { primary, formats, mobile, unavailable, repository, redirects }
  for (const which of process.env.FORMA_CASE?.split(',') ?? Object.keys(cases)) {
    console.log(which)
    await cases[which]()
  }
  assert.equal(
    requests.some((r) => r.auth),
    false,
  )
  assert.deepEqual(site.errors, [])
  assert.deepEqual(report.errors, [])
  console.log('PASS', report.formats, report.exportBytes, report.gl)
} catch (e) {
  if (lastPage && !lastPage.isClosed()) {
    console.log(
      await lastPage.evaluate(() => ({
        guide: window.__habitat?.stage?.guide,
        status: document.querySelector('#remote-status')?.textContent,
        error: document.querySelector('#feedback')?.textContent,
      })),
    )
    await lastPage.screenshot({ path: join(captures, 'failure.png'), scale: 'css' })
  }
  console.error(report.errors)
  throw e
} finally {
  await writeFile(join(captures, 'report.json'), JSON.stringify(report, null, 2))
  await browser.close()
  await Promise.all([
    site.close(),
    new Promise((done) => server.close(done)),
    new Promise((done) => cdn.close(done)),
    rm(work, { recursive: true, force: true }),
  ])
}
