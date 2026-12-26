/** A continuous, real-time CPU-only browser capture. The pointer follows the
 * browser's own pointer events. Narration is a separate strip below the app. */
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { encode } from './film-encoder.mjs'
const origin = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname))
const dry = process.argv.includes('--test'),
  device = process.argv.includes('--device')
const dir = resolve('test-results/recording'),
  out = resolve('deliverables/Forma')
mkdirSync(dir, { recursive: true })
mkdirSync(out, { recursive: true })
const cache = mkdtempSync(join(dir, 'frames-')),
  shots = [],
  events = [],
  captions = [],
  log = [],
  errors = []
const receiptsFile = join(dir, 'calls-' + Date.now() + '.json')
const viewport = { width: 1440, height: 900 }
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const p = await browser.newPage({ viewport, deviceScaleFactor: 1, acceptDownloads: true })
p.setDefaultTimeout(14000)
const cdp = await p.context().newCDPSession(p)
cdp.on('Page.screencastFrame', (r) => {
  void cdp.send('Page.screencastFrameAck', { sessionId: r.sessionId }).catch(() => {})
  const name = String(shots.length).padStart(6, '0') + '.jpg'
  writeFileSync(join(cache, name), Buffer.from(r.data, 'base64'))
  shots.push([name, r.metadata.timestamp])
})
p.on('pageerror', (e) => errors.push(e.message))
p.on('response', async (r) => {
  if (!r.url().endsWith('/api/forma/plan')) return
  const raw = await r.json()
  log.push({
    mode: r.request().postDataJSON().mode,
    payload: raw,
    status: r.status(),
    responseMs: r.request().timing().responseEnd,
  })
  writeFileSync(receiptsFile, JSON.stringify(log, null, 2))
})
await p.route('**/*', (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== origin.origin) {
    errors.push('Nonlocal request')
    return r.abort()
  }
  if (!device && u.pathname === '/api/forma/status')
    return r.fulfill({ contentType: 'application/json', body: '{"available":false}' })
  if (!device && u.pathname.startsWith('/api/')) {
    errors.push('Unexpected inference')
    return r.abort()
  }
  return r.continue()
})
await p.addInitScript(() => {
  window.addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div')
    cursor.setAttribute('aria-hidden', 'true')
    cursor.style.cssText =
      'pointer-events:none;position:fixed;top:0;left:0;width:25px;height:30px;z-index:10000;transform:translate(-45px,-45px);filter:drop-shadow(0 1px 2px #10201977)'
    cursor.innerHTML =
      '<svg viewBox="0 0 27 32" fill="#132c22" stroke="white" stroke-width="1.8" stroke-linejoin="round"><path d="M3 2L4 26L10.4 20.8L15.2 30L20.8 27.3L16.2 18.5L24.4 17Z"/></svg>'
    document.body.append(cursor)
    window.addEventListener(
      'pointermove',
      (e) =>
        (cursor.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'),
      true,
    )
    window.addEventListener('pointerdown', () => (cursor.style.scale = '.83'), true)
    window.addEventListener('pointerup', () => (cursor.style.scale = '1'), true)
  })
})
const speed = dry ? 0.15 : 1
const pause = (t) => p.waitForTimeout(t * speed)
const wait = () =>
  p.waitForFunction(
    () =>
      window.forma?.idle &&
      window.forma?.frame?.phase === 'clear' &&
      window.forma.frame.worldRevision === window.forma.revision,
    null,
    { timeout: 36000 },
  )
const loc = (s) => p.locator(s).first()
let x = 600,
  y = 58,
  start = 0
const move = async (a, b, duration = 320) => {
  const t = performance.now(),
    left = x,
    top = y
  for (;;) {
    const u = Math.min(1, (performance.now() - t) / (duration * speed)),
      f = u * u * (3 - 2 * u)
    x = left + (a - left) * f
    y = top + (b - top) * f
    await p.mouse.move(x, y)
    if (u >= 1) break
    await p.waitForTimeout(8)
  }
}
const point = async (el) => {
  await el.waitFor({ state: 'visible' })
  const box = await el.boundingBox()
  assert.ok(box, 'control must be on screen')
  return [box.x + box.width / 2, box.y + box.height / 2]
}
async function click(sel) {
  const to = typeof sel === 'string' ? await point(loc(sel)) : sel
  await move(...to, 400)
  await pause(140)
  await p.mouse.down()
  await pause(70)
  await p.mouse.up()
}
async function drag(at, to, duration = 1100) {
  await move(...at, 440)
  await p.mouse.down()
  await pause(130)
  await move(...to, duration)
  await pause(220)
  await p.mouse.up()
  await wait()
}
async function screen(pos) {
  const r = await loc('#counter').boundingBox()
  return [r.x + pos.x * r.width, r.y + pos.y * r.height]
}
async function center(id) {
  return screen(await p.evaluate((n) => window.forma.center(n), id))
}
async function target(x, z = 0) {
  return screen(await p.evaluate(([x, z]) => window.forma.surfacePoint('table', x, z), [x, z]))
}
const statement = () => p.evaluate(() => window.forma.statement())
async function say(chunks, before) {
  await click('#request')
  for (const chunk of chunks) {
    await p.keyboard.insertText(chunk)
    await pause(360)
  }
  await pause(390)
  await click('#send')
  await loc('[data-apply]').waitFor({ timeout: 42000 })
  if (before) assert.equal((await statement()).revision, before.revision)
}
async function accept() {
  await click('[data-apply]')
  await wait()
  await move(1353, 165)
}
async function pick(id, where) {
  await click('[data-id="' + id + '"]')
  await wait()
  await pause(590)
  await click('[data-move="' + where + '"]')
  await wait()
  await pause(400)
}
function mark(name, caption) {
  const at = events.length ? Number(((performance.now() - start) / 1000).toFixed(3)) : 0
  console.log(at, name)
  events.push([at, name, caption])
}
let ok = false
try {
  await p.goto(origin.pathname.endsWith('/') ? new URL('table.html', origin).href : origin.href)
  await wait()
  if (device) await p.waitForFunction(() => document.querySelector('#model').innerText.includes('AI'))
  assert.equal(await p.evaluate(() => document.createElement('canvas').getContext('webgl2')), null)
  if (!dry) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  start = performance.now()
  mark('01   从实物开始', '一张能做生意的三维桌子。拖动环看，点一下就能把物件拿近。')
  await move(340, 186, 240)
  await pause(1150)
  await drag([375, 185], [579, 207], 1220)
  await pause(480)
  await click('#reset')
  await wait()
  await click(await center('vase'))
  await wait()
  await pause(680)
  mark('02   看清细节', '绕到瓶身另一侧，放大看釉面。这里用 CPU 绘制真实三维网格。')
  await drag([645, 424], [968, 467], 1480)
  for (let i = 0; i < 5; i++) {
    await p.mouse.wheel(0, -40)
    await pause(95)
  }
  await wait()
  await pause(800)
  await drag([817, 423], [595, 332], 1300)
  await pause(650)
  await click('[aria-label="结束查看"]')
  await wait()
  await pause(300)
  mark('03   放下就是操作', '把青花瓶放到左盘。标价 680 元，借展按两成计，清单变成 136 元。')
  await drag(await center('vase'), await target(-0.4), 1450)
  const loan = await statement()
  assert.equal(loan.total, 13600)
  await move(1218, 32)
  await pause(1590)
  mark(
    '04   现场改功能',
    device
      ? '请本机模型提取寄存规则。框架用这些参数试算，等你确认。'
      : '输入一条寄存规则。框架先试算，确认前清单不变。',
  )
  await say(['左盘改成寄存，', '按标价的 15% 收费，', '每件另加 8 元，', '最多 2 件'], loan)
  await pause(2390)
  mark('05   位置不变', '还是这只瓶子。应用新公式后，680 × 15% + 8 = 110 元。')
  await accept()
  const saved = await statement()
  assert.equal(saved.total, 11000)
  assert.deepEqual(saved.world.items, loan.world.items)
  await pause(1450)
  await click('#basket')
  await pause(1450)
  await click('[aria-label="取回青花瓶"]')
  await pause(720)
  await click('#close')
  await wait()
  assert.equal((await statement()).total, 0)
  mark('06   让距离参与计算', '把折扣写成空间条件。两件铜器在右盘，相距不超过 32 厘米才打八折。')
  await say(['右盘的两件铜器', '相距 32 厘米以内，', '都打八折'])
  await pause(2220)
  await accept()
  mark('07   两件靠近', '选中黄铜瓶和铜鲸。距离满足条件，框架逐件计价，合计 1,024 元。')
  await pick('brass', 'right')
  await pick('whale', 'right')
  assert.equal((await statement()).total, 102400)
  await move(1320, 480)
  await pause(1660)
  mark('08   拉开再放下', '物件、数量和托盘都没变。距离跨过阈值，合计恢复到 1,280 元。')
  await drag(await center('brass'), await target(0.145), 1700)
  if ((await statement()).total === 102400) await drag(await center('whale'), await target(0.623), 1100)
  const far = await statement()
  assert.equal(far.total, 128000)
  await move(1280, 415)
  await pause(1570)
  mark('09   换个应用', '切换到装箱台。相同的物件和位置，改为计算总重并检查限重。')
  await say(['换成装箱台，', '左盘限重 900 克，', '右盘限重 2500 克'], far)
  await pause(1640)
  await accept()
  const load = await statement()
  assert.equal(load.total, 2490)
  assert.deepEqual(load.world.items, far.world.items)
  await pause(1380)
  mark('10   碰到限制', '青花瓶重 1,230 克，左盘只许 900 克。超重会被拒绝，清单保持原样。')
  await click('[data-id=vase]')
  await wait()
  await pause(780)
  await click('[data-move=left]')
  await p.waitForFunction(() => document.querySelector('#notice')?.innerText.includes('超出'))
  assert.deepEqual(await statement(), load)
  await pause(1710)
  await click('[aria-label="结束查看"]')
  await wait()
  mark('11   重新布置空间', '换到窗边画室。用相同的规则和交互，重新组合场地、展台和藏品。')
  await say(['画室，', '亚麻布台阶上', '展示陶壶、罗盘和铜鲸'], load)
  await pause(1640)
  await accept()
  assert.deepEqual(
    (await statement()).world.items.map((t) => t.id),
    ['jug', 'compass', 'whale'],
  )
  await pause(1330)
  await drag([308, 247], [461, 224], 1150)
  await pause(720)
  mark(
    '12   打开开发台',
    device
      ? '查看本机模型用量和框架执行记录。转动、拖放、计价和撤销都不请求模型。'
      : '本次采用本地指令。绘制、拖放、计价、预演和撤销都由框架完成。',
  )
  await click('#dev')
  await pause(3000)
  await click('#close')
  await click('#undo')
  await wait()
  await pause(980)
  mark('13   回到刚才', '一次撤销，陈列、托盘和重量一起恢复。整段录制保持实际操作时间。')
  assert.equal((await statement()).total, 2490)
  await move(299, 280, 410)
  await pause(2350)
  mark('结束', '')
  if (!dry) await cdp.send('Page.stopScreencast')
  assert.deepEqual(errors, [])
  assert.equal(log.length, device ? 2 : 0)
  if (!dry) {
    const cap = await browser.newPage({ viewport: { width: viewport.width, height: 88 } })
    await cap.setContent(
      `<style>*{box-sizing:border-box}body{margin:0;background:#14251f;color:#fffcf6;font-family:'PingFang SC',system-ui,sans-serif;display:flex;align-items:center;height:88px;padding:0 40px;gap:24px}b{font-size:20px;color:#c2d9bd;min-width:188px;border-right:1px solid #698375;line-height:30px;letter-spacing:.02em}span{font-size:23px;line-height:1.4;font-weight:450}i{margin-left:auto;font-style:normal;color:#c2d9bd;font-weight:600;letter-spacing:.065em;font-size:17px}</style><b></b><span></span><i>FORMA</i>`,
    )
    for (const [, title, caption] of events) {
      await cap.evaluate(
        ([name, body]) => {
          document.querySelector('b').textContent = name
          document.querySelector('span').textContent = body
        },
        [title, caption],
      )
      assert.ok(await cap.evaluate(() => document.querySelector('span').offsetHeight < 45))
      captions.push(await cap.screenshot({ type: 'jpeg', quality: 98 }))
    }
  }
  ok = true
} catch (error) {
  await p.screenshot({ path: join(dir, 'error.png') }).catch(() => {})
  console.error(
    'Capture failed',
    events.at(-1),
    await p
      .evaluate(() => [window.forma?.state, document.querySelector('#notice')?.textContent])
      .catch(() => {}),
  )
  throw error
} finally {
  await browser.close()
  writeFileSync(join(cache, 'timeline.json'), JSON.stringify({ events, shots, log }))
  if (ok)
    writeFileSync(
      join(dir, dry ? 'rehearsal.json' : 'timeline.json'),
      JSON.stringify({ events, frames: shots.length, log }, null, 2),
    )
}
if (!dry) await encode(cache, shots, events, captions, join(out, 'Forma-in-motion.mp4'))
if (ok) rmSync(cache, { recursive: true, force: true })
