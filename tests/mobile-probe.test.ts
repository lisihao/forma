import { test } from 'node:test'
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { get } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  cadence,
  continueWheelSampling,
  wheelWindow,
  issues,
  markdown,
  values,
  type Measurement,
  type Report,
} from '../src/mobile-probe/receipt'

test('probe serves the exact static entry over verified TLS, never the test keys or a dev API', async () => {
  const { probeTls } = await import(new URL('../tools/mobile-probe-tls.mjs', import.meta.url).href)
  const { servePages } = await import(new URL('../tools/pages-static.mjs', import.meta.url).href)
  const host = '127.0.0.1'
  const { tls, root } = probeTls(host)
  const leaf = new X509Certificate(tls.cert)
  assert.equal(leaf.checkIP(host), host)
  assert.equal(leaf.ca, false)
  assert.ok(leaf.verify(root.publicKey))
  assert.ok(Date.parse(leaf.validTo) - Date.parse(leaf.validFrom) <= 86400000)
  const dir = mkdtempSync(join(tmpdir(), 'forma-test-pair-'))
  const cert = join(dir, 'cert.pem'),
    key = join(dir, 'key.pem')
  try {
    writeFileSync(cert, tls.cert)
    writeFileSync(key, tls.key, { mode: 0o600 })
    assert.throws(() => probeTls(host, cert), /同时指定/)
    assert.throws(() => probeTls('127.0.0.2', cert, key), /地址/)
    assert.throws(() => probeTls(host, cert, 'dist/mobile-probe.html'), /dist/)
    const pair = probeTls(host, cert, key)
    assert.equal(pair.root, undefined)
    const site = await servePages({ host, tls: pair.tls, prefix: '/' })
    try {
      assert.ok(site.url.startsWith('https://'))
      const read = (file: string, ca?: string) =>
        new Promise<{ code?: number; data: Buffer }>((done, fail) => {
          get(site.url + file, { ca, rejectUnauthorized: true, agent: false }, (r) => {
            const chunks: Buffer[] = []
            r.on('data', (chunk) => chunks.push(chunk))
            r.on('end', () => done({ code: r.statusCode, data: Buffer.concat(chunks) }))
            r.on('error', fail)
          }).on('error', fail)
        })
      await assert.rejects(read('mobile-probe.html'), /certificate|issuer|verify/i)
      const page = await read('mobile-probe.html', root.toString())
      assert.equal(page.code, 200)
      assert.ok(page.data.equals(readFileSync('dist/mobile-probe.html')))
      for (const path of ['site.key', 'root.key', 'Forma-Temporary.cer', 'api/forma/world/compile'])
        assert.equal((await read(path, root.toString())).code, 404)
    } finally {
      await site.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probe computes nearest-rank FPS and interval percentiles separately and never invents a frame', () => {
  assert.deepEqual(cadence([4, 4]), { samples: 0, fps: null, intervalMs: null })
  assert.deepEqual(cadence([0, 10, 10, 30, 80, 180]), {
    samples: 4,
    fps: { p50: 20, p95: 100 },
    intervalMs: { p50: 20, p95: 100 },
  })
  const variable = cadence([0, 10, 30, 60])
  assert.deepEqual(variable.intervalMs, { p50: 20, p95: 30 })
  assert.deepEqual(variable.fps, { p50: 50, p95: 100 })
})

test('slow wheel sampling preserves the minimum and stops at the hard deadline', () => {
  assert.equal(continueWheelSampling(1599, 8, 8), true)
  assert.equal(continueWheelSampling(1600, 8, 6), false)
  assert.equal(continueWheelSampling(12_001, 5, 5), true)
  assert.equal(continueWheelSampling(29_999, 7, 6), true)
  assert.equal(continueWheelSampling(30_000, 7, 5), false)
  const stamps = [0, 2500, 5000, 7500, 10000]
  const original = wheelWindow(12_009, 573, 5, stamps)
  stamps.push(12500, 15000, 17500)
  assert.deepEqual(original, {
    durationMs: 12_009,
    events: 573,
    renderedFrames: 5,
    samples: 4,
    fps: { p50: 0.4, p95: 0.4 },
    intervalMs: { p50: 2500, p95: 2500 },
  })
})

const row: Measurement = {
  scene: 'co-built-home',
  started: '2026-12-29T00:00:00Z',
  source: 'emulated',
  mode: 'drag',
  outcome: 'measured',
  hostViewport: {
    innerWidth: 390,
    innerHeight: 844,
    scrollWidth: 390,
    overflow: false,
    devicePixelRatio: 3,
    visual: null,
  },
  viewport: {
    innerWidth: 390,
    innerHeight: 844,
    scrollWidth: 391,
    overflow: true,
    devicePixelRatio: 3,
    visual: null,
  },
  webgl: {
    available: true,
    extensions: ['TEST_EXT'],
    lostEvents: 1,
    restoredEvents: 1,
    contextLost: false,
  },
  targets: { minCssPx: 44, total: 2, small: [{ id: '#tiny', width: 32, height: 44 }], obscured: [] },
  idle: {
    durationMs: 1100,
    settled: true,
    requests: 1,
    callbacks: 0,
    renderedFrames: 0,
    zeroRaf: false,
  },
  interaction: { input: 'touch', durationMs: 300, renderedFrames: 0, events: 2, ...cadence([]) },
}

test('a restored context, small target, missing frames, overflow and a queued request stay visible', () => {
  assert.deepEqual(issues(row), ['横向溢出', 'WebGL2 异常', '静止未达标', '有小热区', '帧样本不足'])
  assert.match(values(row)[0], /溢出/)
  assert.match(values(row)[3], /1 异常/)
  assert.deepEqual(issues({ ...row, outcome: 'cancelled', error: '已停止' }), ['已停止'])
  assert.ok(issues({ ...row, source: 'ios', interaction: undefined }).includes('未采到直接触控'))
})

test('a partial Markdown receipt keeps the actual UA, omitted scenes and measurements', () => {
  const report: Report = {
    format: 'forma.mobile-probe/1',
    physicalDeviceVerified: false,
    notice: '触控模拟 ≠ 真机',
    device: {
      userAgent: 'Desktop Chrome',
      platform: 'MacIntel',
      mobileHint: false,
      automated: true,
      maxTouchPoints: 1,
      language: 'zh-CN',
      hardwareConcurrency: 8,
      deviceMemoryGiB: null,
      screen: { width: 390, height: 844, orientation: null },
      secureContext: false,
    },
    measured: 1,
    missing: ['project-island', 'golden-meadow', 'living-mechanics'],
    exported: row.started,
    scenes: [{ ...row, declared: '桌面触控模拟', issues: issues(row) }],
  }
  const md = markdown(report)
  for (const fact of [
    'Desktop Chrome',
    '触控模拟 ≠ 真机',
    '1 / 4',
    'project-island',
    '391',
    'DPR 3',
    '#tiny',
    'TEST_EXT',
    '丢失 1 次',
    '未达到 0 rAF',
  ])
    assert.ok(md.includes(fact), fact)
})
