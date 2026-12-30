// Independent owner of the solid-asset contract. No app-supplied verdict,
// alternate inputs, cached report, or command-line downgrade.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { designMiddleware } from '../design/middleware.ts'
import {
  waitForHabitat,
  measureQuiet,
  instrumentGL,
  instrumentLifetime,
} from '../habitat-gpu-check.mjs'
import {
  requireRoute,
  referenceCases,
  reuseGoal,
  inspectArchive,
  inspectExport,
  referenceAsset,
} from './forma-first.ts'
const root = resolve('test-results/acceptance')
await mkdir(root, { recursive: true })
const dir = await mkdtemp(join(root, 'run-'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const record = {
  scope: 'full-3d-asset-reuse',
  outcome: 'blocked',
  started: new Date().toISOString(),
  source: git('rev-parse', 'HEAD'),
  dirty: !!git('status', '--porcelain'),
  mail: 'synthetic',
  network: 0,
  calls: 0,
  errors: [],
  cases: [],
}
let browser, server, page, url, sample
const mailHistory = []
const mail = async (args) => {
  if (args.includes('search')) {
    mailHistory.push('search')
    return JSON.stringify({
      messages: [{ id: 'msg_8', subject: '样品委托', from: 'private-acceptance-marker' }],
    })
  }
  if (args.includes('get')) {
    mailHistory.push('list')
    return JSON.stringify({
      message: {
        id: 'msg_8',
        payload: {
          parts: [
            {
              mimeType: 'image/png',
              filename: 'sample.png',
              body: { attachmentId: 'ref_7', size: sample.length },
            },
          ],
        },
      },
    })
  }
  assert.ok(args.includes('attachment') && args.includes('ref_7'))
  mailHistory.push('read')
  await writeFile(args.find((a) => a.startsWith('--out=')).slice(6), sample, { mode: 0o600 })
  return '{}'
}
async function picture(key) {
  const p = await browser.newPage()
  try {
    await p.goto(pathToFileURL(resolve('public/plugins/forge-sculta/' + key + '.quad.png')).href)
    const { x, y, width } = await p.locator('img').boundingBox()
    // Use the SAME front crop as the original relief experiment in tools/design/check.mjs.
    return await p.screenshot({
      clip: { x: x + width * 0.05, y: y + width * 0.044, width: width * 0.41, height: width * 0.43 },
    })
  } finally {
    await p.close()
  }
}
async function open(path, mobile = false) {
  const offline = !!path
  const p = (page = await browser.newPage({
    offline,
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  }))
  p.setDefaultTimeout(process.env.CI ? 90000 : 20000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  p.on('pageerror', (e) => record.errors.push(e.message.slice(0, 240)))
  p.on('console', (m) => {
    if (m.type() === 'error') record.errors.push(m.text().slice(0, 240))
  })
  await p.route('**/*', (route) => {
    const r = route.request()
    if (!/^https?:/.test(r.url())) return route.continue()
    if (offline || !r.url().startsWith(url)) {
      record.network++
      return route.abort()
    }
    if (
      r.url().includes('/api/') &&
      (!r.url().endsWith('/api/design') ||
        !['status', 'search', 'images', 'attachment', 'forget'].includes(r.postDataJSON().op))
    ) {
      record.calls++
      return route.abort()
    }
    return route.continue()
  })
  await p.goto(
    path
      ? pathToFileURL(path).href + '?diagnostics'
      : url + 'habitat.html?diagnostics#seaside-residence',
  )
  await waitForHabitat(p)
  return p
}
async function save(p, id, name) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 90000 }), p.click(id)])
  const path = join(dir, name)
  await d.saveAs(path)
  const data = await readFile(path)
  assert.ok(
    !data.includes('private-acceptance-marker') && !data.includes(sample.toString('base64')),
    'message or original attachment leaked',
  )
  return { data, path }
}
async function live(p, ref) {
  await p.waitForFunction(() => window.__habitat.stage.widgets.workpiece?.phase === 'ready', null, {
    polling: 100,
  })
  await waitForHabitat(p)
  const s = await p.evaluate(() => {
    const h = window.__habitat
    return { w: h.spec.widgets[0], mounted: h.stage.widgets.workpiece, issues: h.pluginErrors }
  })
  assert.deepEqual(s.issues, [])
  assert.equal(s.w.asset, ref.uri)
  assert.equal(s.w.type, 'forge')
  assert.equal(s.w.config.design, ref.key)
  assert.equal(s.mounted.digest, ref.sha)
  const names = (await referenceAsset(ref)).parts.map((part) => part.name).sort()
  assert.deepEqual([...new Set(s.mounted.parts.map((part) => part.name))].sort(), names)
  assert.ok(s.mounted.finished > 0, 'Matsynth did not bind')
  return s
}
async function archive(p, ref, edited = false) {
  await p.click('#export')
  const file = await save(p, '#share-download', ref.key + (edited ? '-edited' : '') + '.html')
  const route = inspectArchive(ref, file.data.toString('utf8'), edited)
  return { path: file.path, route }
}
async function runCase(ref, index) {
  sample = await picture(ref.key)
  const p = await open()
  const input = sha(sample)
  const started = performance.now()
  await p.click('#design-open')
  assert.equal(await p.inputValue('#design-provider'), 'asset')
  if (index === 0) {
    await p.waitForFunction(() =>
      document.querySelector('#design-mail').textContent.includes('合成邮件'),
    )
    await p.click('#design-mail')
    await p.fill('#design-query', 'subject:样品委托')
    await p.click('#design-search')
    await p.click('.design-rows button')
    await p.click('.design-rows button:has-text("读取")')
    await p.waitForSelector('.design-reference img')
    assert.deepEqual(mailHistory, ['search', 'list', 'read'])
  } else
    await p.setInputFiles('#design-file', { name: 'sample.png', mimeType: 'image/png', buffer: sample })
  await p.waitForSelector('.design-reference img')
  assert.ok(await p.isDisabled('#design-submit'))
  await p.check('#design-consent')
  await p.click('#design-submit')
  await p.waitForFunction(
    () =>
      !!document.getElementById('design-accept') ||
      document.querySelector('.design-flow')?.getAttribute('aria-busy') === 'false',
  )
  if (!(await p.isVisible('#design-accept'))) throw Error(await p.innerText('#design-status'))
  await p.waitForFunction(() => window.__habitat.stage.widgets.workpiece?.phase === 'ready', null, {
    polling: 100,
  })
  await waitForHabitat(p)
  const previewMs = Math.round(performance.now() - started)
  await p.screenshot({ path: join(dir, ref.key + '-preview.png') })
  // No changes to the requested thickness, materials, angle or provider before this snapshot.
  const before = await p.evaluate(() => {
    const h = window.__habitat
    return { state: h.status, current: h.spec.widgets[0].type, draft: h.shown.widgets[0] }
  })
  assert.equal(before.state, 'preview')
  assert.equal(before.current, 'assembly')
  assert.equal(before.draft.type, 'forge')
  assert.equal(before.draft.asset, ref.uri)
  await p.click('#design-accept')
  const ready = await live(p, ref)
  assert.deepEqual(before.draft, ready.w)
  const raw = await save(p, '#design-glb', ref.key + '.glb')
  const geometry = await inspectExport(ref, raw.data)
  const original = await archive(p, ref)
  await p.keyboard.press('Escape')
  await p.click('#undo')
  assert.equal(await p.evaluate(() => window.__habitat.spec.widgets[0].type), 'assembly')
  await p.click('#redo')
  await live(p, ref)
  await p.close()
  const q = await open(original.path)
  await live(q, ref)
  await q.screenshot({ path: join(dir, ref.key + '-opened.png') })
  for (const direction of ['desk', 'front', 'right', 'back', 'top']) {
    await q.selectOption('#design-view', direction)
    await waitForHabitat(q)
    await q.screenshot({ path: join(dir, ref.key + '-' + direction + '.png') })
  }
  await q.selectOption('#design-view', 'desk')
  await q.click('#explode')
  await q.selectOption('#part-name', ref.edit)
  await waitForHabitat(q)
  await q.screenshot({ path: join(dir, ref.key + '-parts.png') })
  await q.click('#part-panel [data-matter="porcelain"]')
  await q.click('#part-close')
  await waitForHabitat(q)
  const edited = await save(q, '#design-glb', ref.key + '-edited.glb')
  await inspectExport(ref, edited.data, true)
  await q.click('#undo')
  assert.equal(sha((await save(q, '#design-glb', ref.key + '-undo.glb')).data), ref.sha, 'undo failed')
  await q.click('#redo')
  const next = await archive(q, ref, true)
  await q.close()
  const reopened = await open(next.path)
  await live(reopened, ref)
  const delivered = await save(reopened, '#design-glb', ref.key + '-recipient.glb')
  assert.equal(sha(edited.data), sha(delivered.data), 'offline re-export changed the edit')
  const idle = await measureQuiet(reopened)
  await reopened.close()
  if (index === 0) {
    const mobile = await open(original.path, true)
    await live(mobile, ref)
    assert.ok(
      await mobile.locator('#scene').evaluate((el) => {
        const b = el.getBoundingClientRect()
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el
      }),
      'the workpiece is covered at the centre of the viewport',
    )
    await mobile.screenshot({ path: join(dir, ref.key + '-mobile.png') })
    for (const id of ['design-glb', 'design-view', 'explode']) {
      assert.ok(
        await mobile.locator('#' + id).evaluate((el) => {
          const b = el.getBoundingClientRect()
          return (
            b.width >= 44 &&
            b.height >= 44 &&
            el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
          )
        }),
        'occluded or small touch target: ' + id,
      )
    }
    await mobile.selectOption('#design-view', 'right')
    await waitForHabitat(mobile)
    await mobile.tap('#explode')
    await mobile.selectOption('#part-name', ref.edit)
    await waitForHabitat(mobile)
    await mobile.screenshot({ path: join(dir, ref.key + '-mobile-parts.png') })
    await mobile.tap('#part-close')
    await mobile.close()
    record.touch = '390x844 emulation'
  }
  record.cases.push({
    input,
    asset: ref.uri,
    route: original.route,
    previewMs,
    parts: ref.count,
    unmodified: sha(raw.data),
    edited: sha(edited.data),
    finishCount: ready.mounted.finished,
    ...geometry,
    idle,
  })
  return {
    input,
    route: original.route,
    origin: 'asset_reuse',
    authored: 'none',
    carrier: 'browser',
    calls: record.calls,
  }
}
async function negative() {
  const p = await open()
  const revision = await p.evaluate(() => window.__habitat.revision)
  await p.click('#design-open')
  const buffer = await p.locator('#design-choose').screenshot()
  await p.setInputFiles('#design-file', { name: 'espresso-pot.png', mimeType: 'image/png', buffer })
  await p.check('#design-consent')
  await p.click('#design-submit')
  await p.waitForFunction(() =>
    document.querySelector('#design-status')?.textContent.includes('没有找到'),
  )
  assert.ok(!(await p.isVisible('#design-accept')))
  assert.equal(await p.inputValue('#design-provider'), 'asset')
  await p.click('#design-stop')
  assert.equal(await p.evaluate(() => window.__habitat.revision), revision)
  await p.close()
  record.unmatched = 'refused'
}
try {
  assert.equal(process.argv.length, 2, 'This acceptance profile has no downgrade flags')
  server = await createServer({
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'synthetic-mail-transport-only',
        enforce: 'pre',
        configureServer(s) {
          s.middlewares.use(designMiddleware({ mail }))
        },
      },
    ],
  })
  await server.listen()
  url = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--mute-audio',
      ...(process.env.CI ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
    ],
  })
  record.chrome = browser.version()
  const evidence = []
  for (const [i, ref] of referenceCases.entries()) evidence.push(await runCase(ref, i))
  await negative()
  requireRoute(reuseGoal, evidence)
  assert.equal(record.network, 0)
  assert.equal(record.calls, 0)
  assert.deepEqual(record.errors, [])
  record.outcome = 'accepted'
  console.log('PASS · verified asset reuse only; new AI geometry is NOT certified.', dir)
} catch (error) {
  if (page && !page.isClosed())
    await page.screenshot({ path: join(dir, 'stopped.png') }).catch(() => {})
  record.error = String(error.message).slice(0, 320)
  console.error('BLOCKED', record.error, dir)
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await writeFile(join(dir, 'result.json'), JSON.stringify(record, null, 2) + '\n')
}
