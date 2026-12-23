/** Capture the real page, cursor and timing. The strip below the browser is
 * narration. --device is opt-in and uses two live OS model calls. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import witness from '../examples/readout.json' with { type: 'json' }
import { encode } from './film-encoder.mjs'

const url = new URL('home.html', process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname))
  throw Error('需要本机服务')
const test = process.argv.includes('--test'),
  device = process.argv.includes('--device')
const dir = resolve('test-results/home/record'),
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
const loc = (s) => (typeof s === 'string' ? p.locator(s).first() : s)

url.search = '?diagnostics&fresh&persist=off'
const state = () => p.evaluate(() => window.formaRoom.inspect())
const wait = () =>
  p.waitForFunction(() => {
    const s = window.formaRoom?.inspect()
    return s?.frame && s.frame.revision === s.issued && !s.frame.motion
  })
const phase = (value) =>
  p.waitForFunction((name) => window.formaRoom?.inspect()?.motion?.phase === name, value, {
    timeout: 20000,
  })
const role = (name, root = '#panel') => p.locator(root).getByRole('button', { name, exact: true })
const pick = async (role) =>
  p.evaluate((role) => {
    const api = window.formaRoom,
      s = api.inspect(),
      box = document.querySelector('#viewport').getBoundingClientRect()
    const focus = s.view.focus
    const hits = []
    for (let j = 2; j < 95; j += 2)
      for (let i = 3; i < 88; i += 2) {
        const q = { x: i / 100, y: j / 100 },
          hit = api.pick(q)
        if (hit?.owner !== focus.actor.owner || focus.actor.model.pieces[hit.piece].role !== role)
          continue
        const x = box.x + q.x * box.width,
          y = box.y + q.y * box.height
        if (document.elementFromPoint(x, y)?.id !== 'viewport') continue
        const pref = role === 'pillow' ? 0.264 : 0.327
        hits.push({ x, y, score: (q.x - pref) ** 2 + (q.y - 0.63) ** 2 })
      }
    const best = hits.sort((a, b) => a.score - b.score)[0]
    if (!best) throw Error('No visible ' + role)
    return [best.x, best.y]
  }, role)
const screen = (position) =>
  p.evaluate((position) => {
    const api = window.formaRoom,
      box = document.querySelector('#viewport').getBoundingClientRect(),
      q = api.project(position)
    return [box.x + box.width * q.x, box.y + box.height * q.y]
  }, position)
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
const drag = async (selector, dx, dy, ms = 1250, hold = false) => {
  const [a, b] = Array.isArray(selector) ? selector : await center(selector)
  await move(a, b)
  await p.mouse.down()
  if (hold) await p.waitForTimeout(490)
  else await sleep(100)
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

const direct = async (to) => {
  const start = await screen((await state()).person.pick)
  await drag(start, to[0] - start[0], to[1] - start[1], 920)
  await move(1020, 312, 280)
}
const submit = async (text, replay = false) => {
  if (device) {
    await click('#intent')
    await p.locator('#intent').fill('')
    for (const word of text.match(/.{1,3}/gu)) {
      await p.keyboard.insertText(word)
      await sleep(63)
    }
    await sleep(620)
    await click('#send')
  } else {
    await click(role('新工具', '#quick'))
    if (!replay) await p.locator('#brief').fill(text)
    await click(role(replay ? '重放一次算错的模型草案' : '用规则解析'))
  }
  await p.waitForFunction(
    () => document.querySelector('#installTool') || document.querySelector('#contents .error'),
    null,
    { timeout: 45000 },
  )
  assert.ok(
    await p.locator('#installTool').isEnabled({ timeout: 2000 }),
    await p.locator('#contents').innerText(),
  )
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
  calls.push({
    usage: a.usage,
    tool: a.tool,
    prompt: r.request().postDataJSON().prompt,
    status: r.status(),
  })
})
await p.route('**/*', (r) => {
  const u = new URL(r.request().url())
  if (['data:', 'blob:'].includes(u.protocol)) return r.continue()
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
let success = false,
  ledger = []
try {
  await p.goto(url.href)
  await phase('standing')
  await wait()
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(200)
  const initial = await state()
  const home = await screen(initial.motion.pose.origin)
  await p.mouse.move(x, y)
  if (!test) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  t0 = performance.now()
  mark('在客厅里购物', '同一间客厅，十款宜家商品。直接试摆，超过两万元的放在右边。')
  await sleep(1420)
  await drag([725, 195], 165, 0, 1080)
  await sleep(460)
  await click('#resetView')
  await wait()
  mark('把林岚带到沙发', '拖到坐垫上。她会寻找落座位置，绕开家具，转身坐下。')
  await direct(await pick('seat'))
  await phase('walking')
  await phase('sitting')
  await phase('seated')
  assert.ok(
    Math.abs((await state()).person.seatedMin - (await state()).motion.target.surface.y) < 0.015,
  )
  await sleep(1470)
  mark('看她的表情', '脸、眼球与手部来自 Google GNM。姿势、注视和表情在本机更新。')
  await click('#talk')
  await sleep(410)
  await click(role('笑一个'))
  await wait()
  await move(982, 478)
  await p.waitForFunction(() => window.formaRoom.inspect().motion.pose.face.smile > 0.82)
  await sleep(1850)
  mark('从侧面看看', '换个视角，观察抬眉和眼神。面部动作来自同一套三维网格。')
  await click(role('聊聊', '#quick'))
  await click(role('好奇'))
  await wait()
  await p.waitForFunction(() => window.formaRoom.inspect().motion.pose.face.brow > 0.63)
  await drag([386, 484], 332, 0, 1150)
  await move(371, 454, 290)
  if (test) await p.screenshot({ path: join(dir, 'profile.jpg') })
  await sleep(970)
  await click(role('回客厅', '#quick'))
  await wait()
  mark('回到空地', '把她拖回地面。先确认走得通，再起身走过去。')
  await direct(home)
  await phase('walking')
  await phase('standing')
  await sleep(400)
  mark('部件可以拆开', '长按拿起靠垫。单独移动或归位，原商品和价格都不变。')
  await drag(await pick('pillow'), -175, 26, 905, true)
  assert.ok((await state()).world.layout.parts.some((item) => item.host === null))
  if (test) await p.screenshot({ path: join(dir, 'cushion.jpg') })
  await move(441, 491)
  await sleep(950)
  await click('#undo')
  await wait()
  mark('看得见的冲突', '把沙发拖进通道。红色表示侵入，点标记就能检查净余量。')
  await drag(await pick('seat'), 464, 0, 1290)
  assert.ok((await state()).view.focus.blocked)
  await sleep(780)
  await click('#status')
  await sleep(1010)
  mark('先预演，再采用', '要求多留 10 厘米，框架寻找并复核可行位置。移动仍可撤销。')
  await click(role('多留 10 cm'))
  await wait()
  await sleep(1020)
  assert.ok((await state()).view.focus.margin >= 0.09999)
  await click('#adopt')
  await wait()
  await sleep(810)
  await click('#undo')
  await wait()
  await click('#undo')
  await wait()
  await sleep(510)
  mark(
    '现场做一个工具',
    device
      ? '本机小模型只写一次小程序。合规布局会留在墙上，点缩影可以恢复。'
      : '输入需求，交给离线规则。合规布局会留在墙上，点缩影可以恢复。',
  )
  await submit('每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复')
  assert.equal((await state()).world.tools.length, 0)
  await sleep(1910)
  await click('#installTool')
  await wait()
  mark('房间自己记住摆法', '旋转、拖动、保存最近三个布局。这些操作都不消耗模型 token。')
  await click('#quick button[aria-label="右转 15°"]')
  await wait()
  await sleep(340)
  await drag(await pick('seat'), -133, 2, 865)
  await drag(await pick('seat'), 103, 23, 895)
  const history = (await state()).world.tools[0].memory
  assert.equal(history.length, 3)
  await sleep(780)
  await click(p.locator('.memory').nth(2))
  await wait()
  await sleep(810)
  await click('#adopt')
  await wait()
  assert.deepEqual((await state()).world.layout.objects[0].pose, history[2].objects[0].pose)
  mark('把这一件放进篮子', '布局可反复试。只有点过选购的实例进入本机清单。')
  await click('#buy')
  await wait()
  await click('#basket')
  await sleep(1320)
  assert.equal((await state()).view.totalFen, 1499900)
  await click('#close')
  await sleep(350)
  mark(
    '提出一个新算法',
    device
      ? '总价加上 120 元运费，再分给三人。三组验算数字留在本地，模型看不到。'
      : '重放一个真实的错误草案。总价加上 120 元运费，再分给三人。',
  )
  await submit(witness.prompt + witness.checks, true)
  const verified = (await state()).ledger.at(-1).verification
  assert.ok(verified)
  mark(
    '让结果经得起验算',
    verified.original === verified.approved
      ? '三组验算都通过。原始公式和使用量可供核对。'
      : '模型算错了运费。框架检查 ' + verified.examined + ' 种写法，提出通过三组算例的修正。',
  )
  await sleep(1870)
  await click('#contents summary:has-text("查看独立算例")')
  await sleep(1920)
  await click('#installTool')
  await wait()
  assert.equal((await state()).world.tools[1].reading, (14999 + 120) / 3)
  await move(721, 314)
  await sleep(960)
  await click('#ledger')
  ledger = (await state()).ledger
  const input = ledger.reduce((sum, r) => sum + (r.usage?.input ?? 0), 0)
  const output = ledger.reduce((sum, r) => sum + (r.usage?.output ?? 0), 0)
  mark(
    '运行成本可核对',
    device
      ? '两次本机调用，输入 ' + input + '、输出 ' + output + ' tokens。其余交互由框架执行。'
      : '本次使用离线规则与历史草案，渲染、交互和验算不需要调用模型。',
  )
  await sleep(2610)
  await click('#close')
  await p.fill('#intent', '')
  await p.locator('#intent').blur()
  await move(1088, 484)
  mark('购物篮里的空间应用', '原价 14,999 元，含运费每人 5,039.67 元。点击商品还能继续改摆法。')
  await sleep(2980)
  if (!test) await cdp.send('Page.stopScreencast')
  mark('', '')
  assert.deepEqual(errors, [])
  assert.equal(calls.length, device ? 2 : 0)
  await p.screenshot({ path: join(dir, 'end.jpg'), quality: 90 })
  if (!test) {
    const cap = await browser.newPage({ viewport: { width: 1440, height: 90 } })
    await cap.setContent(
      '<style>*{box-sizing:border-box}body{display:flex;align-items:center;height:90px;margin:0;padding:0 42px;gap:25px;background:#172622;color:#fff;font-family:"PingFang SC",system-ui,sans-serif}b{font-size:22px;font-weight:500;min-width:204px;color:#bad7c9}span{font-weight:450;font-size:22px}i{margin-left:auto;letter-spacing:.08em;color:#bad7c9;font:600 18px system-ui}</style><b></b><span></span><i>FORMA</i>',
    )
    for (const [, title, caption] of events) {
      await cap.evaluate(
        ([title, caption]) => {
          document.querySelector('b').textContent = title
          document.querySelector('span').textContent = caption
        },
        [title, caption],
      )
      assert.ok(await cap.evaluate(() => document.querySelector('span').offsetHeight < 40))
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
    JSON.stringify({ events, calls, frames: shots.length, errors, ledger }, null, 2),
  )
}
if (!test) await encode(cache, shots, events, cards, join(out, 'Forma-Home.mp4'))
if (success) rmSync(cache, { recursive: true, force: true })
