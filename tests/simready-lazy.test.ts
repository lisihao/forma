import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

// This exercise uses a real browser so the test distinguishes a dynamically
// loaded network module from an eagerly bundled Node import. CI also runs the
// full offline screenshot-import workflow through pages-check.
test(
  'the index and screenshot examples load on demand and cancelled catalog opens stay cancelled',
  {
    skip: process.env.FORMA_PREVIEW_TEST !== '1' && 'Set FORMA_PREVIEW_TEST=1 for browser tests',
  },
  async () => {
    const server = await createServer({
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, hmr: false },
    })
    await server.listen()
    const address = server.httpServer!.address()
    assert.ok(address && typeof address !== 'string')
    const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    try {
      const page = await browser.newPage()
      const requests: string[] = []
      page.on('request', (request) => requests.push(request.url()))
      await page.goto('http://127.0.0.1:' + address.port + '/', { waitUntil: 'networkidle' })
      await page.evaluate(
        `document.body.insertAdjacentHTML('beforeend', '<dialog id="sheet"><h2 id="dialogTitle"></h2><button id="close"></button><div id="panel"></div></dialog><div id="feedback"></div>')`,
      )
      await page.evaluate(`(async () => {
      const [catalog, panel, session, example, importer] = await Promise.all([
        import('/src/assets-hub/simready.ts'), import('/src/assets-hub/panel.ts'),
        import('/src/composer/habitat-session.ts'), import('/examples/habitat/personal-study.json?import'),
        import('/plugins/importer-screenshot/index.ts')
      ])
      window.testCatalog = catalog
      window.testSession = session.openHabitat(example.default).session
      window.testHub = () => panel.openAssetHub(() => window.testSession, () => {})
      window.testPlugin = importer.default
    })()`)
      assert.equal(await page.evaluate('window.testCatalog.simreadyIndexReady()'), false)
      assert.equal(
        requests.some((url) => url.includes('forma:simready-index')),
        false,
      )
      assert.equal(
        requests.some((url) => url.includes('sample-images')),
        false,
      )

      let begin!: () => void, release!: () => void
      const started = new Promise<void>((resolve) => {
        begin = resolve
      })
      const paused = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/*simready-index*', async (route) => {
        begin()
        await paused
        await route.continue()
      })
      try {
        await page.evaluate('window.testHub()')
        await started
        assert.match(await page.locator('#panel').innerText(), /正在载入/)
        await page.getByText('取消', { exact: true }).click()
        assert.equal(await page.locator('#sheet').getAttribute('open'), null)
      } finally {
        release()
      }
      await page.waitForFunction('window.testCatalog.simreadyIndexReady()')
      assert.equal(await page.locator('#sheet').getAttribute('open'), null)
      assert.equal(await page.evaluate("window.testCatalog.simready.page('').total"), 3285)
      await page.evaluate('window.testHub()')
      await page.waitForSelector('#asset-source option[value="nvidia-simready"]', { state: 'attached' })
      await page.locator('#close').click()

      await page.evaluate(`(() => {
      const root = document.createElement('div'); document.body.append(root)
      const signal = new AbortController().signal
      window.testPlugin.register({ importers: { register(extension) {
        window.testReview = extension.review({ root, signal, offline: true, preview() {}, error() {} })
        return { dispose() {} }
      } } })
    })()`)
      await page.waitForFunction(
        `[...document.querySelectorAll('[data-shot-example]')].length === 2 && [...document.querySelectorAll('[data-shot-example]')].every(e => !e.disabled)`,
      )
      assert.ok(requests.some((url) => url.includes('sample-images')))
      assert.equal(
        await page.evaluate(
          `[...document.querySelectorAll('[data-shot-example] img')].every(e => e.src.startsWith('data:image/'))`,
        ),
        true,
      )
      await page.close()
    } finally {
      await browser.close()
      await server.close()
    }
  },
)
