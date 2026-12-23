import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const url = new URL(
  'home.html?fresh&persist=off&diagnostics&muteVoice',
  process.env.FORMA_URL || 'http://127.0.0.1:5350/',
)
if (url.hostname !== '127.0.0.1') throw Error('loopback only')
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
page.setDefaultTimeout(30000)
await page.addInitScript(() => {
  const synth = window.speechSynthesis
  window.__guideVoice = { calls: 0, cancellations: 0 }
  if (!synth) return
  const speak = synth.speak.bind(synth),
    cancel = synth.cancel.bind(synth)
  synth.speak = (u) => {
    if (u.volume !== 0 || !u.voice?.localService || !/^zh[-_]CN/i.test(u.voice.lang))
      throw Error('unexpected non-local or audible speech')
    window.__guideVoice.calls++
    return speak(u)
  }
  synth.cancel = () => {
    window.__guideVoice.cancellations++
    return cancel()
  }
})
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const inspect = () => page.evaluate(() => window.formaRoom.inspect())
const send = async (text) => {
  await page.locator('#intent').fill(text)
  await page.locator('#send').click()
}
try {
  await page.goto(url.href)
  await page.waitForFunction(() => window.formaRoom?.inspect().motion?.phase === 'standing', null, {
    timeout: 90000,
  })
  await page.waitForFunction(() => {
    const s = window.formaRoom.inspect()
    return s.frame?.revision === s.issued
  })
  const voiceAvailable = (await inspect()).voice.available
  if (voiceAvailable) {
    await page.locator('#talk').click()
    await page.getByRole('button', { name: '开启本机朗读', exact: true }).click()
  }
  await send('请带我看看哪里挡路')
  await page.waitForFunction(() =>
    document.querySelector('#sentence')?.textContent?.includes('没有发现侵入'),
  )
  const before = await inspect()
  await page.locator('#status').click()
  await page.getByRole('button', { name: '移到通道上', exact: true }).click()
  await page.getByRole('button', { name: '采用摆位', exact: true }).click()
  await page.waitForFunction(() => {
    const s = window.formaRoom.inspect()
    return s.view.focus?.blocked && s.frame?.revision === s.issued
  })
  await send('请带我看看哪里挡路')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'pointing', null, {
    timeout: 30000,
  })
  await page.waitForFunction(() =>
    document.querySelector('#sentence')?.textContent?.includes('侵入预留通道'),
  )
  const after = await inspect()
  assert.deepEqual(after.world.basket, before.world.basket)
  assert.ok(after.motion.point)
  if (voiceAvailable) {
    assert.equal(after.voice.speaking, true)
    const old = await page.evaluate(() => window.__guideVoice.cancellations)
    await send('停下')
    const stopped = await inspect()
    assert.equal(stopped.voice.speaking, false)
    assert.ok((await page.evaluate(() => window.__guideVoice.cancellations)) > old)
    assert.equal(await page.locator('#dialogue').isVisible(), false)
  }
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'standing')
  // Restart and explicitly interrupt; the previous destination must not resume.
  await send('请带我看看哪里挡路')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'walking')
  await send('停下')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'standing')
  await page.waitForTimeout(1200)
  assert.equal((await inspect()).motion.phase, 'standing')
  // A user preview invalidates the route before it can make an old observation.
  await send('请带我看看哪里挡路')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'walking')
  await send('把沙发往左移 25 厘米')
  await page.waitForFunction(() => !!window.formaRoom.inspect().proposals)
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'standing')
  assert.equal(await page.locator('#dialogue').isVisible(), false)
  if (voiceAvailable) {
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForFunction(() => {
      const s = window.formaRoom.inspect()
      return s.frame?.revision === s.issued
    })
    await send('请带我看看哪里挡路')
    await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'pointing', null, {
      timeout: 30000,
    })
    await page.waitForFunction(() => window.formaRoom.inspect().voice.speaking)
    const old = await page.evaluate(() => window.__guideVoice.cancellations)
    await send('把沙发往左移 25 厘米')
    await page.waitForFunction(() => !!window.formaRoom.inspect().proposals)
    assert.equal((await inspect()).voice.speaking, false)
    assert.ok((await page.evaluate(() => window.__guideVoice.cancellations)) > old)
    assert.equal(await page.locator('#dialogue').isVisible(), false)
  }
  // A second sofa's detached cushion blocks the passage while the first sofa is selected.
  await page.goto(url.href)
  await page.waitForFunction(() => window.formaRoom?.inspect().motion?.phase === 'standing', null, {
    timeout: 90000,
  })
  await page.waitForFunction(() => {
    const s = window.formaRoom.inspect()
    return s.frame?.revision === s.issued
  })
  await page.locator('#buy').click()
  await page.locator('#pair').click()
  await page.locator('[data-product="30245044"]').click()
  await page.waitForFunction(() => window.formaRoom.inspect().view.rows.length === 2)
  const basketBefore = await inspect()
  assert.ok(basketBefore.view.totalFen > 0)
  const owner = basketBefore.view.focus.id
  assert.notEqual(owner, basketBefore.world.basket[0].id)
  const choosePart = async () => {
    await page.locator('#more').click()
    await page.getByRole('button', { name: '拿起部件', exact: true }).click()
    await page.getByRole('button', { name: /靠垫 1 ·/ }).click()
  }
  await choosePart()
  await page.getByRole('button', { name: '放地上', exact: true }).click()
  await choosePart()
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('button', { name: '放下', exact: true }).click()
  const loose = await inspect()
  assert.equal(loose.world.layout.parts[0].id, owner)
  assert.equal(loose.world.layout.parts[0].host, null)
  assert.equal(loose.view.rows.find((r) => r.id === owner).loose, true)
  // Select the other sofa through the existing layout panel.
  await page.locator('#status').click()
  await page.locator('#contents button').filter({ hasText: 'STOCKHOLM ·' }).first().click()
  assert.notEqual((await inspect()).focus, owner)
  await send('请带我看看哪里挡路')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.phase === 'pointing', null, {
    timeout: 30000,
  })
  await page.waitForFunction(() => document.querySelector('#sentence')?.textContent?.includes('靠垫 1'))
  assert.match(await page.locator('#sentence').innerText(), /第 2 件 STOCKHOLM的靠垫 1/)
  assert.equal((await inspect()).view.totalFen, basketBefore.view.totalFen)
  assert.deepEqual((await inspect()).world.basket, basketBefore.world.basket)
  await page.locator('#status').click()
  await page.getByRole('button', { name: '归位靠垫 1', exact: true }).click()
  const restored = await inspect()
  assert.equal(restored.world.layout.parts.length, 0)
  assert.deepEqual(restored.world.basket, basketBefore.world.basket)
  assert.equal(restored.view.totalFen, basketBefore.view.totalFen)
  assert.equal(await page.locator('#dialogue').isVisible(), false)
  console.log(
    'voice cancellation',
    voiceAvailable ? 'checked with muted local voice' : 'skipped: no local zh-CN voice',
  )
  assert.equal(errors.length, 0, errors.join('\n'))
  console.log(
    'PASS clear fallback, obstructed approach, pointing, grounded speech, basket unchanged, interruption and stale preview',
  )
} finally {
  await browser.close()
}
