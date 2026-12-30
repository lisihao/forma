// Explicitly tests RELIEF only. This is not the product acceptance test for solid models.
// Only the local Apple planner and ONNX estimator see the selected image.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { designMiddleware } from './middleware.ts'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'

const custom = !!process.env.FORMA_SAMPLE_IMAGE
const out = resolve(custom ? 'test-results/photo-local' : 'test-results/photo-public')
await mkdir(out, { recursive: true, mode: 0o700 })
let img, mime
const canary = 'private-brief-6281'
const brief = process.env.FORMA_SAMPLE_BRIEF || '请依据照片做一件可摆在桌上的展示品。'
const mailCalls = []
async function mail(args) {
  if (args.includes('search')) {
    mailCalls.push('search')
    return JSON.stringify({
      messages: [{ id: 'msg_1', subject: '设计委托', from: canary, date: '2026-12-30' }],
    })
  }
  if (args.includes('get')) {
    mailCalls.push('get')
    return JSON.stringify({
      message: {
        id: 'msg_1',
        payload: {
          parts: [
            { mimeType: 'text/plain', body: { data: Buffer.from(brief).toString('base64url') } },
            {
              filename: 'sample.' + mime.split('/')[1],
              mimeType: mime,
              body: { attachmentId: 'att_1', size: img.length },
            },
          ],
        },
      },
    })
  }
  assert.ok(args.includes('attachment') && args.includes('att_1'))
  mailCalls.push('attachment')
  await writeFile(args.find((a) => a.startsWith('--out=')).slice(6), img, { mode: 0o600 })
  return '{}'
}
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 5548, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'mail-transport-for-check',
      enforce: 'pre',
      configureServer(s) {
        s.middlewares.use(designMiddleware({ mail }))
      },
    },
  ],
})
let browser, page
const stats = {
  mail: 'synthetic',
  scope: 'relief',
  model: 'real_model',
  mailCalls,
  external: 0,
  offlineHttp: 0,
  errors: [],
}
const shot = async (p, name) => {
  await waitForHabitat(p)
  await p.screenshot({ path: out + '/' + name + '.png' })
}
async function open(url, mobile = false) {
  const offline = url.startsWith('file:')
  const p = await browser.newPage({
    offline,
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  page = p
  await instrumentLifetime(p)
  await instrumentGL(p)
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => {
    stats.errors.push(e.message.slice(0, 200))
    console.error(e.message.slice(0, 200))
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      stats.errors.push(m.text().slice(0, 200))
      console.error(m.text().slice(0, 200))
    }
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) {
      if (offline) stats.offlineHttp++
      if (!r.url().startsWith('http://127.0.0.1:5548/')) stats.external++
    }
  })
  await p.route('**/*', (route) =>
    /^https?:/.test(route.request().url()) &&
    !route.request().url().startsWith('http://127.0.0.1:5548/')
      ? route.abort()
      : route.continue(),
  )
  await p.goto(url)
  await waitForHabitat(p)
  return p
}
async function save(p, id, name) {
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: 65000 }), p.click(id)])
  const dest = out + '/' + name
  await download.saveAs(dest)
  const bytes = await readFile(dest)
  for (const value of [canary, 'msg_1', 'att_1', brief, img.toString('base64')])
    assert.equal(bytes.includes(value), false, 'private source leaked')
  stats[name] = bytes.length
  return pathToFileURL(dest).href + '?diagnostics'
}
const config = (p) =>
  p.evaluate(() => {
    const { height, depth, angle, progress, stand } = window.__habitat.spec.widgets[0].config
    return { height, depth, angle, progress, stand }
  })
async function set(p, id, v) {
  await p.locator(id).evaluate((el, value) => {
    el.value = String(value)
    el.dispatchEvent(new Event('input'))
    el.dispatchEvent(new Event('change'))
  }, v)
}
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  stats.chrome = browser.version()
  if (custom) img = await readFile(process.env.FORMA_SAMPLE_IMAGE)
  else {
    // Use a single view, not all four panels of the shipped Sculta product sheet.
    const fixture = await browser.newPage()
    await fixture.goto(pathToFileURL(resolve('public/plugins/forge-sculta/espresso-pot.quad.png')).href)
    const { x, y, width } = await fixture.locator('img').boundingBox()
    img = await fixture.screenshot({
      clip: { x: x + width * 0.05, y: y + width * 0.044, width: width * 0.41, height: width * 0.43 },
    })
    await fixture.close()
  }
  mime = img[0] === 137 ? 'image/png' : img[0] === 255 ? 'image/jpeg' : 'image/webp'
  const p = await open('http://127.0.0.1:5548/habitat.html?diagnostics#seaside-residence')
  // Cancel a delayed local submission, ensuring neither a request to Gmail
  // nor a late write can occur. This probe never calls either model.
  await p.click('#design-open')
  await p.selectOption('#design-provider', 'apple')
  await p.setInputFiles('#design-file', { name: 'reference', mimeType: mime, buffer: img })
  await p.waitForSelector('.design-reference img')
  await p.check('#design-consent')
  let release, captured
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const entered = new Promise((resolve) => {
    captured = resolve
  })
  const hold = async (route) => {
    if (route.request().postDataJSON()?.op !== 'design') return route.continue()
    captured()
    await pending
    await route.fulfill({ json: { error: 'canceled' } }).catch(() => {})
  }
  await p.route('**/api/design', hold)
  await p.click('#design-submit')
  await entered
  await p.click('#design-stop')
  release()
  await p.unroute('**/api/design', hold)
  assert.equal(await p.evaluate(() => window.__habitat.spec.widgets[0].type), 'assembly')
  await p.click('#design-open')
  await p.selectOption('#design-provider', 'apple')
  await p.waitForFunction(() => document.querySelector('#design-mail').textContent.includes('合成邮件'))
  assert.equal(mailCalls.length, 0)
  await p.click('#design-mail')
  await p.fill('#design-query', 'subject:设计委托')
  await p.click('#design-search')
  await p.click('.design-rows button')
  await p.waitForSelector('.design-rows button:has-text("读取")')
  assert.deepEqual(mailCalls, ['search', 'get'])
  await p.click('.design-rows button')
  await p.waitForSelector('.design-reference img')
  await p.fill('#design-brief', brief)
  assert.equal(await p.isDisabled('#design-submit'), true)
  await p.check('#design-consent')
  await shot(p, 'selected')
  const response = p.waitForResponse(
    (r) => r.url().endsWith('/api/design') && r.request().postDataJSON()?.op === 'design',
    { timeout: 120000 },
  )
  await p.click('#design-submit')
  const { depth, proposer, elapsedMs, vision, usage, plan, error } = await (await response).json()
  if (error) throw Error(error)
  stats.design = {
    proposer,
    elapsedMs,
    vision,
    usage,
    plan,
    width: depth.width,
    rows: depth.height,
    inferenceMs: depth.inferenceMs,
    depthMs: depth.elapsedMs,
  }
  console.log('analysis', stats.design)
  assert.equal(proposer, 'apple')
  if (!custom) assert.ok(depth.width / depth.height > 0.7, 'public sample did not capture the object')
  await p.waitForSelector('#design-accept:enabled', { timeout: 20000 })
  await shot(p, 'suggestion')
  await set(p, '#design-depthPercent', 23)
  await set(p, '#design-angle', 8)
  await set(p, '#design-height', 34)
  await p.selectOption('#design-stand', 'none')
  await shot(p, 'adjusted')
  await p.click('#design-accept')
  await p.waitForSelector('#design-glb')
  assert.deepEqual(await config(p), { height: 34, depth: 23, angle: 8, progress: 3, stand: 'none' })
  await p.click('#undo')
  assert.equal(await p.evaluate(() => window.__habitat.spec.widgets[0].type), 'assembly')
  await p.click('#redo')
  await p.click('#intent-open')
  await p.fill('#intent-prompt', '主体高度改为 32 厘米，展示转角改为 6 度')
  await p.click('#intent-plan')
  await p.click('#intent-accept')
  await p.click('#intent-close')
  await p.click('[data-atelier-view="desk"]')
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  await shot(p, 'placed')
  stats.edited = await config(p)
  assert.equal(stats.edited.height, 32)
  assert.equal(stats.edited.angle, 6)
  stats.quiet = await measureQuiet(p)
  stats.metrics = await p.evaluate(() => window.__habitat.stage.metrics)
  await save(p, '#design-glb', 'Sample.glb')
  await p.click('#export')
  const link = await save(p, '#share-download', 'Sample.html')
  await p.close()
  const q = await open(link)
  assert.deepEqual(await config(q), stats.edited)
  assert.ok(await q.isHidden('#design-open'))
  await q.click('#atelier-open')
  await set(q, '#atelier-angle', 72)
  await q.click('#atelier-close')
  await shot(q, 'side')
  await q.click('#undo')
  assert.deepEqual(await config(q), stats.edited)
  await q.click('#atelier-open')
  await set(q, '#atelier-angle', 175)
  await q.click('#atelier-close')
  await shot(q, 'back')
  await q.click('#undo')
  await q.click('#assembly-back')
  assert.equal((await config(q)).progress, 2)
  await shot(q, 'geometry')
  await q.click('#assembly-next')
  await q.click('[data-atelier-view="lounge"]')
  await shot(q, 'detail')
  await q.click('[data-atelier-view="desk"]')
  stats.offlineQuiet = await measureQuiet(q)
  await save(q, '#design-glb', 'Offline.glb')
  await q.click('#export')
  const next = await save(q, '#share-download', 'Remix.html')
  await q.close()
  const phone = await open(next, true)
  await shot(phone, 'mobile')
  await phone.tap('#assembly-back')
  assert.equal((await config(phone)).progress, 2)
  await phone.tap('#assembly-next')
  assert.deepEqual(await config(phone), stats.edited)
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  stats.mobileQuiet = await measureQuiet(phone)
  assert.deepEqual(stats.errors, [])
  assert.equal(stats.offlineHttp, 0)
  assert.equal(stats.external, 0)
  console.log('relief workflow only · no full-3D acceptance', JSON.stringify(stats))
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: out + '/stopped.png' }).catch(() => {})
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-450),
    )
  }
  throw e
} finally {
  await browser?.close()
  await server.close()
  await writeFile(out + '/measures.json', JSON.stringify(stats, null, 2) + '\n')
}
