import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { decodePng, measureImage, measureFile } from '../tools/photoreal-ruler.mjs'

const pixel = (r: number, g: number, b: number, a = 255) => new Uint8Array([r, g, b, a])
function chunk(name: string, data: Buffer) {
  const t = Buffer.from(name),
    n = Buffer.alloc(4),
    c = Buffer.alloc(4)
  n.writeUInt32BE(data.length)
  c.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([n, t, data, c])
}
function png(width: number, height: number, channels: 3 | 4, data: Uint8Array) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = channels === 3 ? 2 : 6
  const rows = []
  for (let y = 0; y < height; y++)
    rows.push(
      Buffer.from([0]),
      Buffer.from(data.slice(y * width * channels, (y + 1) * width * channels)),
    )
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
test('black, white, transparent and empty subsets are explicit', () => {
  const black = measureImage({ width: 1, height: 1, data: pixel(0, 0, 0) })
  assert.equal(black.d40, 100)
  assert.equal(black.over, 0)
  assert.equal(black.p50, 0)
  assert.equal(black.S50, null)
  assert.equal(black.hf50, null)
  assert.equal(black.flat, null)
  assert.equal(black.samples.dark, 1)
  assert.ok(Math.abs(black.darkA!) < 0.0001)
  assert.ok(Math.abs(black.darkB!) < 0.0001)
  const white = measureImage({ width: 1, height: 1, data: pixel(1, 2, 3, 0) })
  assert.equal(white.over, 100)
  assert.equal(white.d40, 0)
  assert.equal(white.darkA, null)
  assert.equal(white.p50, 255)
})
test('thresholds, interpolation and shadow color', () => {
  const data = new Uint8Array([
    ...pixel(0, 0, 0),
    ...pixel(40, 40, 40),
    ...pixel(250, 0, 0),
    ...pixel(0, 0, 100),
  ])
  const m = measureImage({ width: 4, height: 1, data })
  assert.equal(m.over, 25)
  assert.equal(m.d40, 50)
  assert.equal(m.samples.dark, 2)
  assert.ok(m.darkB! < 0)
  assert.ok(m.p5! > 0 && m.p5! < 11.4)
  assert.equal(m.samples.saturation, 2)
})
test('tile texture and missing tile behavior', () => {
  const flat = new Uint8Array(48 * 48 * 4)
  for (let i = 0; i < 48 * 48; i++) flat.set(pixel(90, 90, 90), i * 4)
  const smooth = measureImage({ width: 48, height: 48, data: flat })
  assert.equal(smooth.samples.tiles, 1)
  assert.equal(smooth.hf50, 0)
  assert.equal(smooth.flat, 100)
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++)
      flat.set(
        pixel(...(((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]) as [number, number, number])),
        (y * 48 + x) * 4,
      )
  const sharp = measureImage({ width: 48, height: 48, data: flat })
  assert.ok(sharp.hf50! > 100)
  assert.equal(sharp.flat, 0)
})
test('decodes RGB and RGBA, rejects corruption and unsupported input', () => {
  assert.deepEqual([...decodePng(png(1, 1, 3, new Uint8Array([4, 5, 6]))).data], [4, 5, 6, 255])
  assert.deepEqual([...decodePng(png(1, 1, 4, pixel(4, 5, 6, 7))).data], [4, 5, 6, 7])
  const bad = png(1, 1, 3, new Uint8Array([4, 5, 6]))
  bad[20] ^= 1
  assert.throws(() => decodePng(bad), /CRC mismatch/)
  assert.throws(() => decodePng(Buffer.from('garbage')), /Not a PNG/)
  assert.throws(() => decodePng(png(1, 1, 3, new Uint8Array([4, 5, 6])).subarray(0, -2)), /Truncated/)
  assert.throws(() => measureImage({ width: 2, height: 1, data: pixel(1, 2, 3) }), /Expected/)
})
test('decodes all five PNG scanline filters including Paeth', () => {
  const width = 3,
    height = 5,
    channels = 3,
    stride = width * channels
  const original = Buffer.from(Array.from({ length: stride * height }, (_, i) => (i * 43 + 17) % 256))
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const encoded = Buffer.alloc(stride + 1)
    encoded[0] = y
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x,
        left = x >= channels ? original[i - channels] : 0,
        up = y ? original[i - stride] : 0,
        corner = y && x >= channels ? original[i - stride - channels] : 0
      let predict = 0
      if (y === 1) predict = left
      if (y === 2) predict = up
      if (y === 3) predict = Math.floor((left + up) / 2)
      if (y === 4) {
        const p = left + up - corner,
          dl = Math.abs(p - left),
          du = Math.abs(p - up),
          dc = Math.abs(p - corner)
        predict = dl <= du && dl <= dc ? left : du <= dc ? up : corner
      }
      encoded[x + 1] = (original[i] - predict + 256) % 256
    }
    rows.push(encoded)
  }
  const h = Buffer.alloc(13)
  h.writeUInt32BE(width, 0)
  h.writeUInt32BE(height, 4)
  h[8] = 8
  h[9] = 2
  const image = decodePng(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', h),
      chunk('IDAT', deflateSync(Buffer.concat(rows))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
  for (let i = 0; i < width * height; i++)
    assert.deepEqual(
      [...image.data.slice(i * 4, i * 4 + 4)],
      [...original.slice(i * 3, i * 3 + 3), 255],
    )
})
test('batch CLI continues on bad files and real PNG reads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'forma-ruler-test-'))
  const good = `${root}/good.png`,
    bad = `${root}/bad.png`
  try {
    await writeFile(good, png(1, 1, 3, new Uint8Array([25, 25, 25])))
    await writeFile(bad, 'invalid')
    assert.equal((await measureFile(good)).p50, 25)
    const p = spawnSync(process.execPath, ['tools/photoreal-ruler.mjs', bad, good], {
      encoding: 'utf8',
    })
    assert.equal(p.status, 1)
    const out = JSON.parse(p.stdout)
    assert.match(out.results[0].error, /Unsupported image/)
    assert.equal(out.results[1].metrics.p50, 25)
    if (process.platform === 'darwin') {
      const jpg = `${root}/good.jpg`
      execFileSync('sips', ['-s', 'format', 'jpeg', good, '--out', jpg])
      assert.ok(Math.abs((await measureFile(jpg)).p50! - 25) < 3)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test('large images are area-reduced to a long edge of 960', () => {
  const data = new Uint8Array(1920 * 4)
  for (let x = 0; x < 1920; x++)
    data.set(pixel(x % 2 ? 255 : 0, x % 2 ? 255 : 0, x % 2 ? 255 : 0), x * 4)
  const m = measureImage({ width: 1920, height: 1, data })
  assert.equal(m.width, 960)
  assert.equal(m.height, 1)
  assert.equal(m.p50, 127.5)
  assert.equal(m.over, 0)
})
