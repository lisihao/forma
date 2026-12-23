/** Capture the real page, cursor and timing. The strip below the browser is
 * narration. --device is opt-in and uses one live OS model call. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { encode } from './film-encoder.mjs'

const url = new URL('lab.html', process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname))
  throw Error('需要本机服务')
const test = process.argv.includes('--test'),
  device = process.argv.includes('--device')
const dir = resolve('test-results/lab/record'),
  out = resolve('deliverables/Forma')
mkdirSync(dir, { recursive: true })
mkdirSync(out, { recursive: true })
const cache = mkdtempSync(join(dir, 'frames-'))
const browser = await chromium.launch({ channel: 'chrome' })
const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
const cdp = await p.context().newCDPSession(p)
const shots = [],
  events = [],
  errors = [],
  calls = [],
  cards = []
const sleep = (ms) => p.waitForTimeout(ms * (test ? 0.12 : 1))
const loc = (s) => p.locator(s).first()
const wait = () =>
  p.waitForFunction(
    () =>
      document.querySelector('#busy').hidden &&
      document.querySelector('#stage').dataset.phase === 'clear' &&
      document.querySelector('#surface canvas')?.getAttribute('aria-busy') !== 'true',
  )
const center = async (s) => {
  const l = loc(s)
  await l.scrollIntoViewIfNeeded()
  const box = await l.boundingBox()
  assert.ok(box, s)
  return [box.x + box.width / 2, box.y + box.height / 2]
}
let x = 735,
  y = 122,
  t0 = 0
const move = async (a, b, time = 370) => {
  const start = performance.now(),
    ox = x,
    oy = y
  for (;;) {
    const u = Math.min(1, (performance.now() - start) / (time * (test ? 0.18 : 1)))
    const k = u * u * (3 - 2 * u)
    x = ox + (a - ox) * k
    y = oy + (b - oy) * k
    await p.mouse.move(x, y)
    if (u === 1) return
    await p.waitForTimeout(10)
  }
}
const click = async (selector) => {
  const to = Array.isArray(selector) ? selector : await center(selector)
  await move(...to)
  await sleep(115)
  await p.mouse.down()
  await sleep(70)
  await p.mouse.up()
}
const drag = async (selector, dx, dy, ms = 1250) => {
  const [a, b] = Array.isArray(selector) ? selector : await center(selector)
  await move(a, b)
  await p.mouse.down()
  await sleep(150)
  await move(a + dx, b + dy, ms)
  await sleep(160)
  await p.mouse.up()
  await wait()
}
const mark = (title, text) => {
  const at = events.length ? (performance.now() - t0) / 1000 : 0
  events.push([at, title, text])
  console.log(at.toFixed(1), title)
}
const sample = async (text) => {
  await click('#samples')
  await sleep(380)
  await click('#body button:has-text("' + text + '")')
  await wait()
}
cdp.on('Page.screencastFrame', (f) => {
  void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  const name = String(shots.length).padStart(6, '0') + '.jpg'
  writeFileSync(join(cache, name), Buffer.from(f.data, 'base64'))
  shots.push([name, f.metadata.timestamp])
})
p.on('pageerror', (e) => errors.push(e.message))
p.on('response', async (r) => {
  if (!r.url().endsWith('/api/models/author')) return
  const a = await r.json()
  calls.push({ usage: a.usage, expression: a.relation?.expression, status: r.status() })
})
await p.route('**/*', (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== url.origin) {
    errors.push('Unexpected network')
    return r.abort()
  }
  if (!device && u.pathname === '/api/models/status') return r.fulfill({ json: { available: false } })
  if (!device && u.pathname.startsWith('/api/')) {
    errors.push('Unexpected model request')
    return r.abort()
  }
  return r.continue()
})
await p.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div')
    cursor.id = 'demoPointer'
    cursor.setAttribute('aria-hidden', 'true')
    cursor.style.cssText =
      'pointer-events:none;position:fixed;left:0;top:0;width:24px;height:29px;z-index:1000;transform:translate(-50px,-50px);filter:drop-shadow(0 2px 2px #19181866)'
    cursor.innerHTML =
      '<svg style="width:100%;height:100%" viewBox="0 0 27 32" fill="#14251f" stroke="white" stroke-width="1.7" stroke-linejoin="round"><path d="M3 2L4 26L10.4 20.8L15.2 30L20.8 27.3L16.2 18.5L24.4 17Z"/></svg>'
    document.body.append(cursor)
    window.addEventListener(
      'pointermove',
      (e) => {
        const host = document.querySelector('dialog[open]') ?? document.body
        if (cursor.parentNode !== host) host.append(cursor)
        cursor.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'
      },
      true,
    )
    window.addEventListener('pointerdown', () => (cursor.style.scale = '.85'), true)
    window.addEventListener('pointerup', () => (cursor.style.scale = '1'), true)
  })
})
let success = false
try {
  await p.goto(url.href)
  await wait()
  if (device) await p.waitForFunction(() => document.querySelector('#device').title.includes('Apple'))
  await p.mouse.move(x, y)
  if (!test) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  t0 = performance.now()
  mark('空间里的应用', '为两幅画配光。目标是照度都达标，同时尽可能省电。')
  await sleep(1300)
  await drag([735, 145], 145, 18, 1500)
  await sleep(620)
  await click('#reset')
  await wait()
  mark('直接动手', '拖动画作提高目标照度。读数和两盏灯的功率一起变。')
  const [cx, cy] = await center('#handle-art0')
  await drag([cx, cy - 130], 0, -160, 2100)
  await sleep(680)
  assert.equal(await loc('#reading').innerText(), '18.40')
  await click('#action')
  await sleep(670)
  await click('#undo')
  await wait()
  await sleep(530)
  await click('#action')
  await wait()
  mark('灯位变了', '沿轨道移灯。旧标定失效，模型立即撤回原来的达标结论。')
  await drag('#handle-lamp0', 221, 0, 1300)
  assert.equal(await loc('#action').innerText(), '重新测量')
  await sleep(1400)
  mark('重新测量', '模拟照度计检查了中间档和混合档。重新求解后，功率变为 18.40 W。')
  await click('#action')
  await wait()
  await sleep(1600)
  assert.equal(await loc('#reading').innerText(), '18.40')
  mark('识别无解', '要求左画达到 521 lx。即使两灯全开，仍差 1 lx。')
  await sample('521 lx')
  await sleep(1550)
  mark('推翻假设', '把灯换成平方响应。半档实测与线性模型相差 100 lx，应用停止写入。')
  await sample('平方响应')
  await sleep(1700)
  await click('#action')
  await wait()
  mark('模型与框架', '模型留下 139 字符的解析式。框架逐次检查约束和最低功率。')
  await click('#openDesk')
  await sleep(1050)
  await click('#body summary:has-text("查看公式")')
  await sleep(1400)
  await click('#body summary:has-text("查看公式")')
  mark(
    '现场增加功能',
    device
      ? '让这台 Mac 的本机模型写一个电费指标。每天 7.5 小时，每度电 0.92 元。'
      : '修改时长和电价，直接编辑一条电费计算式。',
  )
  await click('#body button:has-text("生成新指标")')
  await loc('#body input[type=number]').fill('7.5')
  await p.locator('#body input[type=number]').last().fill('0.92')
  await sleep(650)
  if (device) {
    await click('#body button:has-text("用本机模型生成")')
    await p.waitForFunction(
      () => document.querySelector('#body .result')?.innerText.includes('8 组'),
      null,
      { timeout: 35000 },
    )
  } else {
    await loc('[aria-label=指标表达式]').fill('power * 7.5 / 1000 * 0.92')
    await click('#body button:has-text("独立试算")')
  }
  await sleep(800)
  mark('验证新公式', '8 组独立样本通过。把指标放回画廊，每次调整都能直接复用。')
  await sleep(820)
  await click('#body button:has-text("放进画廊")')
  await sleep(900)
  await drag('#handle-art1', 0, -88, 1250)
  await sleep(800)
  assert.match(await loc('#caption').innerText(), /元/)
  mark(
    '检查实际用量',
    device
      ? '建模台记录这次生成的 token 和耗时。后续调光没有额外推理。'
      : '本段使用本地编辑，不调用推理服务。',
  )
  await click('#openDesk')
  await loc('#body h3:has-text("本页实际用量")').evaluate((b) => b.scrollIntoView({ block: 'start' }))
  await sleep(1950)
  await click('#close')
  mark('非线性单摆', '给出节拍和释放角，模型反求摆长。框架再用椭圆积分复核。')
  await click('nav [data-scene=clock]')
  await wait()
  await sleep(670)
  await click('#action')
  await sleep(2340)
  await click('#action')
  await wait()
  mark('更换条件', '拖动节拍读数，改变摆长。摆球根据非线性运动方程运动。')
  await drag('#handle-tempo', 0, 46, 920)
  await click('#action')
  await sleep(1840)
  mark('换一道题', '步道模型由只拿到任务说明的编程代理生成，经过两次反例修订。')
  await click('nav [data-scene=trail]')
  await wait()
  await sleep(1250)
  await drag('#handle-bottle', 0, 60, 1170)
  await sleep(650)
  mark('同一套验算接口', '在日照和饮水限制下计算可走圈数。程序生成地形，路线只作示意。')
  await click('#action')
  await sleep(1300)
  await drag([740, 146], -123, 5, 1200)
  await sleep(2950)
  mark('一份程序，多次复用', '改变世界里的条件，现场求解。只有通过检查的结果才允许采用。')
  await sleep(2200)
  if (!test) await cdp.send('Page.stopScreencast')
  mark('', '')
  assert.deepEqual(errors, [])
  assert.equal(calls.length, device ? 1 : 0)
  await p.screenshot({ path: join(dir, 'end.jpg'), quality: 90 })
  if (!test) {
    const cap = await browser.newPage({ viewport: { width: 1440, height: 90 } })
    await cap.setContent(
      '<style>*{box-sizing:border-box}body{display:flex;align-items:center;height:90px;margin:0;padding:0 42px;gap:25px;background:#172622;color:#fff;font-family:"PingFang SC",system-ui,sans-serif}b{font-size:22px;font-weight:500;min-width:185px;color:#bad7c9}span{font-weight:450;font-size:23px}i{margin-left:auto;letter-spacing:.08em;color:#bad7c9;font:600 18px system-ui}</style><b></b><span></span><i>FORMA</i>',
    )
    for (const [, title, caption] of events) {
      await cap.evaluate(
        ([title, caption]) => {
          document.querySelector('b').textContent = title
          document.querySelector('span').textContent = caption
        },
        [title, caption],
      )
      assert.ok(await cap.evaluate(() => document.querySelector('span').offsetHeight < 50))
      cards.push(await cap.screenshot({ type: 'jpeg', quality: 98 }))
    }
  }
  success = true
} catch (e) {
  await p.screenshot({ path: join(dir, 'failure.jpg') }).catch(() => {})
  throw e
} finally {
  await browser.close()
  writeFileSync(
    join(dir, test ? 'test.json' : 'captured.json'),
    JSON.stringify({ events, calls, frames: shots.length, errors }, null, 2),
  )
}
if (!test) await encode(cache, shots, events, cards, join(out, 'Forma-Lab.mp4'))
if (success) rmSync(cache, { recursive: true, force: true })
