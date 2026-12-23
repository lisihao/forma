/** Record only the local Studio UI. --device explicitly permits two OS model calls.
 * --test is an accelerated rehearsal, never a production take. */
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { encode } from './film-encoder.mjs'

const args = new Set(process.argv.slice(2))
for (const arg of args) if (!['--test', '--device'].includes(arg)) throw Error('未知参数 · ' + arg)
const device = args.has('--device'),
  test = args.has('--test')
const base = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5527/')
if (
  base.protocol !== 'http:' ||
  base.hostname !== '127.0.0.1' ||
  base.username ||
  base.password ||
  base.pathname !== '/'
)
  throw Error('仅允许 http://127.0.0.1 本机根地址')
const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid
const dir = resolve('.local/closure/video', id),
  framesDir = join(dir, 'frames')
await mkdir(framesDir, { recursive: true })
const target = new URL('studio.html?diagnostics&fresh&persist=off', base)
if (!device) target.searchParams.set('offline', '1')
const metric =
  '新增指标：用北岸的两倍加上南园的数值，其余项不参与计算，结果单位不变。假定线性。验算：0,0,0,0→0；1,0,0,0→2；0,1,0,0→1；0,0,1,0→0；0,0,0,1→0；2,3,4,5→7'
const localMetric =
  '新增指标：公式 2*a+b。假定线性。验算：0,0,0,0→0；1,0,0,0→2；0,1,0,0→1；0,0,1,0→0；0,0,0,1→0；2,3,4,5→7'
const book = '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。'
const measure = '测量北岸和南园的中心距离，小于2.3米标红'
const log = {
  format: 'forma.studio-record/1',
  mode: (test ? 'test-' : '') + (device ? 'device' : 'rules'),
  origin: base.origin,
  started: new Date().toISOString(),
  events: [],
  calls: [],
  rounds: [],
  errors: [],
  status: 'running',
}
const frames = [],
  cards = [],
  pending = new Set()
const modelCalls = new WeakMap()
let browser,
  page,
  context,
  cdp,
  t0 = 0,
  recording = false,
  success = false,
  modelRequests = 0
const clock = () => (performance.now() - t0) / 1000
const mark = (title, caption) => {
  const at = t0 ? clock() : 0
  log.events.push([at, title, caption])
  console.log(at.toFixed(1), title)
}
const sleep = (ms) => page.waitForTimeout(ms * (test ? 0.1 : 1))
const state = () =>
  page.evaluate(() => {
    const s = window.__studio
    return {
      project: s.project,
      state: s.state,
      status: s.status,
      revision: s.revision,
      reading: s.reading,
      assessment: s.assessment,
      receipts: s.receipts,
      backend: s.backend,
    }
  })
let mx = 1000,
  my = 300
async function move(x, y, ms = 340) {
  const begin = performance.now(),
    ox = mx,
    oy = my,
    duration = ms * (test ? 0.12 : 1)
  for (;;) {
    const u = Math.min(1, (performance.now() - begin) / duration),
      k = u * u * (3 - 2 * u)
    mx = ox + (x - ox) * k
    my = oy + (y - oy) * k
    await page.mouse.move(mx, my)
    if (u === 1) return
    await page.waitForTimeout(12)
  }
}
async function click(selector) {
  const el = typeof selector === 'string' ? page.locator(selector).first() : selector
  await el.scrollIntoViewIfNeeded()
  const b = await el.boundingBox()
  assert.ok(b, '控件不可见')
  await move(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(100)
  await page.mouse.down()
  await sleep(75)
  await page.mouse.up()
}
async function drag(start, end, ms = 1000) {
  await move(start.x, start.y)
  await page.mouse.down()
  await sleep(120)
  await move(end.x, end.y, ms)
  await sleep(130)
  await page.mouse.up()
}
async function coordinates(id, dx, dz) {
  return page.evaluate(
    ({ id, dx, dz }) => {
      const a = window.__studio,
        canvas = document.querySelector('#space canvas'),
        rect = canvas.getBoundingClientRect()
      for (let y = 5; y < rect.height - 5; y += 4)
        for (let x = 5; x < rect.width - 5; x += 4) {
          if (document.elementFromPoint(rect.left + x, rect.top + y) !== canvas) continue
          const h = a.hit(x, y)
          if (h?.id !== id) continue
          const end = a.projectPoint(h.point.x + dx, h.point.y, h.point.z + dz)
          if (end.visible && end.x >= 0 && end.x < rect.width && end.y >= 0 && end.y < rect.height)
            return {
              start: { x: rect.left + x, y: rect.top + y },
              end: { x: rect.left + end.x, y: rect.top + end.y },
            }
        }
      throw Error('找不到可见物件命中点 · ' + id)
    },
    { id, dx, dz },
  )
}
async function moveObject(id, x, z) {
  const before = await state(),
    item = before.state.layout.objects.find((o) => o.id === id)
  assert.ok(item)
  const points = await coordinates(id, x - item.pose.x, z - item.pose.z)
  await drag(points.start, points.end, 1050)
  return { before, after: await state() }
}
async function submit(input, label) {
  const started = performance.now(),
    prior = await state()
  const round = { label, request: input, status: 'started' }
  log.rounds.push(round)
  try {
    await click('#ask')
    await page.locator('#ask').fill(input)
    await sleep(650)
    await click('#go')
    await page.waitForFunction(
      () =>
        window.__studio?.status === 'preview' ||
        (window.__studio?.status === 'idle' &&
          document.querySelector('#feedback')?.classList.contains('issue')),
      null,
      { timeout: 120000 },
    )
    const s = await state(),
      receipt = s.receipts[0]
    if (s.status !== 'preview') throw Error((await page.locator('#feedback').innerText()) || '没有预览')
    round.status = 'preview'
    round.durationMs = performance.now() - started
    round.result = {
      source: receipt?.source,
      usage: receipt?.usage,
      checks: receipt?.checks,
      changes: receipt?.changes,
      evidence: receipt?.evidence,
      raw: receipt?.raw,
      revision: s.revision,
    }
    assert.equal(s.revision, prior.revision)
    return { s, receipt, round }
  } catch (e) {
    round.status = 'failed'
    round.durationMs = performance.now() - started
    round.error = e instanceof Error ? e.message : String(e)
    throw e
  }
}
async function adopt(round) {
  await click('#adopt')
  await page.waitForFunction(() => window.__studio?.status === 'idle')
  if (round) round.status = 'adopted'
}
async function chooseSource(label) {
  await click('#source')
  await click(page.locator('#panel').getByRole('button', { name: new RegExp(label) }))
}
async function meter(id, target) {
  const el = page.locator(`[data-meter="${id}"]`),
    box = await el.boundingBox()
  assert.ok(box)
  const current = Number(await el.getAttribute('aria-valuenow'))
  const span = await page.evaluate((id) => {
    const a = window.__studio,
      key = id === 'i1' ? 'a' : 'b'
    return a.projectPart(id, key, 0, 0.235, 0).y - a.projectPart(id, key, 0, 1.835, 0).y
  }, id)
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    end = { x: start.x, y: start.y - (span * (target - current)) / 8 }
  await drag(start, end, 850)
  await page.waitForFunction(
    ({ id, target }) =>
      Number(document.querySelector(`[data-meter="${id}"]`)?.getAttribute('aria-valuenow')) === target,
    { id, target },
  )
}
const capture = async (name) => page.screenshot({ path: join(dir, name + '.png') })
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  page = await context.newPage()
  page.setDefaultTimeout(20000)
  cdp = await context.newCDPSession(page)
  page.on('pageerror', (e) => log.errors.push(e.message))
  page.on('requestfailed', (request) => {
    const call = modelCalls.get(request)
    if (call) {
      call.status = 'failed'
      call.durationMs = performance.now() - call.startedMs
      delete call.startedMs
      call.error = request.failure()?.errorText ?? '请求失败'
    }
  })
  page.on('response', (response) => {
    if (!response.url().endsWith('/api/models/author')) return
    const task = (async () => {
      const call = modelCalls.get(response.request())
      if (!call) throw Error('找不到原始模型请求')
      call.status = response.status()
      call.durationMs = performance.now() - call.startedMs
      delete call.startedMs
      const data = await response.json()
      call.result = {
        available: data.available,
        usage: data.usage,
        error: data.error,
        relation: data.relation,
        lanes: data.lanes,
      }
    })()
    pending.add(task)
    task
      .catch((e) => log.errors.push('模型回执读取失败 · ' + e.message))
      .finally(() => pending.delete(task))
  })
  await page.route('**/*', async (route) => {
    const request = route.request(),
      u = new URL(request.url())
    if (['blob:', 'data:', 'file:'].includes(u.protocol)) return route.continue()
    if (u.origin !== base.origin) {
      log.errors.push('拒绝非本机请求 · ' + u.origin)
      return route.abort()
    }
    if (u.pathname.startsWith('/api/')) {
      if (!device) {
        log.errors.push('未启用 --device，拒绝模型请求')
        return route.abort()
      }
      if (u.pathname === '/api/models/author') {
        const body = request.postDataJSON()
        const match =
          modelRequests === 0
            ? body.mode === 'relation' &&
              typeof body.prompt === 'string' &&
              body.prompt.includes('北岸的两倍加上南园') &&
              !body.prompt.includes('验算')
            : body.mode === 'lanes' && body.prompt === book
        if (!match) {
          log.errors.push('拒绝非指定模型请求')
          return route.abort()
        }
        if (modelRequests > 1) {
          log.errors.push('拒绝重复模型请求')
          return route.abort()
        }
        modelRequests++
        const call = { request: body, status: 'pending', startedMs: performance.now() }
        modelCalls.set(request, call)
        log.calls.push(call)
      } else if (u.pathname !== '/api/models/status') {
        log.errors.push('拒绝未授权 API')
        return route.abort()
      }
    }
    return route.continue()
  })
  await page.addInitScript(() => {
    window.addEventListener('DOMContentLoaded', () => {
      const c = document.createElement('div')
      c.setAttribute('aria-hidden', 'true')
      c.style.cssText =
        'position:fixed;pointer-events:none;left:0;top:0;width:24px;height:30px;z-index:9999;transform:translate(-60px,-60px);filter:drop-shadow(0 2px 2px #0008)'
      c.innerHTML =
        '<svg viewBox="0 0 27 32" fill="#14251f" stroke="white" stroke-width="1.7"><path d="M3 2L4 26L10.4 20.8L15.2 30L20.8 27.3L16.2 18.5L24.4 17Z"/></svg>'
      document.body.append(c)
      window.addEventListener(
        'pointermove',
        (e) => {
          const host = document.querySelector('dialog[open]') ?? document.body
          if (c.parentNode !== host) host.append(c)
          c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`
        },
        true,
      )
    })
  })
  cdp.on('Page.screencastFrame', (f) => {
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    const name = String(frames.length).padStart(6, '0') + '.jpg'
    const task = writeFile(join(framesDir, name), Buffer.from(f.data, 'base64'))
    pending.add(task)
    task.catch((e) => log.errors.push('帧写入失败 · ' + e.message)).finally(() => pending.delete(task))
    frames.push([name, f.metadata.timestamp])
  })
  await page.goto(target.href, { waitUntil: 'networkidle' })
  await page.waitForFunction(
    () => window.__studio?.status === 'idle' && document.querySelector('#space canvas'),
  )
  await page.evaluate(() => document.fonts.ready)
  assert.equal((await state()).reading, 172)
  if (device) await chooseSource('本机模型')
  await page.mouse.move(mx, my)
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 })
  recording = true
  t0 = performance.now()
  mark('空间沙盘', '拖动园区模型，在沙盘上添加临时工具。')
  await sleep(3200)
  const start = await state(),
    obj = start.state.layout.objects[0]
  const moved = await moveObject(obj.id, obj.pose.x + 0.14, obj.pose.z)
  assert.notDeepEqual(moved.after.state.layout.objects[0].pose, obj.pose)
  await sleep(1300)
  mark('随手加一条测量', '添加两物件的中心距离，小于 2.3 米时标红。')
  let step = await submit(measure, '距离测量')
  await sleep(1300)
  await adopt(step.round)
  assert.equal(await page.locator('.measure.warning').count(), 1)
  await capture('measure')
  await sleep(3600)
  mark(
    '提出一个新指标',
    device ? '本机模型提出公式，浏览器单独验算六组输入。' : '使用明确公式与独立算例，本轮不调用模型。',
  )
  step = await submit(device ? metric : localMetric, '新增指标')
  if (device) {
    assert.equal(step.receipt.source, '本机模型')
    assert.ok(step.receipt.usage?.input > 0 && step.receipt.usage.output > 0)
  } else assert.equal(step.receipt.source, '本地规则')
  await sleep(1400)
  await click('#details')
  await sleep(800)
  const evidence = page
    .locator('#panel details')
    .filter({ has: page.locator('summary:has-text("独立验算明细")') })
  await click(evidence.locator('summary'))
  await sleep(3600)
  await capture('formula-evidence')
  await click('#close')
  await adopt(step.round)
  assert.equal((await state()).reading, 132)
  await sleep(1800)
  mark(
    '生成图书流转台',
    device
      ? '本机模型提取分区和书名，框架核对原话并执行借出上限。'
      : '本地规则建立分区，拖动书本办理借出。',
  )
  step = await submit(book, '图书流转')
  assert.equal(step.receipt.source, device ? '本机模型' : '本地规则')
  await sleep(1100)
  await adopt(step.round)
  let s = await state()
  assert.equal(s.project.kind, 'lanes')
  const ids = s.state.layout.objects.map((o) => o.id)
  for (let i = 0; i < 2; i++) {
    const r = await moveObject(ids[i], 8.2 + i * 1.6, 1)
    assert.notDeepEqual(r.before.state, r.after.state)
    await sleep(700)
  }
  assert.equal((await state()).reading, 2)
  await capture('books')
  await sleep(1000)
  mark('上限会阻止这次移动', '第三件移入借出区时，原场景保持不变。')
  const prior = await state()
  await moveObject(ids[2], 8.2, 2.6)
  assert.deepEqual((await state()).state, prior.state)
  assert.match(await page.locator('#feedback').innerText(), /最多|上限/)
  await sleep(2600)
  mark('打开混合实验', '由编程代理事先建立热平衡模型，拖动液面改变输入。')
  await click('#examples')
  await click(page.getByText('混合实验台', { exact: true }))
  await page.waitForFunction(() => window.__studio?.status === 'preview')
  await sleep(1200)
  await adopt()
  await meter('i1', 4)
  await sleep(900)
  await meter('i1', 2)
  await sleep(700)
  await meter('i1', 4)
  await sleep(1000)
  mark('求解候选', '遍历 81 种组合。最优配比为热水和冷水各 4 kg，得到 44 °C。')
  await click('#solve')
  await page.waitForFunction(() => window.__studio?.status === 'preview')
  assert.match(await page.locator('#pins').innerText(), /44 °C/)
  await sleep(1800)
  await adopt()
  await capture('mix-44')
  await sleep(2600)
  mark('改变容器初温', '将容器初温改为 60 °C，重新求解并采用 45 °C 候选。')
  await click(page.locator('#related button').filter({ hasText: '容器初温' }))
  await page.locator('#panel input').fill('60')
  await sleep(700)
  await click(page.locator('#panel button').filter({ hasText: '重新求解' }))
  await page.waitForFunction(() => window.__studio?.status === 'preview')
  await sleep(800)
  await adopt()
  await click('#solve')
  await page.waitForFunction(() => window.__studio?.status === 'preview')
  assert.match(await page.locator('#pins').innerText(), /45 °C/)
  await sleep(1800)
  await adopt()
  await capture('mix-45')
  await sleep(2400)
  mark('导出独立应用', '导出当前状态，再断开网络打开文件继续操作。')
  await click('#file')
  const dl = page.waitForEvent('download')
  await click(page.getByText('导出独立应用', { exact: true }))
  const file = join(dir, 'offline-app.html')
  await (await dl).saveAs(file)
  assert.match(await readFile(file, 'utf8'), /id="portable"/)
  await sleep(1000)
  await context.setOffline(true)
  const standalone = pathToFileURL(file)
  standalone.searchParams.set('diagnostics', '1')
  await page.goto(standalone.href, { waitUntil: 'load' })
  await page.waitForFunction(
    () => window.__studio?.status === 'idle' && document.querySelector('[data-meter="i1"]'),
  )
  assert.match(await page.locator('#pins').innerText(), /45 °C/)
  await sleep(1300)
  await meter('i1', 3)
  assert.notEqual((await state()).state.layout.objects[0].fields.a, 2)
  await capture('offline')
  await sleep(2600)
  await Promise.allSettled([...pending])
  assert.equal(log.calls.length, device ? 2 : 0)
  assert.deepEqual(log.errors, [])
  mark('现场状态可以继续修改', '离线文件保留了配比和公式，调整水量后温度随之更新。')
  await sleep(3500)
  await cdp.send('Page.stopScreencast')
  recording = false
  mark('', '')
  await Promise.allSettled([...pending])
  success = true
} catch (e) {
  log.status = 'failed'
  log.failure = e instanceof Error ? (e.stack ?? e.message) : String(e)
  console.error(log.failure)
  if (page) await capture('failure').catch(() => {})
} finally {
  if (recording && cdp) await cdp.send('Page.stopScreencast').catch(() => {})
  await Promise.allSettled([...pending])
  log.finished = new Date().toISOString()
  log.durationSeconds = t0 ? clock() : 0
  log.frameCount = frames.length
  if (success) {
    const caption = await browser.newPage({ viewport: { width: 1440, height: 90 } })
    await caption.setContent(
      '<style>*{box-sizing:border-box}body{display:flex;align-items:center;height:90px;margin:0;padding:0 42px;gap:25px;background:#172622;color:#fff;font-family:"PingFang SC",system-ui,sans-serif}b{font-size:22px;font-weight:500;min-width:190px;color:#bad7c9}span{font-size:22px}i{margin-left:auto;color:#bad7c9;font:600 18px system-ui}</style><b></b><span></span><i>FORMA</i>',
    )
    for (const [, title, text] of log.events) {
      await caption.evaluate(
        ([title, text]) => {
          document.querySelector('b').textContent = title
          document.querySelector('span').textContent = text
        },
        [title, text],
      )
      assert.ok(await caption.evaluate(() => document.querySelector('span').offsetHeight < 45))
      cards.push(await caption.screenshot({ type: 'jpeg', quality: 95 }))
    }
    await caption.close()
    log.status = 'captured'
  }
  if (browser) await browser.close()
  await writeFile(join(dir, 'run.json'), JSON.stringify(log, null, 2))
}
if (success) {
  try {
    await encode(framesDir, frames, log.events, cards, join(dir, 'studio.mp4'))
    const probe = spawnSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        join(dir, 'studio.mp4'),
      ],
      { encoding: 'utf8' },
    )
    assert.equal(probe.status, 0)
    log.videoSeconds = Number(probe.stdout.trim())
    log.status = 'complete'
    for (const name of [
      '随手加一条测量',
      '提出一个新指标',
      '生成图书流转台',
      '打开混合实验',
      '改变容器初温',
      '导出独立应用',
    ]) {
      const e = log.events.find((x) => x[1] === name)
      if (!e) continue
      const shot = spawnSync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          String(Math.min(log.videoSeconds - 0.1, e[0] + 1)),
          '-i',
          join(dir, 'studio.mp4'),
          '-frames:v',
          '1',
          join(dir, 'frame-' + log.events.indexOf(e) + '.png'),
        ],
        { encoding: 'utf8' },
      )
      if (shot.status !== 0) log.errors.push('关键帧提取失败 · ' + name)
    }
    await writeFile(join(dir, 'run.json'), JSON.stringify(log, null, 2))
    console.log('录制路径:', dir, '时长:', log.videoSeconds.toFixed(1), '秒')
  } catch (e) {
    log.status = 'encode-failed'
    log.failure = e instanceof Error ? e.message : String(e)
    await writeFile(join(dir, 'run.json'), JSON.stringify(log, null, 2))
    throw e
  }
} else process.exitCode = 1
