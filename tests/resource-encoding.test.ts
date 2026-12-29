import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gzipSync, gunzipSync } from 'node:zlib'
import { gzipSync as compress } from 'three/addons/libs/fflate.module.js'
import personal from '../examples/habitat/personal-study.json'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { plugins } from '../src/plugins/catalog'
import {
  decodeResource,
  encodeResource,
  resourceEncodingTag,
  resourceLimit,
  resourceStorageBytes,
  supportsResourceGzip,
} from '../src/composer/resource-encoding'
import {
  estimateHabitatBytes,
  habitatPlayerPaths,
  habitatRuntimeBytes,
  packageHabitat,
  pilotResourceBytes,
} from '../src/composer/portable'
import { readWorldResource } from '../src/composer/world-resources'
import { playerTemplate } from '../tools/player'

const raw64 = (n: number) => 4 * Math.ceil(n / 3)
const sample = '/habitat/bark.webp'

test('a decoder literal inside a legacy inline script cannot opt a player in', () => {
  assert.equal(supportsResourceGzip('<head></head><script>' + resourceEncodingTag + '</script>'), false)
  assert.equal(supportsResourceGzip('<head>' + resourceEncodingTag + '</head>'), true)
})

test('only store gzip if padded Base64 plus its marker strictly wins', async () => {
  // Repetitive small buffers include ties after Base64 padding as well as
  // cases where gzip saves a few bytes but its marker would cost more.
  let ties = 0,
    markerLoss = 0,
    wins = 0
  for (let n = 1; n <= 64; n++) {
    const bytes = Buffer.alloc(n, 42)
    const compressed = compress(bytes, { level: 6, mtime: 0 })
    const prefix = 'gzip:' + n + ':'
    const candidate = prefix.length + raw64(compressed.length)
    const value = encodeResource(bytes, true)
    if (raw64(compressed.length) === raw64(n)) ties++
    if (raw64(compressed.length) < raw64(n) && candidate >= raw64(n)) markerLoss++
    if (candidate < raw64(n)) wins++
    assert.equal(value.startsWith(prefix), candidate < raw64(n))
    assert.equal(resourceStorageBytes(bytes, true), value.length)
    assert.equal(encodeResource(bytes, false), bytes.toString('base64'))
    assert.deepEqual(Buffer.from(await decodeResource(value, sample)), bytes)
  }
  assert.ok(ties > 0 && markerLoss > 0 && wins > 0)
})

test('reject corrupt, truncated and over-budget entries before exposing any bytes', async () => {
  const raw = Buffer.alloc(150_000, 7)
  const payload = gzipSync(raw)
  const b64 = payload.toString('base64')
  for (const invalid of [
    'gzip:0:' + b64,
    'gzip:01:' + b64,
    'gzip:' + (resourceLimit + 1) + ':' + b64,
    'gzip:150000:!!!!',
    'gzip:150000:' + payload.subarray(0, -4).toString('base64'),
    'gzip:150000:' + Buffer.from('not a gzip stream').toString('base64'),
    'gzip:4096:' + b64,
    'gzip:150001:' + b64,
    'brotli:1:AAAA',
    'YR==',
  ])
    await assert.rejects(decodeResource(invalid, sample, Infinity), /bark\.webp/)
  await assert.rejects(decodeResource('gzip:150000:' + b64, sample, 500), /长度无效/)
})

test('file dictionary inflates lazily and never fetches even for a broken neighbor', async () => {
  const old = ['document', 'location', 'fetch'].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  )
  let requests = 0
  const bytes = Buffer.alloc(4096, 100)
  const files = {
    [sample]: encodeResource(bytes, true),
    '/habitat/lin.webp': 'gzip:200:AAAA',
    '/habitat/linen.webp': 'AQID',
  }
  const node = { textContent: JSON.stringify(files) }
  try {
    Object.defineProperties(globalThis, {
      document: { configurable: true, value: { getElementById: () => node } },
      location: { configurable: true, value: new URL('file:///portable.html') },
      fetch: {
        configurable: true,
        value: () => {
          requests++
          throw Error('unexpected network')
        },
      },
    })
    assert.deepEqual(Buffer.from(await readWorldResource(sample)), bytes)
    assert.deepEqual(await readWorldResource('/habitat/linen.webp'), new Uint8Array([1, 2, 3]))
    await assert.rejects(readWorldResource('/habitat/lin.webp'), /gzip/)
    await assert.rejects(readWorldResource('/habitat/missing.webp'), /不支持/)
    await assert.rejects(readWorldResource('/habitat/walnut.webp'), /缺少/)
    assert.equal(requests, 0)
  } finally {
    for (const [key, descriptor] of old)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
  }
})

test('real player sizes match the encoded registry with and without the optional Pilot', async () => {
  assert.ok(plugins.actors.get('anime-code'))
  const template = await playerTemplate('habitat')
  assert.ok(template.includes(resourceEncodingTag))
  const paths = habitatPlayerPaths(template, 'anime-code')
  const resources = Object.fromEntries(paths.map((key) => [key, readFileSync('public' + key)]))
  for (const actor of ['lin', 'anime-code']) {
    const { session, skin } = openHabitat({ ...personal, character: { ...personal.character, actor } })
    const archive = saveHabitat(session, skin)
    const html = packageHabitat(archive, template, resources)
    const base =
      habitatRuntimeBytes(template) + (actor === 'anime-code' ? pilotResourceBytes(template) : 0)
    assert.equal(estimateHabitatBytes(base, archive), Buffer.byteLength(html))
    const entries = JSON.parse(html.match(/id="forma-world-resources">([^<]+)</)![1])
    const included = habitatPlayerPaths(template, actor)
    assert.deepEqual(Object.keys(entries), included)
    for (const key of included) {
      const value = entries[key]
      const raw = resources[key]
      if (/\/(pilot\.glb|atelier\.vrm|companion\.json)$/.test(key)) assert.match(value, /^gzip:/)
      if (key === sample) assert.equal(value, raw.toString('base64'))
      if (value.startsWith('gzip:')) {
        assert.ok(value.length < raw64(raw.length), key)
        assert.deepEqual(gunzipSync(Buffer.from(value.split(':')[2], 'base64')), raw, key)
      } else assert.equal(value, raw.toString('base64'), key)
    }
  }
})
