/** Silent, loopback-only browser check. Browser audio is muted at process level;
 * every speech call is also blocked unless the utterance has a local zh-CN
 * voice and volume exactly zero. No system volume settings are changed. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const out = resolve('test-results/home/voice')
await mkdir(out, { recursive: true })
const base = new URL(
  process.env.FORMA_HOME_URL ?? new URL('home.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/'),
)
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password)
  throw Error('需要本机页面')
base.search = '?diagnostics&muteVoice&persist=off'
const target = base.href
const result = { target, startedAt: new Date().toISOString(), checks: [], errors: [] }
let browser
async function context(noVoices = false) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    return ['http:', 'https:'].includes(u.protocol) && u.hostname !== '127.0.0.1'
      ? route.abort()
      : route.continue()
  })
  await ctx.addInitScript(
    ({ noVoices }) => {
      const s = window.speechSynthesis
      window.__voiceAudit = { calls: [], events: [], blocked: 0 }
      if (!s) return
      if (noVoices)
        Object.defineProperty(s, 'getVoices', { value: () => [], writable: false, configurable: false })
      const original = s.speak
      Object.defineProperty(s, 'speak', {
        writable: false,
        configurable: false,
        value: function (u) {
          const audit = window.__voiceAudit
          const safe =
            u.volume === 0 &&
            !!u.voice &&
            u.voice.localService === true &&
            /^zh[-_]CN/i.test(u.voice.lang)
          audit.calls.push({
            volume: u.volume,
            local: u.voice?.localService ?? false,
            lang: u.voice?.lang ?? '',
          })
          if (!safe) {
            audit.blocked++
            throw Error('Speech safety guard rejected utterance')
          }
          Object.defineProperty(u, 'volume', { value: 0, writable: false, configurable: false })
          Object.defineProperty(u, 'voice', { value: u.voice, writable: false, configurable: false })
          for (const event of ['start', 'end', 'error'])
            u.addEventListener(event, () => audit.events.push(event))
          return original.call(s, u)
        },
      })
    },
    { noVoices },
  )
  return ctx
}
const read = (page) => page.evaluate(() => window.formaRoom.inspect().voice)
async function ready(page) {
  await page.goto(target, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.formaRoom?.inspect()?.motion?.phase === 'standing', null, {
    timeout: 60000,
  })
}
async function enable(page) {
  await page.locator('#talk').click()
  await page.locator('#panel').getByRole('button', { name: '开启本机朗读', exact: true }).click()
}
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  const live = await context(),
    page = await live.newPage()
  await ready(page)
  await page.waitForTimeout(3000)
  const available = (await read(page)).available
  if (!available) {
    result.checks.push({
      name: 'real-local-voice',
      status: 'skipped',
      reason: '浏览器未提供本机普通话语音',
    })
  } else {
    await enable(page)
    await page.waitForFunction(() => window.__voiceAudit.calls.length > 0, null, { timeout: 10000 })
    const during = await read(page)
    assert.equal(during.enabled, true)
    assert.equal(during.speaking, true)
    await page.waitForFunction(
      () => window.__voiceAudit.events.some((x) => x === 'end' || x === 'error'),
      null,
      { timeout: 30000 },
    )
    const audit = await page.evaluate(() => window.__voiceAudit)
    assert.equal(audit.blocked, 0)
    assert.ok(audit.calls.length > 0)
    assert.ok(audit.calls.every((c) => c.volume === 0 && c.local && /^zh[-_]CN/i.test(c.lang)))
    assert.ok(audit.events.includes('start'))
    assert.ok(audit.events.includes('end'))
    assert.ok(!audit.events.includes('error'))
    await page.waitForFunction(() => !window.formaRoom.inspect().voice.speaking, null, {
      timeout: 5000,
    })
    await page.waitForFunction(() => document.querySelector('#dialogue').hidden, null, {
      timeout: 5000,
    })
    result.checks.push({
      name: 'real-local-voice',
      status: 'passed',
      calls: audit.calls,
      events: audit.events,
      final: await read(page),
    })
  }
  await page.screenshot({ path: resolve(out, 'local.png') })
  await live.close()
  const fallback = await context(true),
    p = await fallback.newPage()
  await ready(p)
  assert.equal((await read(p)).available, false)
  await enable(p)
  await p.waitForFunction(() => document.body.innerText.includes('没有可用的本地普通话语音'), null, {
    timeout: 5000,
  })
  const status = await read(p),
    audit = await p.evaluate(() => window.__voiceAudit)
  assert.equal(status.enabled, false)
  assert.equal(status.speaking, false)
  assert.equal(audit.calls.length, 0)
  assert.equal(audit.blocked, 0)
  await p.screenshot({ path: resolve(out, 'fallback.png') })
  result.checks.push({ name: 'no-local-voice-fallback', status: 'passed', voice: status })
  await fallback.close()
} catch (error) {
  result.errors.push(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await browser?.close()
  result.finishedAt = new Date().toISOString()
  await writeFile(resolve(out, 'receipt.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result))
}
