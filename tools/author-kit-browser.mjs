import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

async function createWidget(verify) {
  const work = await mkdtemp(resolve('test-results/author-light-'))
  try {
    await symlink(resolve('src'), join(work, 'src'), 'junction')
    const plugin = join(work, 'plugins/author-light')
    execFileSync(
      process.execPath,
      [resolve('tools/habitat.mjs'), 'create-plugin', 'widget', 'author-light'],
      { cwd: work },
    )
    for (const name of ['index.ts', 'selftest.test.ts']) {
      const path = join(plugin, name),
        template = await readFile(path, 'utf8')
      assert.ok(template.includes('0xe5a84b'), '请更新作者包中的点亮色示例')
      await writeFile(path, template.replaceAll('0xe5a84b', '0x36bfa4'))
    }
    return await verify('plugin', plugin)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

const sample = 'examples/author-kit/amber-home.world.json'
const asset = 'examples/author-kit/amber-chime.asset.json'
const reward = 'asset://local/amber-chime@1'
const title = '琥珀海湾'
const cartridge = '月湾夜航'
const state = (p) =>
  p.evaluate(() => {
    const { spec, home, bill, pluginErrors, environment } = window.__habitat
    return {
      title: spec.meta.title,
      lamp: environment.lampGlow,
      earned: home.earned,
      calls: bill.calls,
      mounted: spec.widgets.find((w) => w.id === 'window_hook')?.asset,
      pluginErrors,
    }
  })

// Check the actual production entry separately from the offline HTML. Register
// via the public SDK in a fresh origin, never seed localStorage or earned items.
async function liveEntry(browser, report) {
  const site = await servePages()
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(60_000)
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(site.url))
      report.errors.push('unexpected external request')
  })
  try {
    await page.goto(site.url + 'habitat.html?diagnostics#co-built-home')
    await waitForHabitat(page)
    await page.evaluate(
      async (pkg) => {
        const { assetPackage, localStore } = await import(new URL('./composer.mjs', location.href).href)
        await localStore().register(assetPackage.parse(pkg).entry)
      },
      JSON.parse(await readFile(asset, 'utf8')),
    )
    await page.click('#world-open')
    await page.fill('#world-ir', await readFile(sample, 'utf8'))
    await page.click('#world-compile')
    await page.locator('#sheet').waitFor({ state: 'hidden' })
    await page.click('#home-play')
    await page.waitForSelector('[data-ferry=action]')
    assert.match(await page.innerText('#home-game'), /琥珀风铃/)
    assert.deepEqual(site.errors, [])
    assert.equal((await state(page)).calls, 0)
    report.productionEntry = { scene: '#co-built-home', offered: reward }
  } finally {
    await page.close()
    await site.close()
  }
}

export async function run({ pack, verify, verifyHtml }, deliver) {
  const dir = resolve(deliver ? 'deliverables/Habitat-Q5-Prep/author-kit' : 'test-results/author-kit')
  await mkdir(dir, { recursive: true })
  await mkdir('test-results', { recursive: true })
  const widget = await createWidget(verify)
  const work = await mkdtemp(resolve('test-results/author-kit-'))
  const original = join(work, 'amber.html')
  const report = {
    widget,
    reward,
    kind: 'Desktop Chrome automation, not a human trial',
    files: {},
    sessions: [],
    errors: [],
    httpRequests: 0,
  }
  async function record(path) {
    const bytes = await readFile(path),
      info = await verifyHtml(bytes)
    assert.deepEqual(info.rewards, [reward])
    report.files[path.split('/').at(-1)] = {
      ...info,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
    return info
  }
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--mute-audio',
      ...(process.env.FORMA_CI_SWIFTSHADER === '1'
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
        : []),
    ],
  })
  report.chrome = browser.version()

  async function open(path) {
    const context = await browser.newContext({
      offline: true,
      acceptDownloads: true,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    context.on('request', (r) => {
      if (/^https?:/.test(r.url())) report.httpRequests++
    })
    page.on('pageerror', (e) => report.errors.push(e.message))
    page.on('console', (e) => {
      if (e.type() === 'error') report.errors.push(e.text().slice(0, 240))
    })
    await page.goto(pathToFileURL(path).href + '?diagnostics')
    await page.waitForFunction(
      () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    )
    await waitForHabitat(page)
    const initial = await state(page)
    assert.deepEqual(initial.pluginErrors, [])
    assert.deepEqual(initial.earned, [], '个人收藏不能传给接收者')
    assert.equal(initial.calls, 0)
    report.sessions.push(initial)
    return page
  }
  async function save(page, name) {
    await page.click('#export')
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#share-download')])
    const out = join(dir, name)
    await download.saveAs(out)
    assert.equal((await record(out)).title, title)
    const final = await state(page)
    assert.equal(final.calls, 0)
    assert.deepEqual(final.pluginErrors, [])
    await page.context().close()
    return out
  }
  try {
    await verify('world', sample)
    await liveEntry(browser, report)
    await pack(sample, asset, original)
    await record(original)
    const page = await open(original)
    await page.click('#home-play')
    await page.click('[data-ferry=action]')
    await page.click('[data-ferry=guide]')
    for (let round = 0; round < 8; round++) {
      await page.waitForFunction(
        (round) => {
          const g = window.__habitat.home.game
          return g.round === round && !g.caught
        },
        round,
        { timeout: 8000, polling: 75 },
      )
      await page.click('[data-ferry-lane].is-guided')
    }
    await page.waitForFunction(() => window.__habitat.home.game.phase === 'won', null, {
      timeout: 10000,
    })
    report.caught = await page.evaluate(() => window.__habitat.home.game.score)
    await page.click('[data-ferry=action]')
    await page.waitForFunction(() => window.__habitat.home.earned.length > 0)
    assert.deepEqual((await state(page)).earned, [reward])
    await page.click('#home-build')
    await page.click('#home-preview')
    await page.click('#home-adopt')
    await waitForHabitat(page)
    assert.equal((await state(page)).mounted, reward)
    assert.equal((await state(page)).lamp, 0)
    await page.click('[data-time=night]')
    await waitForHabitat(page)
    assert.equal((await state(page)).lamp, 1)
    await page.screenshot({ path: join(dir, 'amber-night.png') })

    // Edit the actual offline blueprint. Renaming the cartridge is visible in play.
    await page.click('#world-open')
    const ir = JSON.parse(await page.inputValue('#world-ir'))
    ir.world.title = title
    ir.objects.find((o) => o.id === 'home_console').config.cartridges[0].title = cartridge
    await page.fill('#world-ir', JSON.stringify(ir, null, 2))
    await page.click('#world-compile')
    await page.locator('#sheet').waitFor({ state: 'hidden' })
    assert.equal((await state(page)).title, title)
    assert.equal(await page.innerText('#home-play'), cartridge)
    const second = await save(page, 'recipient.html')

    const player = await open(second)
    assert.equal((await state(player)).mounted, reward)
    assert.equal(await player.innerText('#home-play'), cartridge)
    await player.click('#home-play')
    await player.click('[data-ferry=action]')
    await player.click('[data-ferry=guide]')
    await player.click('[data-ferry-lane].is-guided')
    report.recipientScore = await player.evaluate(() => window.__habitat.home.game.score)
    assert.equal(report.recipientScore, 1)
    await player.keyboard.press('Escape')
    await player.click('[data-time=day]')
    assert.equal((await state(player)).lamp, 0)
    await player.click('[data-time=night]')
    await waitForHabitat(player)
    assert.equal((await state(player)).lamp, 1)
    await player.screenshot({ path: join(dir, 'recipient-night.png') })
    const third = await save(player, 'third-export.html')

    const reopened = await open(third)
    assert.equal((await state(reopened)).mounted, reward)
    assert.equal(await reopened.innerText('#home-play'), cartridge)
    await reopened.click('#world-open')
    const again = JSON.parse(await reopened.inputValue('#world-ir'))
    assert.equal(again.world.title, title)
    assert.equal(
      again.objects.find((o) => o.id === 'home_console').config.cartridges[0].title,
      cartridge,
    )
    assert.equal(report.httpRequests, 0)
    assert.deepEqual(report.errors, [])
    report.ok = true
    return {
      chrome: report.chrome,
      widget: widget.id,
      reward,
      title,
      recipientScore: report.recipientScore,
      httpRequests: report.httpRequests,
      report: join(dir, 'report.json'),
    }
  } finally {
    await browser.close()
    await rm(work, { recursive: true, force: true })
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  }
}
