/** Real Studio only. --device posts the text and no fixture fields; the offline
 * route is labelled replay. Camera projections locate the actual drag targets.
 * No direct state mutation, stubbed inference, or secondary rendering page. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const has = (name) => process.argv.includes('--' + name)
const device = has('device'),
  cpu = has('cpu'),
  mobile = has('mobile'),
  record = has('video'),
  profile = has('profile')
if (profile && (record || mobile || device)) throw Error('Use --profile with desktop replay alone')
const target = new URL(
  'studio.html?fresh&diagnostics&persist=off' + (device ? '' : '&world&offline'),
  process.env.FORMA_URL ?? 'http://127.0.0.1:5350/',
)
if (
  target.hostname !== '127.0.0.1' ||
  target.protocol !== 'http:' ||
  target.username ||
  target.password
)
  throw Error('只使用本机服务')
const variant = [device ? 'device' : 'replay', cpu ? 'cpu' : 'gpu', mobile ? 'mobile' : 'desktop'].join(
  '-',
)
const out = resolve(process.env.FORMA_OUT ?? 'test-results/world', variant)
await mkdir(out, { recursive: true })
const text = JSON.parse(
  await readFile(new URL('../examples/studio-trial/living-room-world.json', import.meta.url), 'utf8'),
).prompt
const tool = JSON.parse(await readFile(new URL('../examples/readout.json', import.meta.url), 'utf8'))
const browser = await chromium.launch({
  channel: 'chrome',
  headless: !has('headed'),
  args: ['--mute-audio', ...(cpu ? ['--disable-webgl', '--disable-gpu', '--disable-3d-apis'] : [])],
})
const size = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
const ctx = await browser.newContext({
  viewport: size,
  locale: 'zh-CN',
  isMobile: mobile,
  hasTouch: mobile,
  deviceScaleFactor: has('retina') ? 2 : 1,
  ...(record ? { recordVideo: { dir: out, size } } : {}),
})
const page = await ctx.newPage()
page.setDefaultTimeout(15000)
const calls = [],
  errors = [],
  steps = [],
  usage = [],
  archive = {}
let exported
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (cpu && /WebGL context could not be created|Error creating WebGL context/.test(m.text())) return
    if (m.type() === 'error' && !m.text().includes('status of 422')) errors.push(m.text().slice(0, 250))
  })
  p.on('request', (r) => {
    if (!r.url().startsWith('http')) return
    const u = new URL(r.url())
    if (p !== page || u.origin !== target.origin || (!device && u.pathname.startsWith('/api/')))
      errors.push('unexpected request ' + u.pathname)
    if (u.pathname === '/api/models/author') calls.push(r.postDataJSON())
  })
}
watch(page)
const read = async (p = page) =>
  p.evaluate(() => {
    const s = window.__studio,
      canvas = document.querySelector('#space canvas')
    return {
      state: s.state,
      project: s.project,
      figures: s.figures,
      status: s.status,
      clear: s.clear,
      draws: s.draws,
      backend: s.backend,
      revision: s.revision,
      approval: s.pending,
      viewport: [canvas.width, canvas.height],
      error: document.querySelector('#feedback')?.textContent,
    }
  })
const click = async (locator) => (mobile ? locator.tap() : locator.click())
const byId = (id, p = page) => p.locator('#' + id)
const act = (name, p = page) => click(p.getByRole('button', { name, exact: true }))
const snap = async (name, p = page) => {
  await p.evaluate(async () => {
    await window.__studio.ready()
    await document.fonts.ready
  })
  await p.screenshot({ path: join(out, name + '.jpg'), quality: 94 })
  if (record) await p.waitForTimeout(950)
}
const ready = async (p = page) => {
  await p.waitForFunction(
    () => window.__studio?.project.kind === 'script' && window.__studio.figures.length > 0,
    null,
    { timeout: 45000 },
  )
  await p.evaluate(() => window.__studio.ready())
}
const approve = async () => {
  const s = await read()
  assert.equal(s.status, 'preview')
  if (s.approval?.length) {
    assert.ok(await byId('pending').isVisible())
    assert.ok(await byId('adopt').isDisabled())
    await byId('acknowledge').check()
  }
  await click(byId('adopt'))
  await ready()
  assert.equal((await read()).status, 'idle')
}
const waitDraft = async () => {
  await page.waitForFunction(() => window.__studio.status !== 'awaiting', null, { timeout: 100000 })
  const state = await read()
  const receipt = await page.evaluate(async () => {
    await window.__studio.ready()
    return window.__studio.receipts[0]
  })
  if (receipt) usage.push(receipt)
  assert.equal(state.status, 'preview', state.error + ' ' + (receipt?.outcome ?? ''))
}
const goal = (name) =>
  page.waitForFunction((s) => window.__studio.figures[0]?.phase === s, name, { timeout: 35000 })

// Frame-callback cadence is distinct from GPU durations and displayed frames.
// Keep expensive state inspection and screenshot encoding out of the sampling loop.
async function sampleInteraction(label, action) {
  await page.evaluate(() => {
    const frames = [],
      moves = [],
      state = window.__studio
    let handle,
      hidden = document.hidden
    const next = (t) => {
      frames.push(t)
      handle = requestAnimationFrame(next)
    }
    const visibility = () => {
      hidden ||= document.hidden
    }
    const move = (event) => {
      if (event.buttons) moves.push(performance.now())
    }
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('pointermove', move, true)
    window.finishInteraction = () => {
      cancelAnimationFrame(handle)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('pointermove', move, true)
      return { frames, moves, hidden, draws: window.__studio.draws - state.draws }
    }
    return new Promise((resolve) =>
      requestAnimationFrame((t) => {
        next(t)
        resolve()
      }),
    )
  })
  await action()
  const trace = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const trace = window.finishInteraction()
    delete window.finishInteraction
    return trace
  })
  const t = trace.frames
  const all = t
    .slice(1)
    .map((v, i) => v - t[i])
    .sort((a, b) => a - b)
  assert.ok(all.length > 10 && !trace.hidden, 'Sample too short or window hidden')
  const rank = (q) => Number(all[Math.ceil(all.length * q) - 1].toFixed(2))
  const summary = {
    label,
    chrome: browser.version(),
    headed: has('headed'),
    buffer: archive.buffer,
    intervals: all.length,
    draws: trace.draws,
    pointerMoves: trace.moves.length,
    p50ms: rank(0.5),
    p95ms: rank(0.95),
    over20ms: all.filter((v) => v > 20).length,
  }
  ;(archive.activity ??= []).push({ ...summary, ...trace })
  console.log('rAF', JSON.stringify(summary))
  return summary
}
async function dragPart(id, role, targetPoint, whole = false) {
  const drag = await page.evaluate(
    ({ id, role, targetPoint }) => {
      const s = window.__studio,
        r = document.querySelector('#space').getBoundingClientRect()
      const object = s.state.layout.objects.find((item) => item.id === id)
      const item = s.project.script.definition.catalogue.find((item) => item.key === object.key)
      const pieces = item.parts
      for (const [slot, piece] of pieces.entries()) {
        if (piece.role !== role) continue
        const c = Math.cos(object.pose.yaw),
          d = Math.sin(object.pose.yaw)
        const x = object.pose.x + piece.x * c - piece.z * d,
          z = object.pose.z + piece.x * d + piece.z * c
        const anchor = s.projectPoint(x, piece.y, z)
        // Sample real ray hits close to the part, excluding overlays.
        for (let i = 0; i < 52; i++) {
          const a = i * 2.4,
            radius = 4 * Math.sqrt(i)
          const u = anchor.x + Math.cos(a) * radius,
            v = anchor.y + Math.sin(a) * radius
          if (document.elementFromPoint(r.left + u, r.top + v)?.tagName !== 'CANVAS') continue
          const found = s.hit(u, v)
          if (!found || found.id !== id || found.index !== slot) continue
          const to = s.projectPoint(
            found.point.x + targetPoint.x - (role === 'platform' ? object.pose.x : x),
            found.point.y,
            found.point.z + targetPoint.z - (role === 'platform' ? object.pose.z : z),
          )
          if (to.x < 0 || to.x >= r.width || to.y < 0 || to.y >= r.height) continue
          return { from: [r.left + u, r.top + v], to: [r.left + to.x, r.top + to.y], slot }
        }
      }
    },
    { id, role, targetPoint },
  )
  assert.ok(drag, '没有找到可见部件 ' + role)
  if (whole) await page.keyboard.down('Shift')
  await page.mouse.move(...drag.from)
  await page.mouse.down()
  await page.mouse.move(...drag.to, { steps: profile ? 48 : record ? 20 : 7 })
  await page.mouse.up()
  if (whole) await page.keyboard.up('Shift')
  await page.evaluate(() => window.__studio.ready())
  return drag.slot
}
try {
  await page.goto(target.href, { waitUntil: 'networkidle' })
  if (device) {
    await page.waitForFunction(() => document.querySelector('#source').textContent.includes('本机模型'))
    const before = await read()
    await byId('ask').fill(text)
    await snap('01-input')
    await click(byId('go'))
    await waitDraft()
    assert.deepEqual(calls, [
      { mode: 'app', prompt: text.normalize('NFKC').replace(/\s+/g, ' ').trim() },
    ])
    assert.equal((await read()).revision, before.revision)
    await ready()
    const proposal = await read()
    assert.equal(proposal.project.kind, 'script')
    assert.equal(proposal.state.layout.objects.length, 2)
    assert.ok(!proposal.state.clockSec)
    assert.ok(usage[0]?.usage?.input && usage[0]?.usage?.output)
    await snap('02-proposal')
    // Changing a local field never calls the model and cancellation leaves the prior version intact.
    if (has('edit')) {
      await act('核对空间')
      await page.locator('#panel .action-row').first().click()
      const field = page.getByLabel('物件名称')
      const old = await field.inputValue()
      await field.fill(old + ' · 样品')
      await act('重新预览')
      await ready()
      assert.equal((await read()).project.script.definition.catalogue[0].name, old + ' · 样品')
      assert.equal(calls.length, 1)
      await act('核对空间')
      await page.locator('#panel .action-row').first().click()
      await field.fill(old)
      await act('重新预览')
      await ready()
      // A missing item should not require a second inference. Re-check the
      // proposal after each change and preserve the unedited source receipt.
      await byId('acknowledge').check()
      await act('核对空间')
      await click(page.getByRole('button', { name: /^补充物件/ }))
      await act('展台')
      await field.fill('小型试样')
      await page.getByLabel('价格（元，0 表示仅展示）').fill('450')
      await act('重新预览')
      await ready()
      const revised = await read()
      assert.equal(revised.project.script.definition.catalogue.length, 3)
      assert.equal(revised.project.script.definition.catalogue[2].priceFen, 45000)
      assert.ok(await byId('adopt').isDisabled())
      assert.ok(!(await byId('acknowledge').isChecked()))
      await act('核对空间')
      await click(byId('panel').getByRole('button', { name: /^小型试样/ }))
      await act('从草案移除')
      await ready()
      assert.deepEqual((await read()).project, proposal.project)
      assert.deepEqual(
        await page.evaluate(() => window.__studio.receipts.find((r) => r.usage)?.raw),
        usage[0].raw,
      )
      assert.equal(calls.length, 1)
      steps.push(
        'local proposal rename, insertion and removal without inference, original receipt intact',
      )
    }
    await approve()
    steps.push('one paragraph through the native model, validated preview and adoption')
  }
  await ready()
  const first = await read(),
    def = first.project.script.definition
  assert.equal(first.backend, cpu ? 'cpu' : 'gpu')
  assert.deepEqual([def.room.w, def.room.d, first.state.budgetFen], [5.6, 3.4, 800000])
  assert.equal(first.figures[0].name, '林岚')
  assert.equal(first.state.tools.find((t) => t.def.event === 'tick')?.def.intervalSec, 5)
  assert.equal(first.state.tools.find((t) => t.def.event === 'basket')?.def.action, 'deny')
  const sofa = def.catalogue.find((r) => r.appearance?.assetUrl === '/objects/forma-sofa-pbr.glb')
  const table = def.catalogue.find((r) => r !== sofa)
  assert.equal(sofa.priceFen, 680000)
  assert.ok(sofa.parts.length >= 13)
  assert.equal(table.priceFen, 180000)
  const identity = (key) => first.state.layout.objects.find((o) => o.key === key).id
  const sofaId = identity(sofa.key),
    tableId = identity(table.key)
  const select = async (id, p = page) => {
    await click(p.locator('.worldPin[data-instance="' + id + '"]'))
    await p.evaluate(() => window.__studio.ready())
  }
  Object.assign(archive, {
    backend: first.backend,
    buffer: first.viewport,
    partCount: sofa.parts.length,
  })
  await snap('03-room')
  if (device) {
    await click(byId('log'))
    const panel = await byId('panel').innerText()
    const used = usage[0].usage
    assert.ok(panel.includes(used.input + ' / ' + used.output + ' tokens'))
    assert.match(panel, /框架编译与复核/)
    assert.match(panel, /从提交到预览可操作/)
    await snap('03a-cost')
    if (record) await page.waitForTimeout(1800)
    await click(byId('close'))
    steps.push('generation receipt shows model tokens, local checking and time to usable preview')
  }
  await page.waitForFunction(() => window.__studio.state.states?.clearChecks >= 1, null, {
    timeout: 9000,
  })
  const afterTimer = await read()
  assert.equal(afterTimer.state.states.clearChecks, Math.floor(afterTimer.state.clockSec / 5))
  if (!device) assert.ok(await byId('undo').isDisabled())
  steps.push('live clock and real in-scene character')
  await select(sofaId)
  assert.equal((await read()).state.layout.objects.find((o) => o.id === sofaId).fields.chosen, 1)
  await act('加入购物篮')
  await select(tableId)
  await act('加入购物篮')
  const denied = await read()
  assert.deepEqual(
    denied.state.basket.map((b) => b.id),
    [sofaId],
  )
  assert.match(denied.error, /预算/)
  await snap('04-denied')
  steps.push('click toggle, real local basket, refused over-budget addition')
  await page.keyboard.press('Escape')
  if (!mobile) {
    const slot = await dragPart(sofaId, 'pillow', { x: 0.78, z: 2.1 })
    assert.equal((await read()).state.layout.parts[0]?.index, slot)
    await click(byId('in'))
    await snap('05-detached')
    if (record) {
      await page.mouse.move(350, 408)
      await page.mouse.down()
      await page.mouse.move(534, 466, { steps: 42 })
      await page.mouse.up()
      await snap('05b-angle')
    }
    await click(byId('fit'))
    await click(byId('undo'))
    assert.equal((await read()).state.layout.parts.length, 0)
    await click(byId('redo'))
    assert.equal((await read()).state.layout.parts[0]?.index, slot)
    await act('一键整理通道')
    assert.equal((await read()).state.layout.parts.length, 0)
    await dragPart(tableId, 'platform', { x: 4.96, z: 2.48 }, true)
    const blocked = await read()
    assert.equal(blocked.clear, false)
    await act('与林岚交谈')
    assert.match(await byId('selection').innerText(), /挡住|重叠/)
    await snap('06-blocked')
    await act('一键整理通道')
    assert.equal((await read()).clear, true)
    await click(byId('undo'))
    assert.equal((await read()).clear, false)
    await click(byId('redo'))
    assert.equal((await read()).clear, true)
    steps.push('real pointer detachment, blocked aisle, dialogue, atomic action and undo/redo')
  }
  if (profile) {
    await page.waitForFunction(() => window.__studio.figures.every((f) => !f.live))
    await sampleInteraction('camera', async () => {
      await page.mouse.move(345, 410)
      await page.mouse.down()
      await page.mouse.move(455, 430, { steps: 48 })
      await page.mouse.move(345, 410, { steps: 48 })
      await page.mouse.up()
    })
    await click(byId('fit'))
    await ready()
  }
  await act('与林岚交谈')
  if (profile) {
    await act('试坐')
    await goal('walking')
    const active = await sampleInteraction('walk + drag', async () => {
      const index = await dragPart(sofaId, 'pillow', { x: 0.78, z: 2.1 })
      assert.equal((await read()).state.layout.parts[0]?.index, index)
    })
    assert.ok(active.pointerMoves > 20 && active.draws > 10)
    // Release, scene commit and the start/end of the trace may draw outside
    // the movement loop. Another full repaint per pointer event is a regression.
    assert.ok(active.draws <= active.intervals + 8, 'drag duplicated the animation paints')
    // Moving a part of the destination sofa invalidates the old seating
    // target. Do not let a stale animation settle on changed geometry.
    const changed = await read()
    archive.phaseAfterDrag = changed.figures[0].phase
    assert.equal(changed.state.characters[0].sittingOn, undefined)
    await goal('standing')
    await act('一键整理通道')
    await act('与林岚交谈')
    await act('试坐')
    await goal('seated')
    steps.push('drag invalidates the active seating target; new request uses restored geometry')
  } else {
    await act('试坐')
    await goal('walking')
    await snap('07-walking')
    await goal('seated')
  }
  assert.doesNotMatch(await byId('selection').innerText(), /选一个座位/)
  assert.doesNotMatch((await read()).error ?? '', /正在走过去/)
  await snap('08-seated')
  assert.equal((await read()).state.characters[0].sittingOn, sofaId)
  const stand = async () => {
    await act('起身走开')
    await goal('standing')
  }
  if (profile) await sampleInteraction('stand + walk', stand)
  else await stand()
  await snap('09-return')
  steps.push('walk, sit, stand on the actual 3D figure')
  assert.equal(calls.length, device ? 1 : 0)
  if (device && has('tool')) {
    await act('新工具')
    await page.getByLabel('描述新工具').fill(tool.prompt + tool.checks)
    await act('用本机模型预演')
    await waitDraft()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].mode, 'tool')
    assert.ok(!calls[1].prompt.includes('验算'))
    const installed = (await read()).state.tools.at(-1)
    assert.equal(installed.def.action, 'show')
    assert.ok(Math.abs(installed.reading - (6800 + 120) / 3) < 0.01)
    await snap('10-live-tool')
    await approve()
    await click(byId('undo'))
    assert.equal((await read()).state.tools.length, first.state.tools.length)
    await click(byId('redo'))
    assert.equal((await read()).state.tools.length, first.state.tools.length + 1)
    await click(byId('log'))
    const combined = (key) => usage.reduce((sum, receipt) => sum + receipt.usage[key], 0)
    assert.ok(
      (await byId('panel').innerText()).includes(
        combined('input') + ' / ' + combined('output') + ' tokens',
      ),
    )
    await snap('10b-cost')
    if (record) await page.waitForTimeout(1900)
    await click(byId('close'))
    steps.push('local model added readout with held-back examples, preview and reversible activation')
  }
  if (!has('no-export')) {
    await click(byId('file'))
    const promise = page.waitForEvent('download', { timeout: 45000 })
    await page.getByText('导出独立应用', { exact: true }).click()
    const result = await promise
    exported = join(out, 'room.html')
    await result.saveAs(exported)
    archive.offlineBytes = (await stat(exported)).size
    const offline = await ctx.newPage()
    watch(offline)
    await offline.goto(pathToFileURL(exported).href + '?diagnostics', { waitUntil: 'domcontentloaded' })
    await ready(offline)
    const open = await read(offline)
    assert.equal(open.state.basket[0].id, sofaId)
    assert.equal(open.state.tools.length, (await read()).state.tools.length)
    await select(sofaId, offline)
    await act('移出购物篮', offline)
    assert.equal((await read(offline)).state.basket.length, 0)
    await snap('11-file', offline)
    await offline.close()
    steps.push('standalone file reopens with no network and accepts further changes')
  }
  assert.deepEqual(errors, [])
  const history = await page.evaluate(() => window.__studio.receipts.filter((r) => r.usage).reverse())
  if (history.length === usage.length) usage.splice(0, usage.length, ...history)
  console.log('PASS', variant, steps)
} catch (error) {
  await page.screenshot({ path: join(out, 'failed.jpg') }).catch(() => {})
  const current = await read().catch(() => null)
  console.error('FAILED', variant, current?.status, current?.error, errors.slice(-4))
  throw error
} finally {
  await writeFile(
    join(out, 'result.json'),
    JSON.stringify({ variant, steps, calls, usage, errors, ...archive }, null, 2),
  )
  await ctx.close()
  await browser.close()
}
