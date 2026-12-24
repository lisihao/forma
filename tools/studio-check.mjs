/** Full app authoring via real UI. Fresh local browser contexts and actual
 * downloads. No provider requests unless the caller explicitly passes --device. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
const has = (flag) => process.argv.includes('--' + flag)
const device = has('device'),
  cpu = has('cpu'),
  mobile = has('mobile')
const name = [device ? 'device' : 'rules', cpu ? 'cpu' : 'gpu', mobile ? 'mobile' : 'desktop'].join('-')
const out = resolve('test-results/studio/' + name)
await mkdir(out, { recursive: true })
const target = new URL(
  'studio.html?diagnostics&fresh' + (device ? '' : '&offline'),
  process.env.FORMA_URL ?? 'http://127.0.0.1:5350/',
)
if (
  target.protocol !== 'http:' ||
  target.hostname !== '127.0.0.1' ||
  target.username ||
  target.password
)
  throw Error('仅允许本机演示服务')
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--mute-audio', ...(cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [])],
})
const opts = {
  locale: 'zh-CN',
  viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  isMobile: mobile,
  hasTouch: mobile,
  deviceScaleFactor: 1,
}
const p = await browser.newPage(opts)
p.setDefaultTimeout(15000)
const failures = [],
  calls = [],
  receipts = [],
  checks = []
const watch = (page) => page.on('pageerror', (e) => failures.push(e.message))
watch(p)
await p.route('**/*', async (route) => {
  const req = route.request(),
    url = new URL(req.url())
  if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
  if (url.origin !== target.origin || (!device && url.pathname.startsWith('/api/'))) {
    failures.push(url.pathname)
    return route.abort()
  }
  if (url.pathname === '/api/models/author') calls.push(req.postDataJSON())
  await route.continue()
})
const state = async (page = p) =>
  page.evaluate(() => {
    const { project, state, status, revision, assessment, reading, result, backend } = window.__studio
    return { project, state, status, revision, assessment, reading, result, backend }
  })
const receipt = async () => p.evaluate(() => window.__studio.receipts[0])
const check = (label) => {
  checks.push(label)
  console.log('PASS', label)
}
const shoot = async (key) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: out + '/' + key + '.png' })
  if (
    has('docs') &&
    !mobile &&
    !cpu &&
    ['start', 'linked', 'optimum', 'grove', 'lanes', 'picks'].includes(key)
  )
    await p.screenshot({ path: 'docs/studio-' + key + '.jpg', quality: 91 })
}
const click = async (selector, page = p) =>
  mobile ? page.locator(selector).tap() : page.locator(selector).click()
const generate = async (text, kind, expectCall = false) => {
  const count = calls.length
  const prior = await state()
  // Edits to the published numeric application explicitly select its offline
  // editor. "本机模型" is model-first, even if the wording looks like an edit.
  if (device) {
    const source = expectCall ? '本机模型' : '本地规则'
    if (!(await p.locator('#source').innerText()).includes(source)) {
      await click('#source')
      await p.locator('#panel').getByText(source, { exact: true }).click()
    }
  }
  await p.locator('#ask').fill(text)
  await click('#go')
  await p.waitForFunction(() => window.__studio.status !== 'awaiting', null, { timeout: 98000 })
  const result = await state(),
    r = await receipt()
  receipts.push(r)
  assert.equal(result.status, 'preview', text + ' · ' + (await p.locator('#feedback').textContent()))
  assert.equal(result.project.kind, kind)
  assert.equal(result.revision, prior.revision)
  assert.equal(calls.length - count, expectCall ? 1 : 0, 'unexpected model requests for ' + text)
  if (expectCall) {
    assert.ok(r.usage?.input > 0 && r.usage.output > 0)
    assert.equal(r.source, '本机模型')
    if (calls.at(-1).mode !== 'relation') assert.equal(calls.at(-1).mode, 'app')
  }
  if (await p.locator('#pending').isVisible()) {
    assert.ok(await p.locator('#adopt').isDisabled())
    assert.ok(r.pending?.length)
    await p.locator('#acknowledge').check()
  }
  await click('#adopt')
  const now = await state()
  assert.equal(now.revision, prior.revision + 1)
  assert.equal(now.status, 'idle')
  return now
}
const opened = async (page = p) => {
  await page.waitForFunction(() => window.__studio?.state && document.querySelector('#pins .pin'))
  return state(page)
}
const nth = (i) => '#pins [data-instance=i' + i + ']'
const readout = async () => Number((await p.locator('#value').innerText()).replaceAll(',', ''))
const download = async () => {
  await click('#file')
  const pending = p.waitForEvent('download')
  await p.getByText('导出独立应用', { exact: true }).click()
  const result = await pending,
    file = out + '/export.html'
  await result.saveAs(file)
  return file
}
const submitText =
  '帮我做一个园区用电沙盘。滨江 35、南园 62、云港 48、华庭 27 万度，高楼沿弧形排开，超过50的标红，显示总用电量。'
const sample =
  '新增指标：用北岸的两倍加上南园的数值，其余项不参与计算，结果单位不变。假定线性。验算：0,0,0,0→0；1,0,0,0→2；0,1,0,0→1；0,0,1,0→0；0,0,0,1→0；2,3,4,5→7'
const optimize =
  '纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。'
const watchStart = Date.now()
try {
  await p.goto(target.href, { waitUntil: 'networkidle' })
  const initial = await opened()
  assert.equal(initial.reading, 172)
  assert.equal(initial.backend, cpu ? 'cpu' : 'gpu')
  assert.equal(await p.locator('#pins .hot').count(), 1)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (device)
    await p.waitForFunction(() => document.querySelector('#source').textContent.includes('本机模型'))
  await shoot('start')
  check('fresh scene and renderer')
  await generate('测量北岸和南园的中心距离，小于2.3米标红', 'scene')
  assert.match(await p.locator('.measure').innerText(), /2\.08 m/)
  assert.equal(await p.locator('.measure.warning').count(), 1)
  await shoot('linked')
  if (!mobile) {
    const hit = await p.evaluate(() => {
      const s = window.__studio,
        rect = document.querySelector('#space').getBoundingClientRect()
      for (let y = 180; y < rect.height - 120; y += 7)
        for (let x = 170; x < rect.width / 2; x += 7) {
          if (
            s.hit(x, y)?.id === 'i1' &&
            document.elementFromPoint(x + rect.x, y + rect.y)?.tagName === 'CANVAS'
          )
            return { x: x + rect.x, y: y + rect.y }
        }
    })
    assert.ok(hit)
    const before = await state()
    await p.mouse.move(hit.x, hit.y)
    await p.mouse.down()
    await p.mouse.move(hit.x - 76, hit.y + 15, { steps: 10 })
    const live = await p.locator('.measure').innerText()
    assert.notEqual(live, '2.08 m')
    assert.equal((await state()).revision, before.revision)
    await p.mouse.up()
    const moved = await state(),
      [a, b] = moved.state.layout.objects
    const length = Math.hypot(a.pose.x - b.pose.x, a.pose.z - b.pose.z)
    assert.ok(
      Math.abs(length * 100 - moved.state.tools.find((t) => t.def.unit === 'cm').reading) < 1e-7,
    )
    assert.equal(await p.locator('.measure').innerText(), length.toFixed(2) + ' m')
    assert.equal(moved.revision, before.revision + 1)
    await click('#undo')
    assert.equal(await p.locator('.measure').innerText(), '2.08 m')
  }
  check('live distance and revision')
  const info = await generate(
    device
      ? sample
      : '新增指标：公式 2*a+b。假定线性。验算：0,0,0,0→0；1,0,0,0→2；0,1,0,0→1；0,0,1,0→0；0,0,0,1→0；2,3,4,5→7',
    'scene',
    device,
  )
  assert.equal(info.reading, 132)
  if (device) {
    assert.equal(calls.at(-1).mode, 'relation')
    assert.doesNotMatch(calls.at(-1).prompt, /验算|→|0,0,0/)
  }
  const noMore = calls.length
  await click(nth(1))
  await click('#selection [aria-label=增加]')
  assert.equal(await readout(), 134)
  await click('#undo')
  assert.equal(await readout(), 132)
  await click('#redo')
  assert.equal(await readout(), 134)
  assert.equal(calls.length, noMore)
  check('formula, independent examples, reactive edits, undo/redo')
  const file = await download()
  const raw = await readFile(file, 'utf8')
  assert.match(
    raw.split('</head>')[0],
    /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/,
  )
  assert.ok(raw.includes('id="portable"'))
  assert.ok(!raw.includes('type="module" src='))
  assert.ok(!raw.includes('id="portable">null</script>'))
  assert.ok(!raw.includes(sample))
  const offline = await browser.newPage({ ...opts, offline: true })
  watch(offline)
  offline.on('request', (req) => {
    if (/^https?:/.test(req.url())) failures.push('standalone network request')
  })
  await offline.goto(pathToFileURL(file).href + '?diagnostics')
  assert.equal((await opened(offline)).reading, 134)
  assert.equal(await offline.isVisible('#composer'), false)
  await click(nth(2), offline)
  await click('#selection [aria-label=增加]', offline)
  assert.equal((await state(offline)).reading, 135)
  await offline.close()
  check('download, network-free file launch and continued editing')
  const restoreURL = new URL(target.href)
  restoreURL.searchParams.delete('fresh')
  await p.goto(restoreURL.href, { waitUntil: 'networkidle' })
  assert.equal((await opened()).reading, 134)
  assert.equal(await p.locator('.measure').count(), 1)
  check('persisted app reopens by replay')
  if (device)
    await p.waitForFunction(() => document.querySelector('#source').textContent.includes('本机模型'))
  await generate(submitText, 'scene', device)
  assert.equal(await readout(), 172)
  assert.equal((await state()).project.plan.formula, 'a+b+c+d')
  await generate('把南园改为46，换成树林，显示平均值', 'scene')
  assert.equal(await readout(), 39)
  assert.equal((await state()).project.plan.style, 'grove')
  await shoot('grove')
  check('new application and typed multi-property change')
  const revision = (await state()).revision
  await p.locator('#ask').fill('不要用网格排列')
  await click('#go')
  await p.waitForFunction(
    () =>
      window.__studio.status === 'idle' &&
      document.querySelector('#feedback').classList.contains('issue'),
  )
  assert.equal((await state()).revision, revision)
  assert.equal((await state()).project.plan.layout, 'arc')
  check('negative instruction cannot be inverted')
  await generate(
    '做一个陶器选购台。青瓷 129、白釉 95、雾蓝 178 元。用陶瓶排成一排，点选合计，总价不能超过250元。',
    'scene',
    device,
  )
  await click(nth(1))
  await click(nth(2))
  assert.equal(await readout(), 224)
  await shoot('picks')
  await click(nth(3))
  assert.equal(await readout(), 224)
  assert.equal((await state()).state.layout.objects[2].fields.chosen, 0)
  assert.match(await p.locator('#feedback').innerText(), /不允许/)
  check('selection sum, denial and no partial write')
  await generate(
    '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。',
    'lanes',
    device,
  )
  for (const id of [1, 2]) {
    await click(nth(id))
    await click('#selection button:has-text("借出")')
  }
  assert.equal(await readout(), 2)
  await shoot('lanes')
  check('generated workflow, two distinct transitions')
  if (device) await generate(optimize, 'experiment', true)
  else {
    await click('#examples')
    await p.getByText('打开装箱算例', { exact: true }).click()
    await click('#adopt')
  }
  assert.equal((await state()).result.tested, 121)
  assert.equal((await state()).assessment.feasible, false)
  await click('#solve')
  assert.equal((await state()).reading, 18)
  await click('#discard')
  assert.equal(await readout(), 0)
  await click('#solve')
  await click('#adopt')
  assert.equal((await state()).assessment.feasible, true)
  assert.equal(await readout(), 18)
  await shoot('optimum')
  await click('#undo')
  assert.equal(await readout(), 0)
  check('grid solution, rejection and atomic adoption')
  assert.deepEqual(failures, [])
  console.log('PASS', name, calls.length, 'inference requests', Date.now() - watchStart, 'ms')
  const output = {
    format: 1,
    name,
    checks,
    receipts,
    usage: receipts.reduce(
      (u, r) => ({
        input: u.input + (r.usage?.input ?? 0),
        output: u.output + (r.usage?.output ?? 0),
        cached: u.cached + (r.usage?.cached ?? 0),
      }),
      { input: 0, output: 0, cached: 0 },
    ),
    bytes: Buffer.byteLength(raw),
    sha256: createHash('sha256').update(raw).digest('hex'),
  }
  await writeFile(out + '/result.json', JSON.stringify(output, null, 2))
} catch (e) {
  await p.screenshot({ path: out + '/failed.png' }).catch(() => {})
  await writeFile(
    out + '/failed.json',
    JSON.stringify({ failures, checks, receipts, latest: await receipt().catch(() => null) }, null, 2),
  )
  console.error(
    'last feedback',
    await p
      .locator('#feedback')
      .textContent()
      .catch(() => ''),
    failures,
  )
  throw e
} finally {
  await browser.close()
}
