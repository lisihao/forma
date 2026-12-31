/** Run after npm run build. --lan serves only dist on a local network interface.
 * --deliver retains desktop Chrome evidence, never a physical-device signoff. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { BlockList } from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { probeTls, showTestRoot } from './mobile-probe-tls.mjs'

const [option, address, ...extra] = process.argv.slice(2)
if (
  extra.length ||
  (address && option !== '--lan') ||
  ![undefined, '--lan', '--deliver'].includes(option)
)
  throw Error('用法：node tools/mobile-probe-check.mjs [--deliver | --lan [局域网 IPv4]]')
await readFile('dist/mobile-probe.html').catch(() => {
  throw Error('请先运行 npm run build')
})

async function lan() {
  const available = Object.values(networkInterfaces())
    .flat()
    .filter(
      (nic) =>
        nic?.family === 'IPv4' && !nic.internal && nic.cidr && Number(nic.cidr.split('/')[1]) > 0,
    )
  if (!available.length) throw Error('未发现局域网 IPv4，请先连接可信 Wi-Fi')
  const nic = address
    ? available.find((n) => n.address === address)
    : available.length === 1 && available[0]
  if (!nic)
    throw Error(
      '请用 --lan 指定手机所在网络的本机地址，可选 ' + available.map((n) => n.address).join('、'),
    )
  // A Wi-Fi network need not have an RFC 1918 address. Bind one interface
  // and accept only clients on its actual local IPv4 subnet.
  const subnet = new BlockList()
  subnet.addSubnet(nic.address, Number(nic.cidr.split('/')[1]))
  const { tls, root } = probeTls(nic.address, process.env.FORMA_PROBE_CERT, process.env.FORMA_PROBE_KEY)
  if (root) showTestRoot(root)
  const site = await servePages({
    host: nic.address,
    prefix: '/',
    allow: (ip) => subnet.check(ip),
    tls,
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0))
  const url = site.url + 'mobile-probe.html'
  console.log('在同一可信 Wi-Fi 上用 iOS Safari 或 Android Chrome 打开，按 Ctrl+C 停止服务。\n' + url)
  try {
    // Optional, local only. Some Node distributions include this with npm.
    const require = createRequire(import.meta.url)
    const npm = resolve(process.execPath, '../../lib/node_modules/npm')
    const qr = require(require.resolve('qrcode-terminal', { paths: [npm] }))
    qr.generate(url, { small: true })
  } catch {
    console.log('未找到本机二维码工具，请输入上方地址。')
  }
}

// Keep at least the original set of reachable controls. Hiding a small
// button or covering it with another one must not turn this check green.
const minTouchTargets = {
  'co-built-home': 19,
  'project-island': 23,
  'golden-meadow': 19,
  'living-mechanics': 30,
}
const scenes = Object.keys(minTouchTargets)
const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const path = resolve(
  option === '--deliver' ? 'deliverables/Habitat-Q5-Prep' : 'test-results/mobile-probe',
)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function drag(page, session, id) {
  await page.waitForFunction(
    (id) => {
      const dialog = document.querySelector('#test')
      return (
        !dialog.open ||
        (dialog.dataset.phase === 'drag' && dialog.querySelector('iframe')?.src.endsWith('#' + id))
      )
    },
    id,
    { polling: 100 },
  )
  // Send a browser touch gesture through the production canvas, not synthetic
  // DOM pointer events. Polling or screenshots in the child would add rAF.
  const point = await page.evaluate(() => {
    const frame = document.querySelector('iframe')
    if (!frame) throw Error(document.querySelector('#scenes').textContent)
    const doc = frame.contentDocument
    const canvas = doc.querySelector('#scene')
    const r = canvas.getBoundingClientRect()
    for (const y of [0.27, 0.38, 0.5]) {
      const x = Math.round(r.left + r.width * 0.42),
        top = Math.round(r.top + r.height * y)
      if (doc.elementFromPoint(x, top) === canvas) return { x, y: top }
    }
    throw Error('场景没有可拖动区域')
  })
  const touch = (type, x = point.x) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: point.y, id: 1 }],
    })
  // A single CDP touch move can block for seconds on a CPU renderer. Stop
  // after enough real draws, leaving time for touchEnd before the 30 s timeout.
  const frames = () =>
    page.evaluate((id) => {
      const view = document.querySelector('iframe')?.contentWindow?.__habitat
      if (view?.spec.meta.id !== id) throw Error('场景在拖动期间已退出 ' + id)
      return view.stage.metrics.frames
    }, id)
  const before = software ? await frames() : 0
  const start = Date.now()
  await touch('touchStart')
  try {
    for (let n = 1; n <= 150; n++) {
      await touch('touchMove', point.x + Math.round(48 * Math.sin(n / 9)))
      const elapsed = Date.now() - start
      if (elapsed < 2000) continue
      if (!software && n >= 16) break
      if (software && (elapsed >= 22000 || (n >= 8 && (await frames()) - before >= 8))) break
    }
  } finally {
    await touch('touchEnd')
  }
}

async function check(browser, site, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const source = mobile ? 'emulated' : 'desktop'
  // Keep both CSS viewports. Give the slowest hosted CPUs headroom for
  // the same frame-count assertions, without changing the production probe.
  const deviceScaleFactor = (mobile ? 2 : 1) * (software ? 0.375 : 1)
  console.log('Checking', source, { ...viewport, deviceScaleFactor, software })
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport,
    deviceScaleFactor,
    isMobile: mobile,
    hasTouch: mobile,
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(100_000)
  const errors = []
  const issue = (message) => errors.push(message.slice(0, 320))
  page.on('pageerror', (error) => issue(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') issue(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) issue(r.status() + ' ' + r.url())
  })
  page.on('request', (r) => {
    const url = r.url()
    if (/^https?:/.test(url) && (!url.startsWith(site.url) || url.includes('/api/'))) issue(url)
  })
  const fit = async () =>
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.body.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('button,select')]
            .filter((el) => el.offsetWidth)
            .every((el) => {
              const box = el.getBoundingClientRect()
              return box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= innerWidth
            }),
      ),
    )
  const shot = (name) =>
    page.screenshot({
      path: resolve(path, source + name + '.png'),
      scale: 'css',
      fullPage: name === '-full',
    })
  try {
    await page.goto(site.url + 'mobile-probe.html', { waitUntil: 'networkidle' })
    const ua = await page.evaluate(() => navigator.userAgent)
    assert.ok(await page.isDisabled('#json'))
    assert.deepEqual(
      await page.locator('#scenes a').evaluateAll((links) => links.map((a) => a.href)),
      scenes.map((id) => site.url + 'habitat.html#' + id),
    )
    await page.selectOption('#source', source)
    await page.selectOption('#mode', mobile ? 'drag' : 'wheel')
    await fit()
    await shot('-start')
    await page.click('#run')
    if (mobile) {
      const session = await ctx.newCDPSession(page)
      for (const id of scenes) await drag(page, session, id)
    }
    await page.locator('#test').waitFor({ state: 'hidden', timeout: 320_000 })
    await fit()
    await shot('')
    await shot('-full')
    const copy = async (id) => {
      await page.click('#' + id)
      await page.waitForFunction(
        (label) => document.querySelector('#copy-status').textContent.includes(label),
        id === 'json' ? 'JSON' : 'Markdown',
      )
      return page.evaluate(() => navigator.clipboard.readText())
    }
    const json = await copy('json'),
      md = await copy('markdown')
    const receipt = JSON.parse(json)
    assert.equal(receipt.physicalDeviceVerified, false)
    assert.equal(receipt.device.userAgent, ua)
    assert.equal(receipt.device.automated, true)
    assert.equal(receipt.measured, 4, json)
    assert.deepEqual(
      receipt.scenes.map((m) => m.scene),
      scenes,
    )
    assert.ok(md.includes(ua) && md.includes('桌面 Chrome 触控模拟 ≠ 实体手机实测'))
    for (const m of receipt.scenes) {
      assert.equal(m.source, source)
      assert.ok(md.includes('#' + m.scene))
      assert.equal(m.viewport.innerWidth, viewport.width)
      assert.equal(m.viewport.innerHeight, viewport.height)
      assert.equal(m.viewport.devicePixelRatio, deviceScaleFactor)
      assert.equal(m.rendererDpr, deviceScaleFactor)
      assert.ok(!m.viewport.overflow && m.viewport.scrollWidth <= viewport.width)
      assert.ok(m.webgl.available && m.webgl.extensions.length > 0)
      assert.ok(!m.webgl.contextLost && m.webgl.lostEvents === 0)
      const { interaction, idle, targets } = m
      assert.equal(interaction.input, mobile ? 'touch' : 'scripted-wheel')
      if (interaction.initialWindow)
        console.log(
          source,
          m.scene,
          'extended wheel sampling; first window',
          JSON.stringify(interaction.initialWindow),
          'total',
          JSON.stringify(interaction),
        )
      assert.ok(
        interaction.samples >= 5 && interaction.renderedFrames >= 6,
        JSON.stringify(interaction),
      )
      for (const p of [interaction.fps, interaction.intervalMs]) assert.ok(p.p95 >= p.p50 && p.p50 > 0)
      assert.ok(
        idle.zeroRaf &&
          idle.durationMs >= 1000 &&
          !idle.requests &&
          !idle.callbacks &&
          !idle.renderedFrames,
        JSON.stringify(idle),
      )
      assert.ok(targets.total > 0 && targets.small.length <= targets.total)
      assert.ok(targets.small.every((s) => s.width < 44 || s.height < 44))
      if (mobile) {
        assert.ok(targets.total >= minTouchTargets[m.scene], m.scene + ': fewer reachable controls')
        assert.deepEqual(targets.small, [], m.scene + ': target smaller than 44 CSS px')
        assert.deepEqual(targets.obscured, [], m.scene + ': target center is covered')
      }
      console.log(
        source,
        m.scene,
        interaction.samples,
        'intervals, idle requests',
        idle.requests,
        'small targets',
        targets.small.length + '/' + targets.total,
      )
    }
    assert.deepEqual(errors, [])
    await writeFile(resolve(path, source + '.json'), json + '\n')
    await writeFile(resolve(path, source + '.md'), md)
    if (!mobile) {
      // These negative controls are never included in the saved browser receipts.
      await page.selectOption('#mode', 'drag')
      await page.click('[data-scene="co-built-home"] button')
      await page.waitForSelector('#test[data-phase="drag"]')
      await page.evaluate(() => {
        const scene = document.querySelector('iframe').contentDocument.querySelector('#scene')
        scene.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
      })
      await page.locator('#test').waitFor({ state: 'hidden' })
      await page.click('#json')
      const lost = JSON.parse(await page.inputValue('#output')).scenes[0]
      assert.equal(lost.outcome, 'error')
      assert.ok(lost.webgl.lostEvents > 0)
      // A stopped run must not leave a late writer or present an older pass.
      await page.click('#run')
      await page.click('#stop')
      await page.locator('#test').waitFor({ state: 'hidden' })
      assert.equal(await page.locator('iframe').count(), 0)
      assert.equal(
        await page.locator('[data-scene="co-built-home"]').getAttribute('data-outcome'),
        'cancelled',
      )
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined })
        document.execCommand = () => false
      })
      await page.click('#json')
      assert.ok(await page.isVisible('#output'))
      const stopped = JSON.parse(await page.inputValue('#output'))
      assert.equal(stopped.measured, 0)
      assert.deepEqual(stopped.missing, scenes.slice(1))
    }
    return { viewport, deviceScaleFactor, software, source, sha256: sha(json + '\n') }
  } catch (e) {
    console.error(errors, await page.locator('#step').textContent())
    await shot('-failure').catch(() => {})
    throw e
  } finally {
    await ctx.close()
  }
}

async function run() {
  await mkdir(path, { recursive: true })
  const site = await servePages()
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--mute-audio',
      ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
    ],
  })
  try {
    const results = []
    for (const mobile of [false, true]) results.push(await check(browser, site, mobile))
    assert.deepEqual(site.errors, [])
    const entry = await readFile('dist/mobile-probe.html')
    await writeFile(
      resolve(path, 'probe-check.json'),
      JSON.stringify(
        {
          chrome: browser.version(),
          platform: process.platform + '-' + process.arch,
          entrySha256: sha(entry),
          evidence: 'Desktop Chrome automation and touch emulation only. No physical device tested.',
          results,
        },
        null,
        2,
      ) + '\n',
    )
    console.log('Verified desktop Chrome and touch emulation only', browser.version(), path)
  } finally {
    await browser.close()
    await site.close()
  }
}

if (option === '--lan') await lan()
else await run()
