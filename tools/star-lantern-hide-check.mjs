#!/usr/bin/env node
/** Real Chrome E2E verification for 《把昨晚赢的星灯藏起来》 + playable offline HTML export. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const ci = process.argv.includes('--ci')
const output = resolve(
  ci ? 'test-results/star-lantern-hide' : 'deliverables/Habitat-StarLantern-HideSeek',
)
await mkdir('test-results', { recursive: true })
await mkdir(output, { recursive: true })
const dir = await mkdtemp(resolve('test-results/star-lantern-hide-'))
const downloadsTarget = join(
  process.env.HOME ?? '',
  'Downloads/Forma-StarLantern-HideSeek-Playable.html',
)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})

const report = {
  started: new Date().toISOString(),
  mode: ci ? 'ci-swiftshader' : 'desktop',
  chrome: browser.version(),
  checks: {},
  quiet: {},
  shots: {},
  errors: [],
}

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
  p.setDefaultTimeout(ci ? 90_000 : 30_000)
  await instrumentGL(p)
  await instrumentLifetime(p)
  const http = []
  p.on('pageerror', (e) => report.errors.push(name + ' pageerror: ' + e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(name + ' console: ' + m.text())
  })
  context.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    http.push(r.url())
    if (offline || !r.url().startsWith(site.url))
      report.errors.push(name + ' unexpected HTTP: ' + r.url())
  })
  await context.route(/^https?:/, (route) =>
    offline || !route.request().url().startsWith(site.url) ? route.abort() : route.continue(),
  )
  await p.goto(url, { waitUntil: 'load' })
  await waitForHabitat(p)
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    { timeout: ci ? 90_000 : 30_000 },
  )
  await waitForHabitat(p)
  return { context, page: p, http }
}

async function readState(p) {
  await waitForHabitat(p)
  return p.evaluate(() => {
    const { home, spec, revision, status, stage } = window.__habitat
    const config = spec.widgets.find((w) => w.id === 'home_console')?.config
    const keepsakes = spec.widgets.filter((w) => w.type === 'keepsake')
    return {
      revision,
      status,
      hideSeek: home.hideSeek,
      time: home.time,
      style: home.style,
      keepsakeCount: keepsakes.length,
      keepsakeAsset: keepsakes[0]?.asset,
      entities: config?.entities,
      hasNightLaw: spec.envBindings.some((b) => b.id === 'window-night'),
      glow: stage.outdoor?.lampGlow,
      widgetDiag: stage.widgets?.window_hook ?? null,
    }
  })
}

async function shot(p, name) {
  const bytes = await p.screenshot({ path: join(dir, name + '.png'), scale: 'css' })
  report.shots[name] = { bytes: bytes.length, sha256: sha(bytes), path: join(dir, name + '.png') }
}

async function hangLanternViaWorldEditor(p) {
  // Hang star-lantern@1 + night rule via the real World IR Remix editor (public playable sample,
  // zero forged private earned memories; the real Star Ferry reward path stays intact).
  // Open blueprint details if collapsed, then hang star-lantern@1 + night rule via the real World IR Remix editor.
  await p.click('#world-open')
  await p.waitForSelector('.world-blueprint')
  if (!(await p.locator('#world-ir').isVisible())) await p.locator('.world-blueprint > summary').click()
  await p.waitForSelector('#world-ir', { state: 'visible' })
  const area = p.locator('#world-ir')
  const ir = JSON.parse(await area.inputValue())
  if (!ir.objects.some((o) => o.id === 'window_hook')) {
    ir.objects.push({
      kind: 'asset',
      id: 'window_hook',
      asset: 'asset://forma/star-lantern@1',
      position: [0, 0],
    })
  }
  if (!ir.laws.some((l) => l.id === 'window-night')) {
    ir.laws.push({
      id: 'window-night',
      title: '天黑后点亮窗边的纪念物',
      metric: 'home_console_night',
      op: '==',
      threshold: 1,
      when: 'home_console_night == 1',
      target: 'lampGlow',
      value: '1',
    })
  }
  await area.fill(JSON.stringify(ir, null, 2))
  await p.click('#world-compile')
  await p.waitForFunction(
    () => {
      const done = window.__habitat?.spec?.widgets?.some((w) => w.id === 'window_hook' && w.asset)
      const enter = document.querySelector('#world-enter')
      const enterReady = enter && !enter.hidden && !enter.disabled && enter.offsetParent !== null
      const err = document.querySelector('#world-status.hot')?.textContent?.trim()
      return done || enterReady || !!err
    },
    null,
    { timeout: 30_000 },
  )
  const compileErr = await p.evaluate(() => document.querySelector('#world-status.hot')?.textContent?.trim() ?? '')
  assert.equal(compileErr, '', 'world-compile failed: ' + compileErr)
  const enter = p.locator('#world-enter')
  if (await enter.isVisible()) await enter.click()
  await p.waitForFunction(
    () => window.__habitat?.spec?.widgets?.some((w) => w.id === 'window_hook' && w.asset),
    { timeout: 30_000 },
  )
  if (await p.locator('#sheet[open]').isVisible()) await p.keyboard.press('Escape')
  await p.waitForSelector('#sheet', { state: 'hidden' })
  await waitForHabitat(p)
}

async function downloadHtml(p, filename) {
  await p.click('#export')
  const [transfer] = await Promise.all([
    p.waitForEvent('download', { timeout: 30_000 }),
    p.click('#share-download'),
  ])
  const target = join(output, filename)
  await transfer.saveAs(target)
  const closeBtn = p.locator('#sheet button:has-text("关闭"), #sheet button:has-text("完成")').first()
  if (await closeBtn.isVisible()) await closeBtn.click()
  if (await p.locator('#sheet[open]').isVisible()) await p.keyboard.press('Escape')
  await p.waitForSelector('#sheet', { state: 'hidden' })
  const bytes = await readFile(target)
  return { path: target, bytes }
}

async function touchAudit(p) {
  return p.evaluate(() => {
    const overflow =
      document.documentElement.scrollWidth > window.innerWidth ||
      document.body.scrollWidth > window.innerWidth
    const small = []
    const obscured = []
    let total = 0
    for (const el of document.querySelectorAll('#home-hide, #hide-seek-panel button, #hide-seek-panel select')) {
      if (el.disabled || el.closest('[hidden]')) continue
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) continue
      total++
      if (r.width < 44 || r.height < 44)
        small.push({ id: el.id || el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) })
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (!hit || !el.contains(hit)) obscured.push(el.id || el.textContent?.trim())
    }
    return { overflow, total, small, obscured }
  })
}

async function readHandles(p) {
  return p.evaluate(() => (window.liveGL ? { ...window.liveGL } : null))
}

try {
  const { context, page: p } = await open('site', site.url + 'habitat.html?diagnostics#co-built-home')

  await hangLanternViaWorldEditor(p)
  await p.click('[data-time="night"]')
  await waitForHabitat(p)
  const baselineHandles = await readHandles(p)
  const beforeHide = await readState(p)
  assert.equal(beforeHide.keepsakeCount, 1)
  assert.equal(beforeHide.hasNightLaw, true)
  assert.equal(beforeHide.time, 'night')
  await shot(p, '00-window-hanging')

  // Export clean playable HTML (lantern hung at window & glowing at night, clean lastSpot).
  const playable = await downloadHtml(p, 'StarLantern-HideSeek.html')
  report.checks.playableHtml = {
    path: playable.path,
    bytes: playable.bytes.length,
    sha256: sha(playable.bytes),
  }

  // Fresh panel with default prompt untouched: dropdown 1 -> stays 1, infeasible -> relax to 2 -> undo.
  await p.click('#home-hide')
  await p.waitForSelector('#hide-seek-start')
  await p.selectOption('#hide-seek-steps', '1')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.status === 'infeasible')
  assert.equal(await p.locator('#hide-seek-steps').inputValue(), '1')
  const tight = await readState(p)
  assert.equal(tight.hideSeek.constraints.maxSteps, 1)
  assert.ok((tight.hideSeek.reasonCounts['visible-from-origin'] ?? 0) > 0)
  assert.equal(tight.hideSeek.relaxations[0]?.changes.maxSteps, 2)
  await shot(p, '04-infeasible-relax')
  await p.click('#hide-seek-relax button')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const relaxed = await readState(p)
  assert.equal(relaxed.hideSeek.constraints.maxSteps, 2)
  assert.equal(relaxed.hideSeek.spot, 'desk_right')
  assert.equal(await p.locator('#hide-seek-steps').inputValue(), '2')

  // Undo restores the lantern cleanly (lastSpot stays null).
  await p.click('#undo')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  report.checks.undoRestored = true

  // Round 1: restore dropdown to 3 (still without editing default prompt) -> hides at desk_right.
  await p.selectOption('#hide-seek-steps', '3')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const r1Hidden = await readState(p)
  assert.equal(r1Hidden.keepsakeCount, 1, 'must stay a single lantern')
  assert.equal(r1Hidden.hideSeek.spot, 'desk_right')
  assert.equal(r1Hidden.hideSeek.constraints.maxSteps, 3)
  assert.equal(r1Hidden.hideSeek.observation.state, 'hidden')
  assert.equal(r1Hidden.hideSeek.observation.ratio, 0)
  assert.equal(r1Hidden.hideSeek.observation.blockedBy[0], 'home_console')
  await shot(p, '01-seated-hidden')

  // Step seated -> chair -> desk_corner (2 hops <= 3).
  await p.click('#hide-seek-moves [data-station="chair"]')
  await waitForHabitat(p)
  await p.click('#hide-seek-moves [data-station="desk_corner"]')
  await waitForHabitat(p)
  const r1Corner = await readState(p)
  assert.equal(r1Corner.hideSeek.station, 'desk_corner')
  assert.equal(r1Corner.hideSeek.observation.hopsFromSeated, 2)
  assert.equal(r1Corner.hideSeek.observation.state, 'visible')
  assert.equal(r1Corner.hideSeek.observation.ratio, 1)
  await shot(p, '02-corner-visible')

  // Restore via visible find button.
  await p.click('#hide-seek-found')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  const r1Found = await readState(p)
  assert.equal(r1Found.hideSeek.lastSpot, 'desk_right')
  assert.equal(r1Found.hasNightLaw, true)
  assert.equal(r1Found.keepsakeCount, 1)
  await shot(p, '03-restored-glow')

  // Toggle chips WITHOUT editing default prompt (last-edit-wins).
  await p.click('#hide-seek-exclude-toggle')
  assert.equal(await p.getAttribute('#hide-seek-exclude-toggle', 'aria-pressed'), 'false')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const repeatAllowed = await readState(p)
  assert.equal(repeatAllowed.hideSeek.constraints.excludeLastSpot, false)
  assert.equal(repeatAllowed.hideSeek.spot, 'desk_right')
  await p.click('#hide-seek-cancel')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)

  await p.selectOption('#hide-seek-steps', '1')
  await p.click('#hide-seek-hidden-toggle')
  assert.equal(await p.getAttribute('#hide-seek-hidden-toggle', 'aria-pressed'), 'false')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.status === 'infeasible')
  const openSightTight = await readState(p)
  assert.equal(openSightTight.hideSeek.constraints.hiddenFromSeated, false)
  assert.equal(openSightTight.hideSeek.constraints.maxSteps, 1)
  assert.equal(openSightTight.hideSeek.reasonCounts['visible-from-origin'], undefined)
  assert.equal(openSightTight.hideSeek.relaxations[0]?.changes.maxSteps, 2)
  await p.click('#hide-seek-relax button')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const openSightRelaxed = await readState(p)
  assert.equal(openSightRelaxed.hideSeek.constraints.hiddenFromSeated, false)
  assert.equal(openSightRelaxed.hideSeek.constraints.maxSteps, 2)
  await p.click('#hide-seek-cancel')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  await p.click('#hide-seek-hidden-toggle')
  await p.click('#hide-seek-exclude-toggle')

  // Manual text edit still overrides prior chip/select edits.
  await p.fill('#hide-seek-prompt', '坐着看不见、1步内找到')
  assert.equal(await p.locator('#hide-seek-steps').inputValue(), '1')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.status === 'infeasible')
  assert.equal((await readState(p)).hideSeek.constraints.maxSteps, 1)

  await p.fill('#hide-seek-prompt', '坐着看不见、三步内能找到、不重复上次位置')
  assert.equal(await p.locator('#hide-seek-steps').inputValue(), '3')
  // Round 2 excludes desk_right and selects desk_front (3 hops). Verify direct 3D lantern pick.
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const r2Hidden = await readState(p)
  assert.equal(r2Hidden.hideSeek.spot, 'desk_front')
  assert.notEqual(r2Hidden.hideSeek.spot, r1Hidden.hideSeek.spot)
  report.checks.lastEditWins = {
    defaultSpot: r1Hidden.hideSeek.spot,
    selectOneStatus: tight.hideSeek.status,
    relaxedMaxSteps: relaxed.hideSeek.constraints.maxSteps,
    repeatAllowedSpot: repeatAllowed.hideSeek.spot,
    openSightOneStepNoOcclusionReject: openSightTight.hideSeek.reasonCounts['visible-from-origin'] === undefined,
    openSightRelaxedSpot: openSightRelaxed.hideSeek.spot,
    textOverrideSpot: r2Hidden.hideSeek.spot,
  }
  await p.click('#hide-seek-moves [data-station="chair"]')
  await waitForHabitat(p)
  await p.click('#hide-seek-moves [data-station="desk_corner"]')
  await waitForHabitat(p)
  await p.click('#hide-seek-moves [data-station="desk"]')
  await waitForHabitat(p)
  await p.waitForFunction(() => window.__habitat.home.hideSeek.observation?.state === 'visible')
  const sceneBox = await p.locator('#scene').boundingBox()
  const coord = await p.evaluate(() => window.__habitat.stage.coords?.['widget/window_hook'] ?? null)
  assert.ok(coord?.visible, 'window_hook projected coordinate should be visible from desk: ' + JSON.stringify(coord))
  await p.mouse.click(sceneBox.x + coord.x, sceneBox.y + coord.y)
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  const afterDirectPick = await readState(p)
  assert.equal(afterDirectPick.hideSeek.lastSpot, 'desk_front')
  assert.equal(afterDirectPick.hasNightLaw, true)
  assert.equal(afterDirectPick.keepsakeCount, 1)
  report.checks.direct3DPick = { coord, lastSpot: afterDirectPick.hideSeek.lastSpot }

  // Cancel path on a fresh round.
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  await p.click('#hide-seek-cancel')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  const afterCancel = await readState(p)
  assert.equal(afterCancel.hasNightLaw, true)
  assert.equal(afterCancel.keepsakeCount, 1)

  // Dynamic re-query after moving desk_book via real room action.
  await p.click('#hide-seek-close')
  await p.click('#world-query-open')
  await p.waitForSelector('#world-query-panel:not([hidden])')
  await p.click('#wq-row-reading_chair')
  await p.click('#wq-stand')
  await waitForHabitat(p)
  await p.click('#wq-row-desk_book')
  await p.click('#wq-approach')
  await waitForHabitat(p)
  await p.click('#wq-move_to_surface')
  await waitForHabitat(p)
  await p.click('#world-query-close')
  await p.click('#home-hide')
  await p.fill('#hide-seek-prompt', '坐着看不见、三步内能找到')
  await p.click('#hide-seek-start')
  await p.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const movedPlan = await readState(p)
  assert.ok(
    movedPlan.hideSeek.candidates?.some((c) => c.id === 'desk_book_slot'),
    'moving desk_book must free desk_book_slot for live R10 placement',
  )
  report.checks.movedBookCandidates = movedPlan.hideSeek.candidates.map((c) => c.id)
  await p.click('#hide-seek-cancel')

  // Idle check.
  await waitForHabitat(p)
  report.quiet.desktop = await measureQuiet(p)
  assert.ok(
    report.quiet.desktop.requests === 0 &&
      report.quiet.desktop.draws === 0 &&
      report.quiet.desktop.frames === 0 &&
      report.quiet.desktop.ms >= 1000,
    JSON.stringify(report.quiet.desktop),
  )

  // Compare WebGL handles after hide/find/undo/move cycle.
  if (baselineHandles) {
    const endHandles = await readHandles(p)
    report.checks.handlesDelta = Object.fromEntries(
      Object.keys(baselineHandles).map((k) => [k, (endHandles?.[k] ?? 0) - baselineHandles[k]]),
    )
  }
  await context.close()

  // Offline file:// reopen -> default untouched round -> remix time -> 2nd-gen export.
  const off = await open('offline-file', pathToFileURL(playable.path).href + '?diagnostics')
  const offHttpBefore = off.http.length
  await off.page.click('#home-hide')
  await off.page.click('#hide-seek-start')
  await off.page.waitForFunction(() => window.__habitat.home.hideSeek.hidden === true)
  const offHidden = await readState(off.page)
  assert.equal(offHidden.hideSeek.spot, 'desk_right')
  assert.equal(offHidden.hideSeek.constraints.maxSteps, 3)
  await off.page.click('#hide-seek-moves [data-station="chair"]')
  await waitForHabitat(off.page)
  await off.page.click('#hide-seek-moves [data-station="desk_corner"]')
  await waitForHabitat(off.page)
  await off.page.click('#hide-seek-found')
  await off.page.waitForFunction(() => window.__habitat.home.hideSeek.hidden === false)
  await off.page.click('[data-time="dusk"]')
  await waitForHabitat(off.page)
  const remix = await downloadHtml(off.page, 'StarLantern-HideSeek-Remix.html')
  report.quiet.offline = await measureQuiet(off.page)
  assert.ok(
    report.quiet.offline.requests === 0 &&
      report.quiet.offline.draws === 0 &&
      report.quiet.offline.frames === 0 &&
      report.quiet.offline.ms >= 1000,
    JSON.stringify(report.quiet.offline),
  )
  assert.equal(off.http.length, offHttpBefore)
  report.checks.offline = {
    httpRequests: off.http.length,
    remixBytes: remix.bytes.length,
    remixSha256: sha(remix.bytes),
  }
  await off.context.close()

  // 390x844 mobile touch target check.
  const mob = await open('mobile-file', pathToFileURL(playable.path).href + '?diagnostics', true)
  await mob.page.click('#home-hide')
  await mob.page.waitForSelector('#hide-seek-start')
  const mobAudit = await touchAudit(mob.page)
  report.checks.mobile = mobAudit
  assert.equal(mobAudit.overflow, false, JSON.stringify(mobAudit))
  assert.deepEqual(mobAudit.small, [], JSON.stringify(mobAudit))
  assert.deepEqual(mobAudit.obscured, [], JSON.stringify(mobAudit))
  await shot(mob.page, '05-mobile-panel')
  await mob.context.close()

  if (!ci) {
    await copyFile(playable.path, downloadsTarget)
    report.checks.downloadsPath = downloadsTarget
  }

  assert.deepEqual(report.errors, [], JSON.stringify(report.errors))
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await site.close()
}
