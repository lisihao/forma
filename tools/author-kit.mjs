#!/usr/bin/env node
/** Use the shipped Composer SDK and CLI. Only verify all runs our own browser examples. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { report } from './bundle-report.mjs'

const usage = [
  'node tools/author-kit.mjs verify <asset|world|plugin|rule|html> <路径>',
  'node tools/author-kit.mjs pack <世界.world.json> <纪念物.asset.json> <新文件.html>',
  'node tools/author-kit.mjs pack-rule <规则.skills.json> <新文件.html>',
  'node tools/author-kit.mjs verify all [--deliver]',
].join('\n')
const habitat = fileURLToPath(new URL('./habitat.mjs', import.meta.url))
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
function cli(command, source, input) {
  return execFileSync(process.execPath, [habitat, command, source], {
    encoding: 'utf8',
    maxBuffer: 48 * 1024 * 1024,
    input,
  })
}
async function sdk() {
  return import('../dist/composer.mjs').catch((e) => {
    if (e.code === 'ERR_MODULE_NOT_FOUND') throw Error('请先运行 npm run build。' + e.message)
    throw e
  })
}

// Public S8 descriptor plus the public S0 schema of the enabled reward widget.
function reward(api, value, local = true) {
  const { entry } = api.assetPackage.parse(value)
  if (local && !entry.uri.startsWith('asset://local/'))
    throw Error('示例纪念物需要 asset://local/ 标识')
  if (
    entry.type !== 'object' ||
    !entry.widget ||
    !entry.capabilities.actions.includes('glow') ||
    entry.widget.config?.anchor !== 'loop'
  )
    throw Error('纪念物需要发光动作和吊环')
  api.widgetConfig({ id: 'window_hook', ...entry.widget })
  return entry
}

function jsonBlock(html, id) {
  const marker = '<script type="application/json" id="' + id + '">'
  const parts = html.split(marker)
  if (parts.length !== 2 || !parts[1].includes('</script>')) throw Error('需要唯一的 ' + id + ' 数据块')
  const json = parts[1].split('</script>', 1)[0]
  return { data: JSON.parse(json), start: parts[0].length + marker.length, length: json.length }
}
const home = (objects) =>
  objects.find((w) => w.type === 'home-console' && w.id === 'home_console')?.config
const cartridges = (objects) => home(objects)?.cartridges ?? []

// Start from a clean public room. The cup's grant is a room fact, never a replay step.
async function ruleWorld(path) {
  const api = await sdk()
  const world = await readJson(new URL('../examples/habitat/co-built-home.world.json', import.meta.url))
  const config = home(world.objects)
  config.entities = {
    revision: 0,
    bookOn: 'study_desk',
    cupOn: 'window_shelf',
    open: true,
    lampOn: true,
    playing: false,
    at: 'desk',
    remotes: ['desk_cup'],
  }
  config.skills = await readJson(path)
  const ir = api.parseWorldIR(world) // includes the production home-console and skills v1 codecs
  if (!config.skills.items.some((r) => r.enabled && r.trigger.actor && r.timeGuard && r.executor))
    throw Error('任务 4 需要一条启用且含 trigger.actor、timeGuard 和 executor 的物件事件规则')
  return ir
}

async function ruleBytes(path) {
  const ir = await ruleWorld(path)
  return Buffer.from(cli('pack', '-', JSON.stringify(ir)))
}

export async function verifyHtml(bytes) {
  const api = await sdk()
  const bundle = report(bytes)
  const html = bytes.toString('utf8')
  const snapshot = jsonBlock(html, 'portable').data
  const { session, worldIR } = api.openHabitat(snapshot)
  if (!worldIR) throw Error('快照没有可编辑的 World IR')
  const { spec } = api.readHabitat(session.current)
  const ir = api.parseWorldIR(worldIR)
  const files = new Set(bundle.resources.map((item) => item.name))
  for (const path of api.requiredHabitatResources(snapshot, html))
    if (!files.has(path)) throw Error('缺少离线资源 ' + path)
  const catalog = jsonBlock(html, 'forma-asset-catalog').data
  if (!Array.isArray(catalog)) throw Error('资产目录格式无效')
  const playable = cartridges(spec.widgets ?? [])
  const rewards = playable.map((item) => item.reward)
  if (spec.meta.title !== ir.world.title || !isDeepStrictEqual(playable, cartridges(ir.objects)))
    throw Error('实际标题或卡带与导出的蓝图不一致，请重编译并应用后再导出')
  const live = home(spec.widgets ?? [])
  const source = home(ir.objects)
  if ((live?.skills || source?.skills) && !isDeepStrictEqual(live, source))
    throw Error('实际房间或规则与导出的蓝图不一致，请重编译并应用后再导出')
  for (const uri of rewards) {
    const matches = catalog.filter((entry) => entry.uri === uri)
    if (matches.length !== 1) throw Error('离线目录缺少奖励或有重复条目 ' + uri)
    reward(api, { version: 'forma.asset.v1', entry: matches[0] }, false)
  }
  return {
    title: ir.world.title,
    world: spec.meta.id,
    ...(live?.skills && {
      rules: live.skills.items.map(({ id, enabled, timeGuard }) => ({ id, enabled, timeGuard })),
    }),
    rewards,
    resources: files.size,
    bytes: bundle.totalBytes,
  }
}

export async function pack(world, asset, output) {
  if (!/\.html$/i.test(output)) throw Error('输出须为新的 .html 文件')
  const api = await sdk()
  const entry = reward(api, await readJson(asset))
  const ir = api.parseWorldIR(await readJson(world))
  if (ir.world.id !== 'co-built-home' || !cartridges(ir.objects).some((c) => c.reward === entry.uri))
    throw Error('请让共建家的卡带 reward 与纪念物 URI 一致')
  const html = cli('pack', world)
  // Only extend the player's public descriptor list, never the code, CSP or archive.
  const { data, start, length } = jsonBlock(html, 'forma-asset-catalog')
  if (data.some((item) => item.uri === entry.uri)) throw Error('资产 URI 重复')
  const catalog = JSON.stringify([...data, entry]).replaceAll('<', '\\u003c')
  const bytes = Buffer.from(html.slice(0, start) + catalog + html.slice(start + length))
  const details = await verifyHtml(bytes)
  await writeFile(output, bytes, { flag: 'wx' })
  return { output, ...details }
}

export async function verify(kind, path) {
  if (kind === 'plugin') {
    const result = JSON.parse(cli('check-plugin', path))
    if (!result.ok || !result.selftest || !result.extensions.some((e) => e.port === 'widgets'))
      throw Error('请提交具有自测的 S0 控件')
    return result
  }
  if (kind === 'html') return verifyHtml(await readFile(path))
  if (kind === 'rule') return { skills: home((await ruleWorld(path)).objects).skills }
  const api = await sdk()
  if (kind === 'asset') return { uri: reward(api, await readJson(path)).uri }
  const ir = api.parseWorldIR(await readJson(path))
  cli('compile', path)
  return { title: ir.world.title, world: ir.world.id }
}

// Only the bundled exercise is executed. Every action goes through a visible player control.
export async function replayRule(dir) {
  const { chromium } = await import('playwright-core')
  const { waitForHabitat } = await import('./habitat-gpu-check.mjs')
  const sample = new URL('../examples/author-kit/last-page.skills.json', import.meta.url)
  const [original] = (await readJson(sample)).items
  const first = join(dir, 'last-page.html')
  const second = join(dir, 'last-page-remix.html')
  const bytes = await ruleBytes(sample)
  const info = await verifyHtml(bytes)
  await writeFile(first, bytes)
  const errors = []
  const checks = []
  const sessions = []
  const ci = process.env.FORMA_CI_SWIFTSHADER === '1'
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
  })
  async function state(page) {
    await waitForHabitat(page)
    const s = await page.evaluate(() => {
      const { home, spec, stage, bill, pluginErrors } = window.__habitat
      return {
        time: home.time,
        skills: home.skills,
        earned: home.earned,
        routine: home.routine.outcome,
        room: spec.widgets.find((w) => w.id === 'home_console').config.entities,
        light: stage.outdoor.practical,
        cover: stage.outdoor.entities.cover,
        intentBill: home.intentBill,
        bill,
        pluginErrors,
      }
    })
    const zero = { calls: 0, input: 0, output: 0, unknown: 0 }
    assert.deepEqual(s.bill, zero)
    assert.deepEqual(s.intentBill, zero)
    assert.deepEqual(s.pluginErrors, [])
    assert.deepEqual(s.earned, [])
    assert.equal(s.light > 0, s.room.lampOn)
    assert.equal(s.cover > 0, s.room.open)
    return s
  }
  async function open(file, rule) {
    const ctx = await browser.newContext({
      offline: true,
      acceptDownloads: true,
      locale: 'zh-CN',
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: ci ? 0.75 : 1,
    })
    const log = { file, httpRequests: 0 }
    sessions.push(log)
    ctx.on('request', (r) => {
      if (/^https?:/.test(r.url())) log.httpRequests++
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(90_000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text().slice(0, 240))
    })
    page.on('websocket', () => errors.push('unexpected WebSocket'))
    await page.goto(pathToFileURL(file).href + '?diagnostics')
    assert.equal(await page.evaluate(() => location.protocol === 'file:' && !navigator.onLine), true)
    await page.waitForFunction(
      () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    )
    const s = await state(page)
    assert.deepEqual(s.skills.items, [rule])
    assert.equal(s.skills.count, 0, '打开文件不能派发事件或继承运行记录')
    return page
  }
  async function closeBook(page, time, expectTrigger, actor = 'userAvatar') {
    const before = await state(page)
    assert.equal(before.time, time)
    assert.ok(before.room.open && before.room.lampOn)
    if (actor === 'aiCompanion') {
      await page.click('#routine-control')
      await page.waitForFunction(() => window.__habitat.home.routine.phase === 'finished')
    } else {
      await page.click('#world-query-open')
      await page.fill('#world-query-search', 'desk_book')
      await page.click('#wq-close_book')
      await page.click('#world-query-close')
    }
    const after = await state(page)
    if (actor === 'aiCompanion') assert.equal(after.routine, 'completed')
    assert.equal(after.room.open, false)
    assert.equal(after.room.lampOn, !expectTrigger)
    const attempts = after.skills.count - before.skills.count
    assert.equal(attempts, Number(expectTrigger))
    const [rule] = before.skills.items
    const check = {
      time,
      actor,
      enabled: rule.enabled,
      timeGuard: rule.timeGuard,
      attempts,
      lampOn: after.room.lampOn,
    }
    if (expectTrigger) {
      const [trace] = after.skills.traces
      assert.equal(trace.status, 'ok')
      assert.equal(trace.id, rule.id)
      assert.deepEqual(trace.trigger, rule.trigger)
      assert.equal(trace.timeGuard, time)
      assert.equal(trace.executor, 'aiCompanion')
      assert.deepEqual(trace.changed, ['desk_lamp'])
      assert.deepEqual(
        trace.steps,
        ['approach', 'lamp_remote'].map((action) => ({
          target: 'desk_cup',
          action,
          on: 'window_shelf',
        })),
      )
      for (const k of ['calls', 'requests', 'inputTokens', 'outputTokens']) assert.equal(trace[k], 0)
      check.trace = trace
    }
    checks.push(check)
    await page.click('#undo')
    const undone = await state(page)
    assert.deepEqual(undone.room, before.room, '一次撤销应同时恢复书和灯')
    assert.equal(undone.skills.count, after.skills.count)
  }
  async function toggle(page, enabled) {
    await page.click('#intent-open')
    await page.click('#skills-open')
    await page.click('[data-skill-action="toggle"]')
    assert.equal((await state(page)).skills.items[0].enabled, enabled)
    await page.click('#intent-close')
  }
  async function finish(page) {
    const { bill, intentBill } = await state(page)
    const log = sessions.at(-1)
    Object.assign(log, { bill, intentBill })
    await page.context().close()
    assert.equal(log.httpRequests, 0)
    assert.deepEqual(errors, [])
  }
  try {
    const recipient = await open(first, original)
    await closeBook(recipient, 'day', false)
    await recipient.click('[data-time="night"]')
    await closeBook(recipient, 'night', false, 'aiCompanion')
    await closeBook(recipient, 'night', true)
    await toggle(recipient, false)
    await closeBook(recipient, 'night', false)
    await toggle(recipient, true)

    await recipient.click('#world-open')
    const ir = JSON.parse(await recipient.inputValue('#world-ir'))
    const edited = { ...original, timeGuard: 'dusk' }
    const book = home(ir.objects).skills
    assert.deepEqual(book.items, [original])
    book.items[0].timeGuard = 'dusk'
    await recipient.fill('#world-ir', JSON.stringify(ir, null, 2))
    await recipient.click('#world-compile')
    await recipient.locator('#sheet').waitFor({ state: 'hidden' })
    assert.deepEqual((await state(recipient)).skills.items, [edited])
    await recipient.click('#export')
    const [download] = await Promise.all([
      recipient.waitForEvent('download'),
      recipient.click('#share-download'),
    ])
    await download.saveAs(second)
    await finish(recipient)

    const remix = await verify('html', second)
    const third = await open(second, edited)
    await closeBook(third, 'night', false)
    await third.click('[data-time="dusk"]')
    await closeBook(third, 'dusk', true)
    await finish(third)
    return { bytes: [info.bytes, remix.bytes], checks, sessions, errors }
  } finally {
    await browser.close()
  }
}

async function main([command, kind, path, output, ...extra]) {
  if (extra.length) throw Error(usage)
  if (command === 'pack' && kind && path && output) return pack(kind, path, output)
  if (command === 'pack-rule' && kind && path && !output) {
    if (!/\.html$/i.test(path)) throw Error('输出须为新的 .html 文件')
    const bytes = await ruleBytes(kind)
    const details = await verifyHtml(bytes)
    await writeFile(path, bytes, { flag: 'wx' })
    return { output: path, ...details }
  }
  if (command !== 'verify' || output) throw Error(usage)
  if (kind === 'all' && (!path || path === '--deliver')) {
    const deliver = path === '--deliver'
    const dir = resolve(deliver ? 'deliverables/Habitat-Q5-Prep/author-kit' : 'test-results/author-kit')
    const report = join(dir, 'all.json')
    const started = new Date().toISOString()
    const scope = '桌面 Chrome 自动化校验 ≠ 陌生作者真人实测'
    // report.json belongs to tasks 1–3. Invalidate the previous four-task result
    // before any work, including plugin creation and the first browser launch.
    await mkdir(dir, { recursive: true })
    await writeFile(report, JSON.stringify({ ok: false, started, scope }) + '\n')
    const { run } = await import('./author-kit-browser.mjs')
    const result = await run({ pack, verify, verifyHtml }, deliver)
    const rule = await replayRule(dir)
    const all = { ...(await readJson(result.report)), started, scope, rule }
    await writeFile(report, JSON.stringify(all, null, 2) + '\n')
    return {
      ...result,
      scope,
      report,
      rule: {
        bytes: rule.bytes,
        attempts: rule.checks.map((c) => c.attempts),
        httpRequests: rule.sessions.map((s) => s.httpRequests),
        tokens: rule.sessions.map(
          (s) => s.bill.input + s.bill.output + s.intentBill.input + s.intentBill.output,
        ),
      },
    }
  }
  if (!path || !['asset', 'world', 'plugin', 'rule', 'html'].includes(kind)) throw Error(usage)
  return { kind, path, ...(await verify(kind, path)), scope: '结构或原生自检，可玩性请另做浏览器验证' }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify({ ok: true, ...(await main(process.argv.slice(2))) }))
  } catch (e) {
    console.error(e.stderr?.trim() || e.message)
    process.exitCode = 1
  }
}
