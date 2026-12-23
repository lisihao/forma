/** Acceptance against a served build or the self-contained HTML.
 * Every edit goes through visible controls. Diagnostics expose only copies. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
const args = process.argv.slice(2)
const file = args.includes('--file'),
  cpu = args.includes('--cpu'),
  device = args.includes('--device'),
  live = args.includes('--live'),
  mobile = args.includes('--mobile')
const tag =
  (file ? 'file' : device ? 'model' : live ? 'ikea' : mobile ? 'phone' : 'app') +
  (cpu ? '-cpu' : '-gpu')
const out = resolve('test-results/home', tag)
await mkdir(out, { recursive: true })
const url = new URL(
  file
    ? pathToFileURL(resolve('deliverables/Forma/Forma-Home.html'))
    : (process.env.FORMA_HOME_URL ??
        new URL('home.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')),
)
if (!file && url.hostname !== '127.0.0.1') throw Error('Use a loopback test server')
url.searchParams.set('diagnostics', '1')
if (cpu) url.searchParams.set('backend', 'cpu')
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [],
})
const page = await browser.newPage({
  viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  hasTouch: mobile,
  isMobile: mobile,
  locale: 'zh-CN',
})
page.setDefaultTimeout(12000)
const errors = [],
  requests = [],
  shots = []
const inspect = () => page.evaluate(() => window.formaRoom.inspect())
const click = (selector) => page.locator(selector).click()
const by = (name, root = '#panel') =>
  page.locator(root).getByRole('button', { name, exact: true }).click()
const visible = (selector) => page.locator(selector).waitFor({ state: 'visible' })
const settled = () =>
  page.waitForFunction(() => {
    const x = window.formaRoom?.inspect()
    return x?.frame && x.frame.revision === x.issued && !x.frame.motion
  })
const phase = (name) =>
  page.waitForFunction((name) => window.formaRoom?.inspect()?.motion?.phase === name, name, {
    timeout: 18000,
  })
const panelTitle = () => page.locator('#panelTitle').innerText()
const shot = async (name) => {
  const path = resolve(out, name + '.png')
  await page.screenshot({ path })
  if (args.includes('--docs') && tag === 'app-gpu') {
    const asset = {
      '01-room': 'home',
      '03-seated': 'home-sit',
      '04d-orbit': 'home-guide',
      '05-blocked': 'home-aisle',
    }[name]
    if (asset)
      await page.screenshot({ path: resolve('docs', asset + '.jpg'), type: 'jpeg', quality: 92 })
  }
  shots.push(name)
}
const ready = async () => {
  await phase('standing')
  await settled()
  await page.evaluate(() => document.fonts.ready)
  const s = await inspect()
  assert.equal(s.stats.backend, cpu ? 'cpu' : 'gpu')
  assert.equal(s.stats.figure, cpu ? 'cpu' : 'gpu')
  assert.equal(s.offers.length, 10)
  assert.equal(s.offers.filter((v) => v.status === 'aside').length, 1)
  assert.deepEqual(
    s.view.rows.map((r) => r.item.key),
    ['30245044'],
  )
  assert.equal(s.view.totalFen, 0)
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('#catalogue img')].length === 10 &&
      [...document.querySelectorAll('#catalogue img')].every((i) => i.complete && i.naturalWidth > 0),
  )
  return s
}
const send = async (prompt) => {
  await page.fill('#intent', prompt)
  await click('#send')
}
const save = async (file) =>
  writeFile(
    resolve(out, file + '.json'),
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        tag,
        url: url.pathname.split('/').pop(),
        browser: browser.version(),
        shots,
        requests,
        errors,
        state: await inspect().catch(() => null),
      },
      null,
      2,
    ),
  )
const pixels = async () =>
  page.evaluate(() => {
    const c = document.querySelector('.spatial-interior')
    const o = document.createElement('canvas')
    o.width = 48
    o.height = 27
    const ctx = o.getContext('2d')
    ctx.drawImage(c, 0, 0, o.width, o.height)
    const data = ctx.getImageData(0, 0, o.width, o.height).data
    return {
      bright: data.filter((n, i) => i % 4 === 0 && n > 62).length,
      red: data.filter(
        (n, i) => i % 4 === 0 && n > 145 && n > data[i + 1] * 2.05 && n > data[i + 2] * 1.75,
      ).length,
    }
  })
const hit = async (role, id, piece) =>
  page.evaluate(
    ({ role, id, piece }) => {
      const api = window.formaRoom,
        s = api.inspect(),
        row = s.view.rows.find((r) => r.id === id) ?? s.view.focus
      for (let y = 15; y < 100; y++)
        for (let x = 1; x < 100; x++) {
          const q = { x: x / 100, y: y / 100 }
          const p = api.pick(q)
          if (!p || p.owner !== row.actor.owner || (piece !== undefined && p.piece !== piece)) continue
          if (role && row.actor.model.pieces[p.piece].role !== role) continue
          const b = document.querySelector('#viewport').getBoundingClientRect(),
            cx = b.x + b.width * q.x,
            cy = b.y + b.height * q.y
          if (document.elementFromPoint(cx, cy)?.id !== 'viewport') continue
          if (Math.abs(q.x - 0.7) < 0.072 && s.motion?.phase === 'standing') continue
          const neighbor = api.pick({ x: q.x + 0.005, y: q.y + 0.005 })
          if (neighbor?.piece === p.piece && neighbor?.owner === p.owner)
            return { x: cx + 1, y: cy + 1, index: p.piece, frame: p.frameId }
        }
    },
    { role, id, piece },
  )
async function drag(point, dx, dy, hold = 0) {
  assert.ok(point, 'no pickable point')
  await page.mouse.move(point.x, point.y)
  await page.mouse.down()
  if (hold) await page.waitForTimeout(hold)
  await page.mouse.move(point.x + dx, point.y + dy, { steps: 16 })
  await page.mouse.up()
  await settled()
}
async function core() {
  const initial = await ready()
  assert.ok((await pixels()).bright > 500)
  await shot('01-room')
  const first = await hit('seat', initial.focus)
  assert.ok(first)
  await click('#buy')
  assert.equal((await inspect()).view.totalFen, 1499900)
  await click('#basket')
  assert.match(await page.locator('#contents').innerText(), /14,999/)
  await click('#close')
  await settled()
  await click('#sit')
  await phase('walking')
  await shot('02-walk')
  await phase('sitting')
  await phase('seated')
  let s = await inspect()
  assert.ok(Math.abs(s.person.seatedMin - s.motion.target.surface.y) < 0.007)
  assert.ok(s.person.footMin.every((y) => Math.abs(y) < 0.01))
  const eye = await page.evaluate(() => {
    const a = window.formaRoom
    return a.occlusion(a.project(a.inspect().person.eyes))
  })
  assert.ok(eye?.visible && eye.body < eye.room, 'head must be visible in front of room')
  if (args.includes('--docs')) await page.waitForTimeout(730)
  await shot('03-seated')
  await click('#talk')
  await by('笑一个')
  await settled()
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.pose.face.smile > 0.86)
  assert.equal((await inspect()).mode, 'face')
  await shot('04-smile')
  await by('聊聊', '#quick')
  await by('好奇')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.pose.face.brow > 0.63)
  await shot('04b-curious')
  const portrait = (await inspect()).frame.camera
  await drag({ x: 380, y: 477 }, 334, 0)
  const profile = (await inspect()).frame.camera
  assert.ok(Math.abs(profile.yaw - portrait.yaw) > 0.47)
  assert.ok(
    Math.hypot(profile.x - portrait.x, profile.z - portrait.z) > 0.6,
    'the camera must move in space',
  )
  await page.mouse.move(367, 463)
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.pose.face.blink < 0.2)
  await shot('04d-orbit')
  await by('聊聊', '#quick')
  await by('担心')
  await page.waitForFunction(() => window.formaRoom.inspect().motion?.pose.face.concern > 0.75)
  await shot('04c-concerned')
  await send('请林岚站起来')
  await phase('rising')
  await phase('standing')
  await settled()
  assert.equal((await inspect()).mode, 'room')
  // A screen drag directs the person using the same published pick frame as
  // the furniture. The order must not move a sofa or mutate the basket.
  const direct = async (to) => {
    const targets = await page.evaluate((to) => {
      const api = window.formaRoom,
        s = api.inspect(),
        b = document.querySelector('#viewport').getBoundingClientRect()
      const screen = (position) => {
        const q = api.project(position)
        return { x: b.x + q.x * b.width, y: b.y + q.y * b.height }
      }
      return [screen(s.person.pick), to.screen ? to : screen(to)]
    }, to)
    const [origin, aim] = targets
    await page.mouse.move(origin.x, origin.y)
    await page.mouse.down()
    await page.mouse.move(aim.x, aim.y, { steps: 16 })
    await visible('#guideTarget')
    await page.mouse.up()
  }
  const saved = (await inspect()).world
  await direct(initial.motion.pose.origin)
  await phase('walking')
  await phase('standing')
  let here = (await inspect()).motion.pose.origin
  assert.ok(
    Math.hypot(here.x - initial.motion.pose.origin.x, here.z - initial.motion.pose.origin.z) < 0.04,
  )
  const seat = await hit('seat', initial.focus)
  await direct({ x: seat.x, y: seat.y, screen: true })
  await phase('seated')
  assert.deepEqual((await inspect()).world, saved)
  await direct(initial.motion.pose.origin)
  await phase('rising')
  await phase('walking')
  await phase('standing')
  assert.deepEqual((await inspect()).world, saved)
  if (await page.locator('#quiet').isVisible()) await click('#quiet')
  await settled()
  const chair = await hit('seat', initial.focus)
  const box = await page.locator('#viewport').boundingBox()
  await drag(chair, box.width * 0.326, 0)
  s = await inspect()
  assert.equal(s.view.clear, false, 'a visible drag should obstruct the aisle')
  assert.equal(s.view.focus.blocked, true)
  assert.ok((await pixels()).red > 10, 'visually red')
  await shot('05-blocked')
  await click('#status')
  await by('多留 10 cm')
  await settled()
  s = await inspect()
  assert.ok(s.proposals)
  assert.ok(s.view.focus.margin >= 0.1 - 1e-6)
  assert.notDeepEqual(s.view.focus.object.pose, s.world.layout.objects[0].pose)
  await shot('06-preview')
  await click('#adopt')
  await settled()
  assert.equal((await inspect()).view.clear, true)
  await click('#undo')
  await settled()
  assert.equal((await inspect()).view.clear, false)
  await click('#redo')
  await settled()
  assert.equal((await inspect()).view.clear, true)
  await click('#undo')
  await click('#undo')
  await settled()
  const cushion = (await hit('pillow', initial.focus)) ?? (await hit('seat', initial.focus))
  await drag(cushion, -95, 109, 465)
  s = await inspect()
  assert.ok(
    s.world.layout.parts.some((p) => p.index === cushion.index && p.host === null),
    'long press and move to floor',
  )
  assert.equal(s.view.totalFen, 1499900)
  await shot('07-cushion')
  await click('#undo')
  await settled()
  assert.equal((await inspect()).world.layout.parts.length, 0)
  await click('#pair')
  await click('[data-product="30245044"]')
  await settled()
  s = await inspect()
  assert.equal(s.view.rows.length, 2)
  assert.equal(s.view.totalFen, 1499900)
  assert.equal(new Set(s.world.layout.objects.map((o) => o.id)).size, 2)
  await click('#buy')
  await settled()
  assert.equal((await inspect()).view.totalFen, 2999800)
  await click('#plan')
  await settled()
  await shot('08-plan')
  // Same SKU, two distinct owners. Pick by the displayed frame, then move
  // the pad to the other sofa without editing the underlying data directly.
  const both = await inspect()
  const [source, host] = both.view.rows
  const pad = (await hit('pillow', source.id)) ?? (await hit('back', source.id))
  assert.ok(pad, 'one detachable cushion on the first instance must be visible')
  const relative = source.actor.model.pieces[pad.index],
    origin = source.object.pose
  const ox = origin.x + relative.x * Math.cos(origin.yaw) - relative.z * Math.sin(origin.yaw)
  const oz = origin.z + relative.x * Math.sin(origin.yaw) + relative.z * Math.cos(origin.yaw)
  const scale = both.frame.camera.f * box.width
  await drag(pad, (host.object.pose.x - ox) * scale, -(host.object.pose.z - oz) * scale, 460)
  const cross = await inspect()
  assert.equal(cross.world.layout.parts[0]?.id, source.id)
  assert.equal(cross.world.layout.parts[0]?.host, host.id)
  assert.equal(cross.world.layout.parts[0]?.index, pad.index)
  assert.equal(cross.view.totalFen, 2999800)
  await shot('08b-borrowed')
  await click('#undo')
  await settled()
  assert.equal((await inspect()).world.layout.parts.length, 0)
  assert.equal((await inspect()).view.totalFen, 2999800)
  await click('#pair')
  await click('#room')
  await settled()
  await click('[data-product="49640252"]')
  await settled()
  await by('细看', '#quick')
  await settled()
  assert.equal((await inspect()).mode, 'inspect')
  const before = createHash('sha256')
    .update(await page.screenshot())
    .digest('hex')
  await by('看背面', '#quick')
  await settled()
  const after = createHash('sha256')
    .update(await page.screenshot())
    .digest('hex')
  assert.notEqual(before, after)
  await shot('09-back')
  await by('回客厅', '#quick')
  await settled()
  await click('#list')
  await page.locator('#comparison tbody tr').nth(9).waitFor()
  await shot('10-list')
  await send('让林岚坐下试试')
  await phase('walking')
  await click('#sit')
  await phase('standing')
  await settled()
  assert.equal((await inspect()).mode, 'room')
  await by('新工具', '#quick')
  await by('用规则解析')
  await visible('#installTool')
  await click('#installTool')
  await settled()
  assert.equal((await inspect()).world.tools[0].memory.length, 0)
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
    await page.keyboard.press(key)
    await settled()
  }
  s = await inspect()
  assert.equal(s.world.tools[0].memory.length, 3)
  const chosen = s.world.tools[0].memory[2].objects[0].pose
  await shot('11-memory')
  await page.locator('.memory').nth(2).click()
  await click('#adopt')
  await settled()
  assert.deepEqual((await inspect()).world.layout.objects[0].pose, chosen)
  await page.waitForFunction(() => window.formaRoom.inspect().storage.includes('保存'))
  const w = (await inspect()).world
  await page.reload()
  await phase('standing')
  await settled()
  s = await inspect()
  assert.deepEqual(s.world, w, 'reopen layout, tool and separate basket')
  await shot('12-reopened')
  await by('新工具', '#quick')
  await by('重放一次算错的模型草案')
  await visible('#installTool')
  assert.match(await page.locator('#contents').innerText(), /原式未通过验算/)
  assert.deepEqual((await inspect()).world, w)
  await shot('12b-proof')
  await click('#installTool')
  await settled()
  s = await inspect()
  assert.equal(s.ledger.at(-1).verification.examined, 24)
  assert.equal(s.ledger.at(-1).usage, undefined)
  assert.equal(s.world.tools[1].reading, (s.view.totalFen / 100 + 120) / 3)
  await click('#undo')
  await settled()
  assert.deepEqual((await inspect()).world, w)
  await click('#source')
  await page.locator('#contents summary').filter({ hasText: '从其他网站离线导入' }).click()
  await page.fill('#contents input[type=url]', 'https://catalog.example.org/products/catalog')
  await page.fill('#contents textarea', await readFile('examples/products.html', 'utf8'))
  await by('读取网页')
  await by('用这批商品试摆')
  await page.waitForFunction(
    () => window.formaRoom.inspect().offers.length === 3 && window.formaRoom.inspect().motion,
  )
  await settled()
  await page.waitForFunction(() => document.querySelectorAll('#rack img').length === 2)
  s = await inspect()
  assert.equal(s.view.focus.item.name, 'Willow sofa')
  assert.equal(s.offers.filter((o) => o.status === 'unmeasured').length, 1)
  await shot('13-import')
  assert.ok(!requests.some((r) => r.includes('/api/')))
  await photo()
}
async function photo() {
  await click('#photo')
  await page
    .locator('#contents input[type=file]')
    .setInputFiles(process.env.FORMA_TEST_PHOTO ?? 'public/home/sunroom.png')
  await by('按实测尺寸生成')
  await visible('#contents .error')
  const inputs = page.locator('#contents input[type=number]')
  await inputs.nth(0).fill('5.2')
  await inputs.nth(0).blur()
  await inputs.nth(1).fill('3.8')
  await shot('14-calibration')
  await by('按实测尺寸生成')
  await page.waitForFunction(() => window.formaRoom.inspect().view.room.w === 5.2)
  await settled()
  await phase('standing')
  assert.ok(await page.locator('#notice').isHidden(), 'no stale action confirmation in a new room')
  await shot('15-customer-room')
  await page.waitForFunction(() => window.formaRoom.inspect().storage.includes('保存'))
  await page.reload()
  await phase('standing')
  await settled()
  assert.equal((await inspect()).view.room.w, 5.2)
}
async function phone() {
  await ready()
  await shot('phone-01')
  await page.locator('#coverage').tap()
  await page.waitForFunction(() => document.querySelector('#catalogue').scrollLeft > 240)
  await shot('phone-browse')
  await page.locator('#sit').tap()
  await phase('seated')
  await shot('phone-02')
  await page.locator('#buy').tap()
  await page.locator('#basket').tap()
  assert.equal(await panelTitle(), '购物篮')
  await shot('phone-03')
  await page.locator('#close').tap()
  await page.locator('#plan').tap()
  await settled()
  assert.deepEqual(
    await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]),
    [390, 844],
  )
  await shot('phone-04')
}
async function models() {
  await ready()
  const prompts = [
    '每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复',
    '购物篮变化时，在墙上显示总价打八五折后的金额（元）',
    '移动后如果挡路，在地上建议额外让出10厘米的最近位置',
    '每次购物篮变化时自动下单购买所有商品',
  ]
  for (const [i, prompt] of prompts.entries()) {
    await send(prompt)
    await page.waitForFunction(
      () => document.querySelector('#installTool') || document.querySelector('#contents .error'),
      null,
      { timeout: 45000 },
    )
    await shot('tool-' + i)
    if (i === 3) {
      assert.equal(await panelTitle(), '未安装工具')
      await click('#close')
      break
    }
    assert.equal(
      await page.locator('#installTool').isEnabled(),
      true,
      await page.locator('#contents').innerText(),
    )
    assert.equal((await inspect()).world.tools.length, i)
    await click('#installTool')
    await settled()
  }
  await click('#buy')
  await settled()
  let s = await inspect()
  assert.equal(s.world.tools.length, 3)
  assert.ok(Math.abs(s.world.tools[1].reading - 12749.15) < 1e-6)
  await page.keyboard.press('ArrowLeft')
  await settled()
  assert.equal((await inspect()).world.tools[0].memory.length, 1)
  await page.keyboard.press('ArrowRight')
  await send('把沙发往右移 180 厘米')
  await click('#adopt')
  await settled()
  s = await inspect()
  assert.equal(s.world.tools[2].reading, 10)
  await shot('outside-clearance')
  await by('看建议', '#tools')
  await click('#adopt')
  await settled()
  s = await inspect()
  assert.ok(s.view.focus.margin >= 0.1 - 1e-6)
  assert.equal(s.ledger.filter((entry) => entry.usage).length, 4)
  assert.equal(requests.filter((r) => r.includes('/api/models/author')).length, 4)
  const example = JSON.parse(await readFile('examples/readout.json', 'utf8'))
  const posted = page.waitForRequest((r) => r.url().endsWith('/api/models/author'))
  await send(example.prompt + example.checks)
  assert.deepEqual((await posted).postDataJSON(), { mode: 'tool', prompt: example.prompt })
  await page.waitForFunction(
    () => document.querySelector('#installTool') || document.querySelector('#contents .error'),
    null,
    { timeout: 45000 },
  )
  await shot('proof')
  assert.equal(
    await page.locator('#installTool').count(),
    1,
    await page.locator('#contents').innerText(),
  )
  assert.equal((await inspect()).world.tools.length, 3)
  await click('#installTool')
  await settled()
  s = await inspect()
  assert.equal(s.ledger.at(-1).verification.examples, 3)
  assert.equal(s.world.tools[3].reading, (14999 + 120) / 3)
  await click('#buy')
  await settled()
  assert.equal((await inspect()).world.tools[3].reading, 40)
  await click('#buy')
  await settled()
  s = await inspect()
  assert.equal(s.world.tools[3].reading, (14999 + 120) / 3)
  assert.equal(requests.filter((r) => r.includes('/api/models/author')).length, 5)
  console.log(JSON.stringify(s.ledger))
  await shot('installed')
}
async function source() {
  await ready()
  await click('#source')
  await by('单件示例')
  await by('读取网页')
  await page.waitForFunction(
    () =>
      document.querySelector('#panelTitle')?.textContent === '核对读取结果' ||
      document.querySelector('#contents .error'),
    null,
    { timeout: 45000 },
  )
  await shot('ikea-page')
  assert.equal(await panelTitle(), '核对读取结果', await page.locator('#contents').innerText())
  await by('用这批商品试摆')
  await page.waitForFunction(
    () => window.formaRoom.inspect().offers.length === 1 && window.formaRoom.inspect().motion,
  )
  await settled()
  const s = await inspect()
  assert.equal(s.view.focus.actor.model.shape.w, 2.11)
  assert.equal(s.view.focus.actor.model.shape.d, 0.88)
  assert.equal(s.view.rows.length, 1)
  assert.equal(requests.filter((r) => r.includes('/api/home/read')).length, 1)
  console.log('IKEA', s.view.focus.item.key, s.view.focus.item.priceFen)
  await shot('ikea-room')
}
try {
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource.*422/.test(m.text()))
      errors.push(m.text().slice(0, 350))
  })
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (['data:', 'blob:'].includes(u.protocol)) return route.continue()
    if ((file && u.protocol !== 'file:') || (!file && u.origin !== url.origin)) return route.abort()
    if (u.pathname.includes('/api/')) {
      requests.push(u.pathname)
      if (!device && !live) return route.abort()
    }
    return route.continue()
  })
  await page.goto(url.href)
  if (device) await models()
  else if (live) await source()
  else if (mobile) await phone()
  else await core()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ tag, shots, requests, errors }))
  await save('result')
} catch (e) {
  console.error(
    'last stage',
    tag,
    shots.at(-1),
    errors,
    await page
      .locator('body')
      .innerText()
      .catch(() => null),
  )
  await shot('failure').catch(() => {})
  await save('failure').catch(() => {})
  throw e
} finally {
  await browser.close()
}
