import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import personal from '../examples/habitat/personal-study.json'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { habitatPlayerPaths, packageHabitat } from '../src/composer/portable'
import { playerTemplate } from '../tools/player'

const streams = (html: string) =>
  Array.from(html.matchAll(/unpack\('([A-Za-z0-9+/=]+)'\)/g), (match) => match[1])
const unpack = (value: string) => gunzipSync(Buffer.from(value, 'base64'))

test(
  'compressed Habitat stylesheet is exact, CSP-preserving, and survives offline re-export',
  { timeout: 150_000 },
  async () => {
    const template = await playerTemplate('habitat')
    const [css64, js64] = streams(template)
    assert.ok(css64 && js64)
    const cssBuild = await build({
      entryPoints: ['src/habitat/app.ts', 'src/habitat/habitat.css'],
      outdir: 'player',
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      minify: true,
      legalComments: 'inline',
      loader: { '.woff2': 'dataurl', '.html': 'text' },
      define: { __FORMA_SPLAT_PLAYER__: 'false' },
      plugins: [
        {
          name: 'optional-splat-actor',
          setup(builder) {
            builder.onResolve({ filter: /^\.\/actor-splat-gnm$/ }, ({ resolveDir }) => ({
              path: resolve(resolveDir, 'actor-splat-gnm/index.ts'),
              sideEffects: false,
            }))
          },
        },
      ],
      logLevel: 'silent',
    })
    const expectedCss = cssBuild.outputFiles.find((file) => file.path.endsWith('.css'))!
    const hash = (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
    assert.equal(hash(unpack(css64)), hash(expectedCss.contents))
    assert.ok(unpack(js64).length > 100_000)
    assert.match(template, /<style id="forma-style-gate">html\{visibility:hidden\}<\/style>/)
    assert.match(template, /style-src 'unsafe-inline'; img-src data: blob:/)
    assert.doesNotMatch(template, /style-src[^;]*blob:/)
    const studio = await playerTemplate('studio')
    assert.ok(!studio.includes('forma-style-gate'))
    assert.match(studio, /<style>/)

    const paths = habitatPlayerPaths(template, 'anime-code')
    const resources = Object.fromEntries(paths.map((key) => [key, readFileSync('public' + key)]))
    const { session, skin } = openHabitat({
      ...personal,
      character: { ...personal.character, actor: 'anime-code' },
    })
    const html = packageHabitat(saveHabitat(session, skin), template, resources)
    mkdirSync('.local/template-pack', { recursive: true })
    const dir = mkdtempSync('.local/template-pack/test-')
    const file = join(dir, 'initial.html')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, html)
    const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    try {
      for (const fallback of [false, true]) {
        const context = await browser.newContext({ offline: true, acceptDownloads: true })
        if (fallback)
          await context.addInitScript(() => {
            Object.defineProperty(CSSStyleSheet.prototype, 'replaceSync', { value: undefined })
          })
        const page = await context.newPage(),
          errors: string[] = [],
          http: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('request', (request) => {
          if (/^https?:/.test(request.url())) http.push(request.url())
        })
        await page.goto(pathToFileURL(resolve(file)).href + '?diagnostics')
        await page.waitForFunction(
          () => (window as any).__habitat?.stage?.metrics?.frames > 0,
          undefined,
          { timeout: 60_000 },
        )
        const applied = await page.evaluate(() => ({
          visibility: getComputedStyle(document.documentElement).visibility,
          font: getComputedStyle(document.body).fontFamily,
          gate: document.getElementById('forma-style-gate')?.textContent,
          rules: (document.getElementById('forma-style-gate') as HTMLStyleElement).sheet?.cssRules
            .length,
        }))
        assert.equal(applied.visibility, 'visible')
        assert.match(applied.font, /Geist/, JSON.stringify({ fallback, applied, errors }))
        assert.equal(applied.gate, 'html{visibility:hidden}')
        if (fallback) assert.ok(applied.rules! > 1)
        await page.click('#export')
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.click('#share-download'),
        ])
        const exported = join(dir, fallback ? 'fallback.html' : 'export.html')
        await download.saveAs(exported)
        const reopened = readFileSync(exported, 'utf8')
        const reopenedStreams = streams(reopened)
        assert.equal(reopenedStreams.length, 2)
        assert.equal(hash(unpack(reopenedStreams[0])), hash(unpack(css64)))
        assert.equal(hash(unpack(reopenedStreams[1])), hash(unpack(js64)))
        assert.equal(
          hash(Buffer.from(reopenedStreams[0], 'base64')),
          hash(Buffer.from(css64, 'base64')),
        )
        assert.equal(hash(Buffer.from(reopenedStreams[1], 'base64')), hash(Buffer.from(js64, 'base64')))
        assert.match(reopened, /<style id="forma-style-gate">html\{visibility:hidden\}<\/style>/)
        await page.goto(pathToFileURL(resolve(exported)).href + '?diagnostics')
        await page.waitForFunction(
          () => (window as any).__habitat?.stage?.metrics?.frames > 0,
          undefined,
          { timeout: 60_000 },
        )
        assert.equal(
          await page.evaluate(() => getComputedStyle(document.documentElement).visibility),
          'visible',
        )
        await page.click('#export')
        const [secondDownload] = await Promise.all([
          page.waitForEvent('download'),
          page.click('#share-download'),
        ])
        const second = join(dir, fallback ? 'fallback-second.html' : 'export-second.html')
        await secondDownload.saveAs(second)
        const secondStreams = streams(readFileSync(second, 'utf8'))
        assert.equal(secondStreams.length, 2)
        assert.equal(hash(unpack(secondStreams[0])), hash(unpack(css64)))
        assert.equal(hash(unpack(secondStreams[1])), hash(unpack(js64)))
        assert.deepEqual(errors, [])
        assert.deepEqual(http, [])
        await context.close()
      }
    } finally {
      await browser.close()
    }
  },
)
