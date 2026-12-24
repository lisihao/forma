/** One continuous Chrome recording. A cursor and an external narration
 * strip are added for visibility. Product state only changes via the UI. */
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { studioBrowser } from './studio-browser.mjs'
import { encode } from './film-encoder.mjs'

if (!process.argv.includes('--device') || !process.argv.includes('--live'))
  throw Error('需要 --device 和 --live，调用本机模型两次并读取一件公开商品')
const test = process.argv.includes('--test')
const url = new URL(
  'studio.html?fresh&diagnostics&optics&blank',
  process.env.FORMA_URL ?? 'http://127.0.0.1:5350',
)
if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || url.username || url.password)
  throw Error('仅限本机')
const ikea =
  'https://www.ikea.cn/cn/zh/p/stockholm-si-de-ge-er-mo-san-ren-sha-fa-xi-ge-lao-la-zi-ran-se-30245044/'
const out = resolve(process.env.FORMA_OUT ?? 'test-results/record-spatial')
mkdirSync(out, { recursive: true })
const cache = mkdtempSync(join(out, 'frames-'))
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  locale: 'zh-CN',
})
const cdp = await p.context().newCDPSession(p)
const events = [],
  shots = [],
  cards = [],
  calls = [],
  errors = []
const pause = (ms) => p.waitForTimeout(ms * (test ? 0.12 : 1))
let x = 676,
  y = 238,
  t0 = 0,
  reads = 0
const mark = (label, text) => {
  const elapsed = events.length ? (performance.now() - t0) / 1000 : 0
  events.push([elapsed, label, text])
  console.log(elapsed.toFixed(2), label, text)
}
async function move(toX, toY, ms = 430) {
  const at = performance.now(),
    ox = x,
    oy = y
  while (true) {
    const t = Math.min(1, (performance.now() - at) / (ms * (test ? 0.1 : 1))),
      k = t * t * (3 - 2 * t)
    x = ox + (toX - ox) * k
    y = oy + (toY - oy) * k
    await p.mouse.move(x, y)
    if (t === 1) return
    await p.waitForTimeout(9)
  }
}
const { settle, snapshot, drag } = studioBrowser(p, { move, record: true })
async function click(s) {
  const node = typeof s === 'string' ? p.locator(s).first() : s
  await node.waitFor({ state: 'visible' })
  await node.scrollIntoViewIfNeeded()
  const b = await node.boundingBox()
  assert.ok(b)
  await move(b.x + b.width / 2, b.y + b.height / 2)
  await pause(155)
  await p.mouse.down()
  await pause(65)
  await p.mouse.up()
  await pause(180)
}
async function ready() {
  await p.waitForFunction(() => window.__studio.status !== 'awaiting', null, { timeout: 95000 })
  const state = await snapshot()
  assert.equal(state.status, 'preview', state.message)
  return state
}
async function adopt() {
  await p.waitForFunction(() => !document.querySelector('#adopt').disabled)
  await click('#adopt')
  await settle()
  assert.equal((await snapshot()).status, 'idle')
}
const capture = async (name) => p.screenshot({ path: join(out, name + '.jpg'), quality: 94 })
cdp.on('Page.screencastFrame', (f) => {
  void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  const name = String(shots.length).padStart(6, '0') + '.jpg'
  writeFileSync(join(cache, name), Buffer.from(f.data, 'base64'))
  shots.push([name, f.metadata.timestamp])
})
p.on('pageerror', (e) => errors.push(e.message))
p.on('response', async (res) => {
  if (res.url().endsWith('/api/models/author')) {
    const answer = await res.json()
    calls.push({
      mode: res.request().postDataJSON().mode,
      usage: answer.usage,
      status: res.status(),
      reply: answer.relation ?? answer.choose,
    })
  }
})
await p.route('**/*', (route) => {
  const u = new URL(route.request().url())
  if (['data:', 'blob:'].includes(u.protocol)) return route.continue()
  if (u.origin !== url.origin) {
    errors.push('unexpected network')
    return route.abort()
  }
  if (u.pathname === '/api/home/read') {
    if (route.request().postDataJSON().url !== ikea || reads > 0) return route.abort()
    reads++
  }
  return route.continue()
})
await p.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div')
    dot.setAttribute('aria-hidden', 'true')
    dot.style.cssText =
      'pointer-events:none;position:fixed;left:0;top:0;width:25px;height:30px;z-index:9999;transform:translate(-55px,-55px);filter:drop-shadow(0 2px 3px #19181888)'
    dot.innerHTML =
      '<svg style="width:100%;height:100%" viewBox="0 0 27 33" fill="#123e32" stroke="white" stroke-width="2" stroke-linejoin="round"><path d="M3 2L4 26L10 21L15 30L21 27L16 18L24 17Z"/></svg>'
    document.body.append(dot)
    window.addEventListener(
      'pointermove',
      (e) => {
        const parent = document.querySelector('dialog[open]') ?? document.body
        if (dot.parentNode !== parent) parent.append(dot)
        dot.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'
      },
      true,
    )
    window.addEventListener('pointerdown', () => (dot.style.scale = '.82'), true)
    window.addEventListener('pointerup', () => (dot.style.scale = '1'), true)
  })
})
const usage = (r) => r.usage.input + ' 入 / ' + r.usage.output + ' 出 token'
try {
  await p.goto(url.href)
  await settle()
  await p.waitForFunction(
    () => document.querySelector('#source').textContent.includes('本机模型'),
    null,
    { timeout: 35000 },
  )
  await p.mouse.move(x, y)
  if (!test) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  t0 = performance.now()
  mark('空间即界面', '同一份声明放入展品和两盏灯。现在还没有照度公式。')
  await pause(1500)
  await click('#modelAuthor')
  await pause(1000)
  mark('本机建模', '模型只看目标和两个功率变量。标定数据、核对样例都留在框架里。')
  await click('#modelHybrid')
  const draft = await ready()
  const first = draft.receipts[0]
  assert.equal(first.source, '本机模型')
  assert.equal(first.checks, 4)
  await pause(700)
  await click('#details')
  mark('核对公式', '本机模型 ' + usage(first) + '。框架推导距离衰减关系，另用 4 组数据核对。')
  await pause(3000)
  await click('#close')
  await adopt()
  await move(695, 479)
  await pause(800)
  mark('第一种解法', '主体需要至少 460 lx 补光。按当前灯位，什么组合的总功率最低？')
  await click('#modelSolve')
  const start = await ready()
  assert.equal(start.frame.current.score, 100)
  await pause(1450)
  await adopt()
  mark('289 种组合', '69 种达标。选中 80 W 和 20 W，预计补光 465.4 lx。')
  await pause(2000)
  await click('#modelAuthor')
  mark('临时换目标', '让功率最高的那盏灯少承担一些。原来的距离和照度约束都要保留。')
  await pause(1450)
  await click('#modelSwitch')
  const choice = await ready()
  const second = choice.receipts[0]
  assert.equal(second.raw.id, 'c1')
  mark('先核对再采用', '模型从四个目标中选出最高单项，' + usage(second) + '。仍需用户确认。')
  await pause(1300)
  await click('label:has(#acknowledge)')
  await adopt()
  await click('#modelSolve')
  const peak = await ready()
  assert.equal(peak.frame.current.score, 55)
  await pause(800)
  await adopt()
  mark('同一房间，两种答案', '每盏 55 W，单灯峰值下降 25 W，总功率增加 10 W。')
  await pause(2200)
  await click('#undo')
  await click('#undo')
  mark('改变位置', '撤回两次操作，回到原目标。把主灯移近，补光读数会变。')
  await drag(start.frame.controls.a.id, 1.8, 2.6)
  const moved = await snapshot()
  assert.ok(moved.frame.inputs.u.value < 1.8)
  await pause(900)
  await click('#modelSolve')
  const compact = await ready()
  assert.equal(compact.frame.current.score, 65)
  await pause(740)
  await adopt()
  mark('重新求解', '主灯距离从 2.22 m 变成 1.79 m，总功率从 100 W 降到 65 W。移动和求解不调用模型。')
  await move(906, 374)
  await pause(2400)
  await capture('optics')
  await click('#file')
  await click(p.getByRole('button', { name: /从网页布置房间/ }))
  mark('换一份输入', '仍在同一个创作台。读取一张宜家中国商品页，让框架生成可操作的试摆空间。')
  await click('#catalogueUrl')
  await p.keyboard.insertText(ikea)
  await click('#catalogueRead')
  await p.waitForFunction(
    () => document.querySelector('#catalogueNotice')?.textContent?.includes('已读取'),
    null,
    { timeout: 60000 },
  )
  await pause(1150)
  await click('#cataloguePreview')
  await ready()
  await pause(870)
  await adopt()
  const shop = await snapshot()
  const sofa = shop.state.layout.objects[0]
  mark('复用素材', '页面提供尺寸和价格。本地模型按部件适配，外形和面料仅供试摆。')
  await move(425, 405)
  await p.mouse.down()
  await move(280, 427, 1250)
  await p.mouse.up()
  await pause(930)
  await click('#fit')
  await pause(580)
  await click('.worldPin')
  await click(p.getByRole('button', { name: '加入购物篮', exact: true }))
  assert.equal((await snapshot()).state.basket.length, 1)
  mark('物件承载业务', '拿下一块坐垫。商品仍按整件计价，只加入本地购物篮。')
  await drag(sofa.id, sofa.pose.x - 0.42, sofa.pose.z + 1.06, 'seat')
  const movedSeat = await snapshot()
  assert.equal(movedSeat.state.layout.parts.length, 1)
  assert.equal(movedSeat.state.basket.length, 1)
  await pause(1700)
  await capture('shopping')
  await click('#undo')
  mark('同一套撤销', '上一步只移动了坐垫。撤销后沙发复原，购物篮保持不变。')
  const final = await snapshot()
  assert.equal(final.state.layout.parts.length, 0)
  assert.equal(final.state.basket.length, 1)
  await move(969, 650)
  await pause(2300)
  if (!test) await cdp.send('Page.stopScreencast')
  mark('', '')
  assert.equal(reads, 1)
  assert.equal(calls.length, 2)
  assert.deepEqual(errors, [])
  if (!test) {
    const strip = await browser.newPage({ viewport: { width: 1440, height: 96 } })
    await strip.setContent(
      '<style>*{box-sizing:border-box}body{display:flex;align-items:center;height:96px;margin:0;padding:0 44px;gap:32px;background:#102d26;color:#f5f6ee;font-family:"PingFang SC",system-ui,sans-serif}b{font-size:22px;font-weight:550;min-width:195px;color:#addec4}span{font-weight:450;font-size:22px}i{margin-left:auto;letter-spacing:.12em;color:#b4d9c5;font:600 17px system-ui}</style><b></b><span></span><i>FORMA</i>',
    )
    for (const [_, name, copy] of events) {
      await strip.evaluate(
        ([a, b]) => {
          document.querySelector('b').textContent = a
          document.querySelector('span').textContent = b
        },
        [name, copy],
      )
      assert.ok(await strip.locator('span').evaluate((el) => el.offsetHeight < 68))
      cards.push(await strip.screenshot({ type: 'jpeg', quality: 98 }))
    }
  }
} catch (e) {
  await capture('failed').catch(() => {})
  throw e
} finally {
  await browser.close()
  writeFileSync(
    join(out, 'capture.json'),
    JSON.stringify({ events, calls, reads, errors, frames: shots.length }, null, 2) + '\n',
  )
}
if (!test) await encode(cache, shots, events, cards, join(out, 'Forma-Spatial.mp4'))
rmSync(cache, { recursive: true, force: true })
