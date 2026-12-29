import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const { report } = await import(new URL('../tools/bundle-report.mjs', import.meta.url).href)

function glb() {
  const doc = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 8 }],
      bufferViews: [{ buffer: 0, byteOffset: 2, byteLength: 3 }],
      images: [{ bufferView: 0, mimeType: 'image/png' }],
    }),
  )
  const padded = Buffer.concat([doc, Buffer.alloc((4 - (doc.length % 4)) % 4, 0x20)])
  const bin = Buffer.from([0, 0, 1, 2, 3, 0, 0, 0])
  const result = Buffer.alloc(12 + 8 + padded.length + 8 + bin.length)
  result.write('glTF')
  result.writeUInt32LE(2, 4)
  result.writeUInt32LE(result.length, 8)
  result.writeUInt32LE(padded.length, 12)
  result.writeUInt32LE(0x4e4f534a, 16)
  padded.copy(result, 20)
  const p = 20 + padded.length
  result.writeUInt32LE(bin.length, p)
  result.writeUInt32LE(0x004e4942, p + 4)
  bin.copy(result, p + 8)
  return result
}
function fixture(
  resources: Record<string, string> = {
    '/pilot.glb': glb().toString('base64'),
    '/audio.opus': Buffer.from('audio').toString('base64'),
    '/atlas.json': Buffer.from(JSON.stringify({ atlas: 'data:image/webp;base64,YWJj' })).toString(
      'base64',
    ),
    '/basis.wasm.gzip': gzipSync(Buffer.from('wasm')).toString('base64'),
  },
) {
  const js = gzipSync(Buffer.from('console.log("世界")')).toString('base64')
  return Buffer.from(
    `<!doctype html><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"><p>你好🌿</p><style>x{src:url(data:font/woff2;base64,YWJj)}</style><script type="application/json" id="forma-world-resources">${JSON.stringify(resources)}</script><script type="module">atob('${js}')</script>`,
  )
}

test('reconciles UTF-8 storage and reports nested decoded sizes without double counting', () => {
  const input = fixture(),
    result = report(input)
  assert.equal(result.totalBytes, input.length)
  assert.equal(
    Object.values(result.categories).reduce((a: number, b: any) => a + b, 0),
    input.length,
  )
  const pilot = result.resources.find((x: any) => x.name === '/pilot.glb')
  assert.equal(pilot.decodedBytes, glb().length)
  assert.equal(pilot.storedBytes, glb().toString('base64').length)
  assert.equal(pilot.embeddedImages[0].decodedBytes, 3)
  assert.equal(result.resources.find((x: any) => x.name.endsWith('.gzip')).inflatedBytes, 4)
  assert.equal(result.resources.find((x: any) => x.name.endsWith('.json')).nested[0].decodedBytes, 3)
  assert.equal(result.inline[0].decodedBytes, 3)
  assert.equal(result.modules[0].decodedBytes, Buffer.byteLength('console.log("世界")'))
  assert.equal(result.accountedBytes, result.totalBytes)
  assert.equal(result.otherScriptBytes + result.modules[0].storedBytes, result.categories.javascript)
  assert.match(result.sha256, /^[a-f0-9]{64}$/)
})

test('the optional per-resource gzip experiment leaves the original byte ledger unchanged', () => {
  const raw = Buffer.alloc(4096, 32)
  const input = fixture({ '/sample.fgp': raw.toString('base64') })
  const baseline = report(input),
    trial = report(input, { gzipTrial: true })
  const candidate = gzipSync(raw, { level: 9 }).toString('base64').length
  assert.equal(baseline.resources[0].gzipTrial, undefined)
  assert.deepEqual(trial.categories, baseline.categories)
  assert.equal(trial.categories.models, raw.toString('base64').length)
  assert.equal(trial.resources[0].gzipTrial.storedBytes, candidate)
  assert.equal(trial.resources[0].gzipTrial.deltaBytes, candidate - trial.categories.models)
  assert.equal(trial.sha256, baseline.sha256)
})

test('rejects malformed input, base64 and GLB instead of silently accounting', () => {
  assert.throws(() => report(Buffer.from([0xff])))
  assert.throws(() => report(Buffer.from('<!doctype html>bad')), /supported/)
  assert.throws(() => report(fixture({ '/x.opus': 'bad!' })), /base64/)
  assert.throws(() => report(fixture({ '/x.glb': Buffer.from('not glb').toString('base64') })), /GLB/)
  const corrupted = glb()
  corrupted.writeUInt32LE(corrupted.length + 1, 8)
  assert.throws(() => report(fixture({ '/x.glb': corrupted.toString('base64') })), /GLB/)
  assert.throws(
    () => report(fixture({ '/x.wasm.gzip': Buffer.from('bad').toString('base64') })),
    /gzip/,
  )
})

test('CLI emits structured JSON and fails on bad arguments', () => {
  mkdirSync('.local/q5-bundle', { recursive: true })
  const dir = mkdtempSync('.local/q5-bundle/test-')
  try {
    const file = join(dir, 'fixture.html')
    writeFileSync(file, fixture())
    const output = execFileSync(process.execPath, ['tools/bundle-report.mjs', '--json', file], {
      encoding: 'utf8',
    })
    assert.equal(JSON.parse(output).totalBytes, fixture().length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const failed = spawnSync(process.execPath, ['tools/bundle-report.mjs', '--oops'], {
    encoding: 'utf8',
  })
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /Usage/)
  assert.throws(() =>
    execFileSync(process.execPath, ['tools/bundle-report.mjs', '/missing/player.html'], {
      stdio: 'pipe',
    }),
  )
})
