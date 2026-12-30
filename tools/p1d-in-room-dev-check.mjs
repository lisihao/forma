#!/usr/bin/env node
/** Real Chrome E2E verification for P1-D / A1 in-room capability development.
 *  Modes:
 *    --ci             : Explicit fixed_replay test backend (overfit caught by hidden holdout -> blind repair)
 *    --apple          : Real on-device Apple FoundationModels via unmodified Vite dev server
 *    --provider <id>  : Explicit strong-model provider (e.g. codex) via unmodified Vite dev server
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { tsImport } from 'tsx/esm/api'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const useApple = process.argv.includes('--apple')
const providerFlagIndex = process.argv.indexOf('--provider')
const requestedProvider = providerFlagIndex >= 0 ? process.argv[providerFlagIndex + 1] : undefined
const useLiveServer = useApple || Boolean(requestedProvider)
const ci = process.argv.includes('--ci') || !useLiveServer
const output = resolve(
  ci
    ? 'test-results/p1d-ci'
    : requestedProvider
      ? `deliverables/Habitat-A1-${requestedProvider}-SelfTest`
      : 'deliverables/Habitat-P1D-InRoomDev',
)
await mkdir(output, { recursive: true })
const dir = await mkdtemp(resolve('test-results/p1d-'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Passes all 3 public TrainingFit cases by hardcoding, but fails the 2 hidden holdout cases.
const badDraft = `
if (n == 0) { missing; }
if (n == 5 && in[0] == 120 && in[1] == 30) { emit(3, 105); }
if (n == 3 && in[0] == 20 && in[1] == 40) { infeasible; }
invalid;
`
const goodDraft = `
if (n == 0) { missing; }
if (n < 2 || in[0] < 0) { invalid; }
let cap = in[0];
let used = 0;
let cnt = 0;
for (let i = 1; i < n; i++) {
  if (in[i] <= 0) { invalid; }
  if (used + in[i] <= cap) {
    used += in[i];
    cnt++;
  }
}
if (cnt == 0) { infeasible; }
emit(cnt, used);
`

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.spz': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

async function startServer() {
  if (useLiveServer) {
    const port = 5539
    const child = spawn(
      process.execPath,
      ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const url = `http://127.0.0.1:${port}/`
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(url + 'api/capability-dev/status')
        if (res.ok) return { url, close: async () => child.kill('SIGTERM') }
      } catch {}
      await new Promise((r) => setTimeout(r, 250))
    }
    child.kill('SIGTERM')
    throw Error('Vite dev server failed to start for live model check')
  }
  const { capabilityDevMiddleware } = await tsImport('./capability-dev/middleware.ts', import.meta.url)
  const { createCapabilityDevService } = await tsImport('./capability-dev/service.ts', import.meta.url)
  const service = createCapabilityDevService({
    generator: { source: 'fixed_replay', drafts: [badDraft, goodDraft] },
  })
  const mw = capabilityDevMiddleware(service)
  const distRoot = resolve('dist')
  const server = createServer((req, res) => {
    mw(req, res, () => {
      const path = (req.url ?? '/').split('?')[0]
      if (path === '/favicon.ico') {
        res.writeHead(204)
        return res.end()
      }
      const target = resolve(distRoot, '.' + (path === '/' ? '/index.html' : path))
      if (!target.startsWith(distRoot) || !existsSync(target) || statSync(target).isDirectory()) {
        res.writeHead(404)
        return res.end('not found')
      }
      res.writeHead(200, {
        'Content-Type': mimeTypes[extname(target)] ?? 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      })
      createReadStream(target).pipe(res)
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const addr = server.address()
  return {
    url: `http://127.0.0.1:${addr.port}/`,
    close: () => new Promise((done) => server.close(done)),
  }
}

const server = await startServer()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})

const report = {
  started: new Date().toISOString(),
  mode: requestedProvider
    ? `real-model-${requestedProvider}`
    : useApple
      ? 'apple-real-model'
      : 'ci-fixed-replay',
  chrome: browser.version(),
  checks: {},
  shots: {},
  errors: [],
}

async function open(name, url, mobile = false) {
  const offline = url.startsWith('file:')
  const context = await browser.newContext({
    offline,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : ci ? 0.75 : 1,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(useLiveServer ? 240_000 : 90_000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  const http = []
  p.on('pageerror', (e) => report.errors.push(`${name} pageerror: ${e.message}`))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(`${name} console: ${m.text()}`)
  })
  context.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    http.push(r.url())
    if (offline || !r.url().startsWith(server.url))
      report.errors.push(`${name} unexpected HTTP: ${r.url()}`)
  })
  await context.route(/^https?:/, (route) =>
    offline || !route.request().url().startsWith(server.url) ? route.abort() : route.continue(),
  )
  await p.goto(url, { waitUntil: 'load' })
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    null,
    { timeout: useLiveServer ? 90_000 : 60_000 },
  )
  await waitForHabitat(p)
  return { context, page: p, http }
}

async function shot(p, name) {
  const bytes = await p.screenshot({ path: join(dir, `${name}.png`), scale: 'css' })
  report.shots[name] = { bytes: bytes.length, sha256: sha(bytes), path: join(dir, `${name}.png`) }
}

async function fillBrief(p) {
  const cases = p.locator('#cap-dev-panel .cap-dev-case[data-case-kind="public"]')
  const hiddenCases = p.locator('#cap-dev-panel .cap-dev-case[data-case-kind="hidden"]')
  if (useApple) {
    await p.fill(
      '#cap-dev-prompt',
      '输入[包数, 每包张数, 余量]，计算总张数（包数乘以每包张数再加上余量），各项均不能为负数',
    )
    await p.fill('#cap-dev-title', '总张数计算')
    await p.fill('#cap-dev-verbs', '算总张数, 总张数计算')
    await p.fill('#cap-dev-metric', '总张数')
    await p.fill('#cap-dev-input-format', '包数, 每包张数, 余量')
    await cases.nth(0).locator('input[aria-label*="输入数组"]').fill('2, 10, 5')
    await cases.nth(0).locator('input[aria-label*="预期结果"]').fill('25')
    await cases.nth(1).locator('input[aria-label*="输入数组"]').fill('-1, 10, 5')
    await cases.nth(1).locator('select').selectOption('invalid_input')
    await p.click('#cap-dev-add-fail')
    await cases.nth(2).locator('input[aria-label*="输入数组"]').fill('')
    await cases.nth(2).locator('select').selectOption('missing_data')
    return
  }
  await p.fill(
    '#cap-dev-prompt',
    '在每周可用时间上限（in[0]）内，按顺序贪心安排后续正整数时长的训练（in[1..n-1]），每次若 used + in[i] <= cap 则安排并计数；如果一项都放不下返回 infeasible，空数组返回 missing_data，长度小于 2 或存在非正时长返回 invalid_input，输出最多可安排几项。',
  )
  await p.fill('#cap-dev-title', '训练排程')
  await p.fill('#cap-dev-verbs', '安排训练, 训练排程')
  await p.fill('#cap-dev-metric', '可安排项数')
  await p.fill('#cap-dev-input-format', '每周上限分钟, 接各项正整数训练时长分钟')
  await cases.nth(0).locator('input[aria-label*="输入数组"]').fill('120, 30, 45, 50, 20')
  await cases.nth(0).locator('input[aria-label*="预期结果"]').fill('3')
  await cases.nth(1).locator('input[aria-label*="输入数组"]').fill('20, 40, 50')
  await cases.nth(1).locator('select').selectOption('infeasible')
  await p.click('#cap-dev-add-fail')
  await cases.nth(2).locator('input[aria-label*="输入数组"]').fill('')
  await cases.nth(2).locator('select').selectOption('missing_data')
  // Add coder-blind independent holdout cases via the panel UI.
  await p.click('#cap-dev-add-hidden-ok')
  await hiddenCases.nth(0).locator('input[aria-label*="输入数组"]').fill('90, 20, 40, 35, 10')
  await hiddenCases.nth(0).locator('input[aria-label*="预期结果"]').fill('3')
  await p.click('#cap-dev-add-hidden-fail')
  await hiddenCases.nth(1).locator('input[aria-label*="输入数组"]').fill('50, -10, 20')
  await hiddenCases.nth(1).locator('select').selectOption('invalid_input')
  if (requestedProvider) {
    await p.click('#cap-dev-add-hidden-fail')
    await hiddenCases.nth(2).locator('input[aria-label*="输入数组"]').fill('15, 25, 30')
    await hiddenCases.nth(2).locator('select').selectOption('infeasible')
  }
}

const nlPrompt = useApple ? '用这本书算总张数' : '用这本书安排训练'
const titlePattern = useApple ? /总张数计算/ : /训练排程/
const nlExpected = useApple ? /25/ : /3/
const customInput = useApple ? '[4, 12, 3]' : '[75, 30, 45, 50]'
const customCost = useApple ? '51' : '2'
const offlineInput = useApple ? '[10, 5, 0]' : '[60, 25, 25, 25]'
const offlineCost = useApple ? '50' : '2'

try {
  const { context, page: p } = await open('main', server.url + 'habitat.html?diagnostics#co-built-home')

  // 1. Uninstalled NL request returns missing_capability on desk_book with dev CTA.
  await p.click('#intent-open')
  await p.waitForSelector('#intent-prompt')
  await p.fill('#intent-prompt', nlPrompt)
  await p.click('#intent-plan')
  await p.waitForFunction(() => window.__habitat.home.intent?.status === 'missing_capability')
  await p.waitForSelector('#cap-dev-open')
  await p.click('#cap-dev-open')
  await p.waitForSelector('#cap-dev-start')
  await p.waitForFunction(() => !document.querySelector('#cap-dev-start')?.disabled)

  if (useApple) {
    // Also exercise real Apple FoundationModels brief drafting + 1-click revert!
    const beforeTitle = await p.locator('#cap-dev-title').inputValue()
    await p.click('#cap-dev-draft')
    await p.waitForFunction(() => window.__habitat.home.intent?.capabilityDev?.phase === 'editing', null, {
      timeout: 90_000,
    })
    report.checks.appleDraftNotice = await p.locator('#cap-dev-panel').innerText()
    if ((await p.locator('#cap-dev-revert-draft').count()) > 0) {
      await p.click('#cap-dev-revert-draft')
      assert.equal(await p.locator('#cap-dev-title').inputValue(), beforeTitle)
      report.checks.draftReverted = true
    }
  }

  if (requestedProvider) {
    await p.waitForSelector('#cap-dev-provider')
    await p.selectOption('#cap-dev-provider', requestedProvider)
    await p.waitForFunction(() => !document.querySelector('#cap-dev-start')?.disabled)
    report.checks.selectedProvider = requestedProvider
    report.checks.disclosure = await p.locator('#cap-dev-disclosure').innerText()
  }

  await fillBrief(p)
  await shot(p, '01-brief-form')

  // 2. Start & immediately cancel -> verify zero room mutation.
  await p.click('#cap-dev-start')
  await p.waitForFunction(() => window.__habitat.home.intent?.capabilityDev?.phase === 'running')
  await p.click('#cap-dev-cancel')
  await p.waitForFunction(() => window.__habitat.home.intent?.capabilityDev?.phase === 'cancelled')
  const afterCancel = await p.evaluate(
    () => window.__habitat.spec.widgets.find((w) => w.id === 'home_console')?.config?.capabilities?.items?.length ?? 0,
  )
  assert.equal(afterCancel, 0, 'cancelled job must not install any capability')
  report.checks.cancelZeroMutation = true

  // 3. Re-submit real background dev job, close panel & interact with room while running.
  await p.getByRole('button', { name: '重新发起开发' }).click()
  await p.waitForSelector('#cap-dev-start')
  await p.waitForFunction(() => !document.querySelector('#cap-dev-start')?.disabled)
  await p.click('#cap-dev-start')
  await p.waitForFunction(() => window.__habitat.home.intent?.capabilityDev?.phase === 'running')
  await p.click('#intent-close')
  await p.waitForSelector('#intent-panel', { state: 'hidden' })
  const midLabel = await p.locator('#intent-open').innerText()
  assert.match(midLabel, /开发中|待预览/, `expected live badge, got: ${midLabel}`)

  // Room stays live while background job runs!
  await p.click('[data-time="dusk"]')
  await waitForHabitat(p)
  await p.click('[data-time="day"]')
  await waitForHabitat(p)
  report.checks.roomLiveDuringDev = true

  // Wait for preview/failed outcome.
  await p.waitForFunction(
    () => ['preview', 'failed', 'stale'].includes(window.__habitat.home.intent?.capabilityDev?.phase),
    null,
    { timeout: useLiveServer ? 240_000 : 60_000 },
  )
  await p.click('#intent-open')
  await p.waitForSelector('#cap-dev-panel:not([hidden])')
  const diag = await p.evaluate(() => window.__habitat.home.intent.capabilityDev)
  report.checks.jobResult = diag
  assert.equal(diag.phase, 'preview', `expected preview, got ${diag.phase}: ${diag.gap}`)
  if (requestedProvider) {
    assert.equal(diag.provenance.source, 'real_model')
    assert.equal(diag.provenance.provider, requestedProvider)
    assert.equal(diag.independentHoldout?.passed, 3)
    assert.equal(diag.independentHoldout?.revealedToCoder, false)
    assert.equal(diag.accounting?.cases?.hiddenIndependent, 3)
  } else if (useApple) {
    assert.equal(diag.provenance.source, 'real_model')
    assert.equal(diag.provenance.provider, 'apple')
  } else {
    assert.equal(diag.provenance.source, 'fixed_replay')
    assert.equal(diag.provenance.attempts.repairs, 1)
    assert.equal(diag.independentHoldout?.passed, 2)
    assert.equal(diag.independentHoldout?.revealedToCoder, false)
    assert.equal(diag.accounting?.cases?.hiddenIndependent, 2)
  }
  await waitForHabitat(p)
  await shot(p, '02-preview-verified')

  // 4. Adopt -> Undo -> Redo.
  await p.click('#cap-dev-adopt')
  await p.waitForFunction(() => window.__habitat.home.intent?.capabilityDev?.phase === 'installed')
  await p.click('#undo')
  await p.waitForFunction(
    () =>
      (window.__habitat.spec.widgets.find((w) => w.id === 'home_console')?.config?.capabilities?.items?.length ??
        0) === 0,
  )
  await p.click('#redo')
  await p.waitForFunction(
    () =>
      (window.__habitat.spec.widgets.find((w) => w.id === 'home_console')?.config?.capabilities?.items?.length ??
        0) === 1,
  )
  report.checks.adoptUndoRedo = true

  // 5. Post-install reuse via natural language in 房间指令 (0 dev, 0 model).
  await p.click('#skills-back')
  await p.waitForSelector('#intent-prompt')
  await p.fill('#intent-prompt', nlPrompt)
  await p.click('#intent-plan')
  await p.waitForFunction(() => window.__habitat.home.intent?.phase === 'preview')
  await p.click('#intent-accept')
  await p.waitForFunction(() => window.__habitat.home.intent?.phase === 'applied')
  const computeLine = await p.locator('#intent-result [data-compute-status]').innerText()
  assert.match(computeLine, nlExpected)
  report.checks.reusedViaNL = computeLine
  await shot(p, '03-reused-in-room')

  // 6. Verify custom local input recomputation inside 本地计算, then export offline HTML.
  await p.click('#intent-close')
  await p.click('#world-query-open')
  await p.click('#capabilities-open')
  await p.waitForSelector('#capabilities-panel:not([hidden])')
  const capArticle = p.locator('#capabilities-panel article:has(select)').first()
  await capArticle.locator('select').selectOption('local')
  await capArticle.locator('textarea').fill(customInput)
  await capArticle.locator('button[data-op="run"]').click()
  await p.waitForFunction((cost) => {
    const out = document.querySelector('#capabilities-panel article:has(select) output')
    return out?.dataset.status === 'ok' && out.dataset.cost === cost
  }, customCost)
  // 6b. Real book-open edge auto-recomputation (without clicking Run).
  await p.click('#capabilities-open') // returns to query view
  await p.click('#wq-row-desk_book')
  if ((await p.locator('#wq-approach').count()) && (await p.locator('#wq-approach').isEnabled())) {
    await p.click('#wq-approach')
    await p.waitForSelector('#wq-open_book:not([disabled])')
  }
  await p.click('#wq-open_book')
  await p.waitForFunction(
    ([pat, cost]) => {
      const fb = document.getElementById('feedback')
      return fb && !fb.hidden && new RegExp(pat).test(fb.textContent ?? '') && (fb.textContent ?? '').includes(cost)
    },
    [titlePattern.source, customCost],
  )
  report.checks.bookOpenAutoRecompute = await p.locator('#feedback').innerText()
  await p.click('#world-query-close')
  await p.click('#export')
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 30_000 }),
    p.click('#share-download'),
  ])
  const exportedPath = join(output, 'P1D-InRoomDev.html')
  await dl.saveAs(exportedPath)
  const exportedBytes = await readFile(exportedPath)
  report.checks.exportedHtml = { path: exportedPath, bytes: exportedBytes.length, sha256: sha(exportedBytes) }
  await p.keyboard.press('Escape')
  await waitForHabitat(p)
  report.checks.quietOnline = await measureQuiet(p)
  await context.close()

  // 7. Offline file:// reopen -> new local input recompute with 0 HTTP / 0 model / 0 errors.
  const off = await open('offline-file', pathToFileURL(exportedPath).href + '?diagnostics')
  await off.page.click('#world-query-open')
  await off.page.click('#capabilities-open')
  await off.page.waitForSelector('#capabilities-panel:not([hidden])')
  const offArticle = off.page.locator('#capabilities-panel article:has(select)').first()
  await offArticle.locator('select').selectOption('local')
  await offArticle.locator('textarea').fill(offlineInput)
  await offArticle.locator('button[data-op="run"]').click()
  await off.page.waitForFunction((cost) => {
    const out = document.querySelector('#capabilities-panel article:has(select) output')
    return out?.dataset.status === 'ok' && out.dataset.cost === cost
  }, offlineCost)
  if (useApple || requestedProvider) {
    const refusalInput = useApple ? '[3, -2, 1]' : '[40, 0, 10]'
    // Verify an unseen refusal input offline (never shown to the model).
    await offArticle.locator('textarea').fill(refusalInput)
    await offArticle.locator('button[data-op="run"]').click()
    await off.page.waitForFunction(() => {
      const out = document.querySelector('#capabilities-panel article:has(select) output')
      return out?.dataset.status === 'invalid_input'
    })
    report.checks.offlineUnseenRefusal = 'invalid_input'
  }
  assert.equal(off.http.length, 0)
  report.checks.offlineRecompute = { http: off.http.length, input: offlineInput, cost: Number(offlineCost) }
  await off.page.click('#world-query-close')
  report.checks.quietOffline = await measureQuiet(off.page)
  await off.context.close()

  // 8. 390x844 mobile touch target audit on the new form.
  const mob = await open('mobile', server.url + 'habitat.html?diagnostics#co-built-home', true)
  await mob.page.click('#intent-open')
  await mob.page.click('#cap-dev-new')
  await mob.page.waitForSelector('#cap-dev-panel:not([hidden])')
  const mobAudit = await mob.page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth
    const small = []
    let total = 0
    for (const el of document.querySelectorAll('#cap-dev-panel button, #cap-dev-panel input, #cap-dev-panel select, #cap-dev-panel textarea')) {
      if (el.disabled || el.hidden || el.closest('[hidden]')) continue
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) continue
      total++
      if (r.height < 44 || r.width < 44) small.push({ id: el.id || el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) })
    }
    return { overflow, total, small }
  })
  report.checks.mobile = mobAudit
  assert.equal(mobAudit.overflow, false, JSON.stringify(mobAudit))
  assert.deepEqual(mobAudit.small, [], JSON.stringify(mobAudit))
  await shot(mob.page, '04-mobile-form')
  await mob.context.close()

  assert.deepEqual(report.errors, [], JSON.stringify(report.errors))
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await server.close()
}
