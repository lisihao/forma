import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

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
    physicalDeviceVerified: false,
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
  原作者编号: 'author-01',
  改作者编号: 'remixer-01',
  第三人编号: 'receiver-01',
  三人均为真人: '是',
  第三人断网重开与验证: '通过',
  第三人复核记录与证据路径: '断网重开并验证更改，evidence/receiver-01',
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
  const values = {
    ...fieldValues,
    原作者编号: overrides.匿名编号 ?? fieldValues.匿名编号,
    ...overrides,
  }
  let md = readFileSync('docs/q5-field-trials.md', 'utf8')
  for (const [field, value] of Object.entries(values))
    md = md.replace(`| ${field} | |`, `| ${field} | ${value} |`)
  return md
}
const witnessCommand = (d: string, raw: string, output: string, source: 'ios' | 'android') =>
  spawnSync(
    process.execPath,
    [
      'tools/q5-field-check.mjs',
      'witness',
      join(d, raw),
      '--out',
      join(d, output),
      '--device-model',
      source === 'ios' ? 'iPhone fixture' : 'Pixel fixture',
      '--os-version',
      source === 'ios' ? 'iOS 18.0' : 'Android 15',
      '--browser-version',
      source === 'ios' ? 'Safari 18.0' : 'Chrome 130.0',
      '--operator',
      'fixture operator',
      '--network',
      'fixture network',
      '--evidence',
      'fixture evidence',
      '--observed-at',
      '2026-12-29T00:01:00.000Z',
      '--notes',
      'Synthetic unit test fixture only',
    ],
    { encoding: 'utf8' },
  )
const verify = (d: string, raw: string, witness: string) =>
  spawnSync(
    process.execPath,
    ['tools/q5-field-check.mjs', 'verify', join(d, raw), join(d, witness), '--json'],
    {
      encoding: 'utf8',
    },
  )
function putSigned(d: string, name: string, source: 'ios' | 'android') {
  put(d, name, mobile(source))
  const signed = witnessCommand(d, name, name.replace(/\.json$/, '.witness.json'), source)
  assert.equal(signed.status, 0, signed.stderr)
}
function validSet(d: string) {
  putSigned(d, 'ios.json', 'ios')
  putSigned(d, 'android.json', 'android')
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
  putSigned(d, 'ios.json', 'ios')
  const secondReceipt = mobile('ios')
  secondReceipt.exported = '2026-12-29T00:00:01.000Z'
  put(d, 'ios-other.json', secondReceipt)
  assert.equal(witnessCommand(d, 'ios-other.json', 'ios-other.witness.json', 'ios').status, 0)
  assert.deepEqual(run(d).data.mobileSystems, { ios: 'pass', android: 'pending' })
  putSigned(d, 'android.json', 'android')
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

test('raw, manual true and automated receipts cannot satisfy the device gate', (t) => {
  const d = dir(t)
  const altered = mobile('ios')
  altered.physicalDeviceVerified = true
  const automated = mobile('android')
  automated.device.automated = true
  put(d, 'ios.json', altered)
  put(d, 'android.json', automated)
  assert.notEqual(witnessCommand(d, 'ios.json', 'ios.witness.json', 'ios').status, 0)
  assert.notEqual(witnessCommand(d, 'android.json', 'android.witness.json', 'android').status, 0)
  const { status, data } = run(d)
  assert.equal(status, 1)
  assert.deepEqual(data.mobileSystems, { ios: 'pending', android: 'pending' })
  assert.match(
    data.mobiles.find((x: { file: string }) => x.file === 'ios.json').reasons.join(' '),
    /physicalDeviceVerified/,
  )
  assert.match(
    data.mobiles.find((x: { file: string }) => x.file === 'android.json').reasons.join(' '),
    /自动化/,
  )
})

test('default missing directory remains pending with exit code 1', (t) => {
  const d = dir(t)
  const cli = resolve('tools/q5-field-check.mjs')
  const child = spawnSync(process.execPath, [cli], { cwd: d, encoding: 'utf8' })
  assert.equal(child.status, 1)
  assert.match(child.stdout, /iOS Safari: pending.*Android Chrome: pending.*陌生作者: pending/s)
})

test('witness defaults are recorded, missing required data is refused and summaries omit private details', (t) => {
  const d = dir(t)
  put(d, 'ios.json', mobile('ios'))
  const args = [
    'tools/q5-field-check.mjs',
    'witness',
    join(d, 'ios.json'),
    '--out',
    join(d, 'witness.json'),
    '--device-model',
    'iPhone fixture',
    '--os-version',
    'iOS 18.0',
    '--browser-version',
    'Safari 18.0',
    '--operator',
    'private-operator-example',
    '--network',
    'fixture network',
    '--evidence',
    'private-evidence-example',
  ]
  const missing = spawnSync(process.execPath, args.slice(0, -2), { encoding: 'utf8' })
  assert.notEqual(missing.status, 0)
  const before = Date.now()
  const generated = spawnSync(process.execPath, args, { encoding: 'utf8' })
  const after = Date.now()
  assert.equal(generated.status, 0, generated.stderr)
  const saved = JSON.parse(readFileSync(join(d, 'witness.json'), 'utf8'))
  assert.ok(Date.parse(saved.observedAt) >= before && Date.parse(saved.observedAt) <= after)
  assert.equal(saved.notes, '')
  const output = run(d)
  const rendered = JSON.stringify(output.data)
  assert.doesNotMatch(rendered, /private-operator-example|private-evidence-example/)
})

test('synthetic witnesses bind exact bytes and preserve both unmodified false-flag receipts', (t) => {
  const d = dir(t)
  for (const source of ['ios', 'android'] as const) {
    const name = source + '.json'
    const original = JSON.stringify(mobile(source), null, 2) + '\n'
    put(d, name, original)
    const signed = witnessCommand(d, name, source + '.witness.json', source)
    assert.equal(signed.status, 0, signed.stderr)
    assert.equal(readFileSync(join(d, name), 'utf8'), original)
    const record = JSON.parse(readFileSync(join(d, source + '.witness.json'), 'utf8'))
    assert.equal(record.format, 'forma.field-witness/1')
    assert.equal(record.rawReceiptFile, name)
    assert.equal(record.rawReceiptBytes, Buffer.byteLength(original))
    assert.equal(record.rawReceiptSha256, createHash('sha256').update(original).digest('hex'))
    assert.equal(record.source, source)
    assert.equal(record.attestationMethod, 'in-person')
    assert.equal(verify(d, name, source + '.witness.json').status, 0)
  }
  const devices = run(d)
  assert.deepEqual(devices.data.mobileSystems, { ios: 'pass', android: 'pass' })
  assert.match(devices.data.notice, /SHA-256.*操作人实名.*hardware attestation/)
  assert.equal(devices.status, 1, 'a synthetic device pair cannot supply missing author evidence')
  put(d, 'trial-01.md', trial())
  assert.equal(run(d).status, 0)
})

test('one-byte content and whitespace changes invalidate an existing witness', (t) => {
  for (const mutation of ['byte', 'whitespace']) {
    const d = dir(t)
    putSigned(d, 'ios.json', 'ios')
    const original = readFileSync(join(d, 'ios.json'), 'utf8')
    const changed =
      mutation === 'byte' ? original.replace('synthetic fixture', 'synthetic fixturE') : original + ' '
    assert.notEqual(changed, original)
    if (mutation === 'byte') assert.equal(Buffer.byteLength(changed), Buffer.byteLength(original))
    put(d, 'ios.json', changed)
    assert.notEqual(verify(d, 'ios.json', 'ios.witness.json').status, 0)
    const result = run(d)
    assert.equal(result.data.mobileSystems.ios, 'pending')
    assert.match(result.data.mobiles[0].reasons.join(' '), /SHA|哈希|字节|见证/i)
  }
})

test('duplicate, missing, orphaned and modified witnesses do not qualify a receipt', (t) => {
  const d = dir(t)
  putSigned(d, 'ios.json', 'ios')
  const witnessPath = join(d, 'ios.witness.json')
  const original = readFileSync(witnessPath, 'utf8')
  put(d, 'another.witness.json', original)
  const duplicate = run(d)
  assert.equal(duplicate.data.mobileSystems.ios, 'pending')
  assert.match(duplicate.data.mobiles[0].reasons.join(' '), /重复见证/)
  rmSync(join(d, 'another.witness.json'))
  const witness = JSON.parse(original)
  witness.operator = 'changed without updating witness checksum'
  put(d, 'ios.witness.json', witness)
  assert.notEqual(verify(d, 'ios.json', 'ios.witness.json').status, 0)
  assert.equal(run(d).data.mobileSystems.ios, 'pending')
  rmSync(witnessPath)
  assert.equal(run(d).data.mobileSystems.ios, 'pending')
  put(d, 'ios.witness.json', original)
  rmSync(join(d, 'ios.json'))
  const orphaned = run(d)
  assert.equal(orphaned.data.mobileSystems.ios, 'pending')
  assert.ok(orphaned.data.witnesses.some((entry: { status: string }) => entry.status !== 'pass'))
})

test('the same raw bytes cannot gain two witnesses by copying the receipt', (t) => {
  const d = dir(t)
  putSigned(d, 'ios.json', 'ios')
  put(d, 'copy.json', readFileSync(join(d, 'ios.json'), 'utf8'))
  const copy = witnessCommand(d, 'copy.json', 'copy.witness.json', 'ios')
  assert.equal(copy.status, 0, copy.stderr)
  const result = run(d)
  assert.equal(result.data.mobileSystems.ios, 'pending')
  assert.ok(result.data.mobiles.every((item: { status: string }) => item.status === 'incomplete'))
})

test('witness output cannot overwrite the raw receipt or an existing file', (t) => {
  const d = dir(t)
  put(d, 'ios.json', mobile('ios'))
  const original = readFileSync(join(d, 'ios.json'), 'utf8')
  assert.notEqual(witnessCommand(d, 'ios.json', 'ios.json', 'ios').status, 0)
  assert.equal(readFileSync(join(d, 'ios.json'), 'utf8'), original)
  put(d, 'existing.json', 'existing data')
  assert.notEqual(witnessCommand(d, 'ios.json', 'existing.json', 'ios').status, 0)
  assert.equal(readFileSync(join(d, 'existing.json'), 'utf8'), 'existing data')
})

test('invalid data remains rejected even with a forged matching raw digest and witness checksum', (t) => {
  const changes: Record<string, (r: ReturnType<typeof mobile>) => void> = {
    automated: (r) => {
      r.device.automated = true
    },
    headless: (r) => {
      r.device.userAgent += ' HeadlessChrome'
    },
    playwright: (r) => {
      r.device.userAgent += ' Playwright'
    },
    puppeteer: (r) => {
      r.device.userAgent += ' Puppeteer'
    },
    selenium: (r) => {
      r.device.userAgent += ' Selenium'
    },
    emulated: (r) => {
      for (const scene of r.scenes)
        Object.assign(scene, { source: 'emulated', declared: sources.emulated })
    },
    desktop: (r) => {
      for (const scene of r.scenes)
        Object.assign(scene, { source: 'desktop', declared: sources.desktop })
    },
    incomplete: (r) => {
      r.scenes[0].idle.zeroRaf = false
    },
  }
  for (const [name, mutate] of Object.entries(changes)) {
    const d = dir(t)
    putSigned(d, 'ios.json', 'ios')
    const altered = mobile('ios')
    mutate(altered)
    const bytes = Buffer.from(JSON.stringify(altered))
    writeFileSync(join(d, 'ios.json'), bytes)
    const denied = witnessCommand(d, 'ios.json', 'refused.json', 'ios')
    assert.equal(denied.status, 1, name)
    assert.match(denied.stderr, /拒绝签发/, name)
    const original = JSON.parse(readFileSync(join(d, 'ios.witness.json'), 'utf8'))
    const { witnessSha256: _checksum, ...payload } = original
    payload.rawReceiptBytes = bytes.length
    payload.rawReceiptSha256 = createHash('sha256').update(bytes).digest('hex')
    const checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
    put(d, 'ios.witness.json', { ...payload, witnessSha256: checksum })
    assert.notEqual(verify(d, 'ios.json', 'ios.witness.json').status, 0, name)
    assert.equal(run(d).data.mobileSystems.ios, 'pending', name)
  }
})

test('a reduced Android UA keeps its observed OS version but conflicting witness data fails', (t) => {
  const d = dir(t)
  const reduced = mobile('android')
  reduced.device.userAgent =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  put(d, 'android.json', reduced)
  assert.equal(witnessCommand(d, 'android.json', 'android.witness.json', 'android').status, 0)
  assert.equal(run(d).data.mobileSystems.android, 'pass')
  const witness = JSON.parse(readFileSync(join(d, 'android.witness.json'), 'utf8'))
  const { witnessSha256: _checksum, ...payload } = witness
  for (const change of [
    { osVersion: 'iOS 18.0' },
    { browserVersion: 'Chrome 129.0' },
    { deviceModel: 'iPhone' },
    { source: 'ios' },
    { observedAt: 'not a date' },
    { operator: '  ' },
    { rawReceiptBytes: payload.rawReceiptBytes + 1 },
    { rawReceiptFile: '../android.json' },
    { attestationMethod: 'script' },
  ]) {
    const edited = { ...payload, ...change }
    put(d, 'android.witness.json', {
      ...edited,
      witnessSha256: createHash('sha256').update(JSON.stringify(edited)).digest('hex'),
    })
    assert.equal(run(d).data.mobileSystems.android, 'pending', JSON.stringify(change))
  }
})

test('missing third-person evidence or a simulated recipient leaves the author gate pending', (t) => {
  const cases: Record<string, string>[] = [
    { 接收者类型: '模拟' },
    { 第三人编号: '' },
    { 第三人编号: 'author-01' },
    { 三人均为真人: '否' },
    { 第三人断网重开与验证: '未测' },
    { 第三人复核记录与证据路径: '未测' },
    { 原作者编号: 'elsewhere', 改作者编号: 'someone-else' },
  ]
  const d = dir(t)
  putSigned(d, 'ios.json', 'ios')
  putSigned(d, 'android.json', 'android')
  cases.forEach((changes, i) => put(d, 'trial-' + i + '.md', trial(changes)))
  const result = run(d)
  assert.equal(result.status, 1)
  assert.equal(result.data.authorStatus, 'pending')
  assert.equal(result.data.trials.length, cases.length)
  for (const entry of result.data.trials) assert.equal(entry.relayStatus, 'pending', entry.file)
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
    const file = name + '.json'
    // Signing invalid measurements must fail even when a witness is requested explicitly.
    put(d, file, data)
    const rejected = witnessCommand(d, file, name + '.witness.json', 'ios')
    assert.notEqual(rejected.status, 0, name + ': ' + rejected.stdout)
  }
  put(d, 'broken.json', '{broken')
  putSigned(d, 'android.json', 'android')
  put(d, 'trial-01.md', trial())
  const { status, data } = run(d)
  assert.equal(status, 1)
  assert.deepEqual(data.mobileSystems, { ios: 'pending', android: 'pass' })
  assert.equal(data.mobiles.length, Object.keys(cases).length + 2)
  for (const record of data.mobiles) {
    if (record.file === 'android.json') continue
    assert.equal(record.status, 'incomplete', record.file)
    assert.ok(
      record.reasons.some((reason: string) => !/缺少独立现场见证/.test(reason)),
      record.file,
    )
  }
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
  for (const item of data.mobiles) assert.match(item.reasons.join(' '), /UA 或平台/)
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
  const result = run(d)
  assert.equal(result.status, 1)
  assert.equal(result.data.authorStatus, 'pending')
  assert.equal(result.data.trials[0].status, 'pass')
  assert.equal(result.data.trials[0].relayStatus, 'pending')
})
