import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ids, sources, type Report } from '../src/mobile-probe/receipt'

function dir(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'forma-q5-synthetic-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
const put = (d: string, name: string, value: unknown) =>
  writeFileSync(join(d, name), typeof value === 'string' ? value : JSON.stringify(value))
const run = (d: string) => {
  const child = spawnSync(process.execPath, ['tools/q5-field-check.mjs', '--dir', d, '--json'], {
    encoding: 'utf8',
  })
  assert.ok(child.stdout, child.stderr)
  return { status: child.status, data: JSON.parse(child.stdout) }
}
const ua = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
}
// Fictional data only. These objects are not evidence of physical-device testing.
function mobile(source: 'ios' | 'android') {
  const viewport = {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 2,
    scrollWidth: 390,
    overflow: false,
    visual: null,
  }
  const fixture = {
    format: 'forma.mobile-probe/1',
    notice: 'synthetic fixture',
    physicalDeviceVerified: true,
    exported: '2026-12-29T00:00:00.000Z',
    device: {
      userAgent: ua[source],
      platform: source === 'ios' ? 'iPhone' : 'Linux armv8l',
      mobileHint: null,
      automated: false,
      maxTouchPoints: 5,
      language: 'zh-CN',
      hardwareConcurrency: 4,
      deviceMemoryGiB: null,
      screen: { width: 390, height: 844, orientation: 'portrait-primary' as const },
      secureContext: true,
    },
    measured: 4,
    missing: [],
    scenes: ids.map((scene) => ({
      scene,
      started: '2026-12-29T00:00:00.000Z',
      source,
      mode: 'drag' as const,
      hostViewport: viewport,
      outcome: 'measured' as const,
      viewport,
      rendererDpr: 2,
      webgl: {
        available: true,
        extensions: ['test'],
        lostEvents: 0,
        restoredEvents: 0,
        contextLost: false,
      },
      targets: {
        minCssPx: 44,
        total: 20,
        small: [] as Array<{ id: string; width: number; height: number }>,
        obscured: [] as string[],
      },
      interaction: {
        input: 'touch',
        events: 20,
        durationMs: 2000,
        renderedFrames: 20,
        samples: 19,
        fps: { p50: 60, p95: 60 },
        intervalMs: { p50: 16.7, p95: 16.7 },
      },
      idle: {
        durationMs: 1100,
        settled: true,
        requests: 0,
        callbacks: 0,
        renderedFrames: 0,
        zeroRaf: true,
      },
      declared: sources[source],
      issues: [],
    })),
  }
  return fixture satisfies Report
}
const fieldValues: Record<string, string> = {
  匿名编号: 'author-01',
  日期与时区: '2026-12-29 Asia/Shanghai',
  同意记录: '是',
  参与者类型: '外部真人',
  '首次使用 Forma': '是',
  相关经验: '无',
  '系统、浏览器、Node 版本、源码提交和准备耗时': 'macOS Chrome Node 24 abc 2分钟',
  任务: '开放规则改作',
  '开始、10 分钟时状态、结束、总耗时与等待时间': '10:00 开始，10:09 完成，总9分钟，等待0分钟',
  '第一次卡住的位置、错误原文和已试办法': '无',
  是否提示: '否',
  '提示内容与时间、是否用了 AI': '无提示，未使用 AI',
  最终结果: '独立完成',
  '完成标准、校验命令、实际输出、作品与证据路径': '完成；校验输出 ok；evidence',
  接收者类型: '真人',
  正确时段和主体触发: '通过',
  错误时段或主体不触发: '通过',
  停用不触发: '通过',
  断网改作: '通过',
  第二代重开并验证新规则: '通过',
  '接收者编号、断网方式、结果、二次导出与重开': 'receiver-01，真人，断网，正反例通过，重开通过',
  '样例外改动、最想改变的一步、经同意记录的原话': '暮色，想改说明，无原话',
  '分享许可、隐私复核、后续负责人和复核结论': '同意分享，已复核，负责人匿名，结论通过',
}
function trial(overrides: Record<string, string> = {}) {
  const values = { ...fieldValues, ...overrides }
  let md = readFileSync('docs/q5-field-trials.md', 'utf8')
  for (const [field, value] of Object.entries(values))
    md = md.replace(`| ${field} | |`, `| ${field} | ${value} |`)
  return md
}
function validSet(d: string) {
  put(d, 'ios.json', mobile('ios'))
  put(d, 'android.json', mobile('android'))
  put(d, 'trial-01.md', trial())
}

test('empty or missing directory is pending in both CLI formats and exits nonzero', (t) => {
  const d = dir(t)
  for (const path of [d, join(d, 'missing')]) {
    const { status, data } = run(path)
    assert.equal(status, 1)
    assert.deepEqual(data.mobileSystems, { ios: 'pending', android: 'pending' })
    assert.equal(data.authorStatus, 'pending')
  }
  const text = spawnSync(process.execPath, ['tools/q5-field-check.mjs', '--dir', d], {
    encoding: 'utf8',
  })
  assert.equal(text.status, 1)
  assert.match(text.stdout, /iOS Safari: pending.*Android Chrome: pending.*陌生作者: pending/s)
})

test('synthetic coverage requires both platforms and a completed trial, even with repeated receipts', (t) => {
  const d = dir(t)
  put(d, 'ios.json', mobile('ios'))
  put(d, 'ios-other.json', mobile('ios'))
  assert.deepEqual(run(d).data.mobileSystems, { ios: 'pass', android: 'pending' })
  put(d, 'android.json', mobile('android'))
  const missing = run(d)
  assert.equal(missing.status, 1)
  assert.equal(missing.data.authorStatus, 'pending')
  put(d, 'trial-01.md', trial())
  const complete = run(d)
  assert.equal(complete.status, 0)
  assert.equal(complete.data.authorCounts.independent, 1)
})

test('distinct authors include unfinished trials, with assisted completions counted separately', (t) => {
  const d = dir(t)
  validSet(d)
  put(
    d,
    'trial-02.md',
    trial({
      匿名编号: 'AUTHOR-01',
      最终结果: '提示后完成',
      是否提示: '是',
      '提示内容与时间、是否用了 AI': '第 3 分钟提示路径，未使用 AI',
    }),
  )
  put(d, 'trial-03.md', trial({ 匿名编号: 'author-02' }))
  put(d, 'trial-04.md', trial({ 匿名编号: 'author-03', 最终结果: '中止' }))
  for (const file of ['demo.world.json', 'demo.asset.json', 'my-rule.skills.json']) put(d, file, {})
  const { status, data } = run(d)
  assert.equal(status, 0, JSON.stringify(data))
  assert.deepEqual(data.authorCounts, { distinct: 3, independent: 1, prompted: 1, unfinished: 1 })
  assert.deepEqual(data.duplicateIds, ['author-01'])
  assert.equal(data.mobiles.length, 2)
  assert.equal(data.trials.length, 4)
  assert.equal(data.authorStatus, 'pass')
})

test('raw or simulated devices cannot satisfy the device gate', (t) => {
  const d = dir(t)
  const raw = mobile('ios')
  raw.physicalDeviceVerified = false
  const emulated = mobile('android')
  emulated.device.automated = true
  put(d, 'ios.json', raw)
  put(d, 'android.json', emulated)
  const { status, data } = run(d)
  assert.equal(status, 1)
  assert.deepEqual(data.mobileSystems, { ios: 'pending', android: 'pending' })
  assert.match(data.mobiles[0].reasons.join(' '), /自动化/)
  assert.match(data.mobiles[1].reasons.join(' '), /physicalDeviceVerified/)
})

test('strict schema, provenance and metrics reject inconsistent or partial receipts', (t) => {
  const d = dir(t)
  const cases: Record<string, (r: ReturnType<typeof mobile>) => unknown> = {
    flag: (r) => Reflect.deleteProperty(r, 'physicalDeviceVerified'),
    automation: (r) => Reflect.deleteProperty(r.device, 'automated'),
    extra: (r) => Object.assign(r, { unexpected: true }),
    format: (r) => (r.format = 'forma.mobile-probe/2'),
    time: (r) => (r.exported = '2026-12-29'),
    partial: (r) => (r.measured = 3),
    duplicate: (r) => (r.scenes[1].scene = r.scenes[0].scene),
    overflow: (r) => (r.scenes[0].viewport.overflow = true),
    lost: (r) => (r.scenes[0].webgl.contextLost = true),
    idle: (r) => (r.scenes[0].idle.zeroRaf = false),
    requests: (r) => (r.scenes[0].idle.requests = 1),
    small: (r) => r.scenes[0].targets.small.push({ id: 'x', width: 30, height: 30 }),
    obscured: (r) => r.scenes[0].targets.obscured.push('x'),
    wheel: (r) => Object.assign(r.scenes[0], { mode: 'wheel' }),
    mouse: (r) => (r.scenes[0].interaction.input = 'mouse'),
    mixed: (r) => Object.assign(r.scenes[0], { source: 'emulated' }),
    dpr: (r) => Reflect.deleteProperty(r.scenes[0], 'rendererDpr'),
    error: (r) => Object.assign(r.scenes[0], { error: 'failed' }),
    declared: (r) => (r.scenes[0].declared = '桌面触控模拟'),
    desktop: (r) => (r.device.platform = 'MacIntel'),
    headless: (r) => (r.device.userAgent += ' HeadlessChrome/130.0'),
    crios: (r) => (r.device.userAgent += ' CriOS/130.0'),
    fxios: (r) => (r.device.userAgent += ' FxiOS/130.0'),
    edge: (r) => (r.device.userAgent += ' EdgiOS/130.0'),
  }
  for (const [name, change] of Object.entries(cases)) {
    const data = mobile('ios')
    change(data)
    put(d, name + '.json', data)
  }
  put(d, 'broken.json', '{broken')
  put(d, 'android.json', mobile('android'))
  put(d, 'trial-01.md', trial())
  const { status, data } = run(d)
  assert.equal(status, 1)
  assert.deepEqual(data.mobileSystems, { ios: 'pending', android: 'pass' })
  assert.equal(data.mobiles.length, Object.keys(cases).length + 2)
  for (const record of data.mobiles)
    if (record.file !== 'android.json') assert.equal(record.status, 'incomplete', record.file)
})

test('missing fields, duplicate rows, simulation, no consent and unfinished trials stay incomplete', (t) => {
  const d = dir(t)
  put(d, 'ios.json', mobile('ios'))
  put(d, 'android.json', mobile('android'))
  const invalid: Record<string, string>[] = [
    { 相关经验: '' },
    { 匿名编号: '' },
    { 参与者类型: '模拟' },
    { 同意记录: '否' },
    { '首次使用 Forma': '否' },
    { 是否提示: '是' },
    { 日期与时区: '无' },
    { 最终结果: '提示后完成' },
    { 接收者类型: '不适用' },
    { '接收者编号、断网方式、结果、二次导出与重开': '未测' },
    { 正确时段和主体触发: '' },
    { 错误时段或主体不触发: '失败' },
    { 停用不触发: '未测' },
    { 断网改作: '未测' },
    { 第二代重开并验证新规则: '未测' },
    { '完成标准、校验命令、实际输出、作品与证据路径': '未测' },
    { 最终结果: '未完成' },
    { 最终结果: '中止' },
  ]
  invalid.forEach((changes, i) => put(d, 'trial-' + i + '.md', trial(changes)))
  put(d, 'trial-duplicate.md', trial().replace('| 匿名编号 |', '| 匿名编号 | other |\n| 匿名编号 |'))
  put(d, 'trial-blank.md', readFileSync('docs/q5-field-trials.md', 'utf8'))
  const { status, data } = run(d)
  assert.equal(status, 1)
  assert.equal(data.authorStatus, 'pending')
  assert.equal(data.trials.length, invalid.length + 2)
  for (const record of data.trials) assert.equal(record.status, 'incomplete', record.file)
})

test('Android browser signatures for WebView and alternative browsers stay pending', (t) => {
  const d = dir(t)
  const browsers = ['; wv)', 'Version/4.0', 'SamsungBrowser/27.0', 'EdgA/130.0', 'OPR/80.0']
  for (const [i, marker] of browsers.entries()) {
    const data = mobile('android')
    data.device.userAgent += ' ' + marker
    put(d, i + '.json', data)
  }
  const { data } = run(d)
  assert.equal(data.mobileSystems.android, 'pending')
  assert.equal(data.mobiles.length, browsers.length)
})

test('a widget self-test does not require a receiver or task 4 results', (t) => {
  const d = dir(t)
  validSet(d)
  const widget = trial({
    任务: 'S0 控件',
    接收者类型: '不适用',
    '接收者编号、断网方式、结果、二次导出与重开': '无接收者',
  })
  put(d, 'trial-01.md', widget.replace(/### 仅任务 4 填写[^]*?## 快速核验/, '## 快速核验'))
  assert.equal(run(d).status, 0)
})
