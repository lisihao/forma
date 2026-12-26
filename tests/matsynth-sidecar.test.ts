import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { runSidecar } from '../tools/sidecar'

const script = resolve('tools/matsynth-sidecar.mjs')
const base = resolve('test-results/matsynth/cli')
async function scratch() {
  await mkdir(base, { recursive: true })
  return mkdtemp(join(base, 'test-'))
}
const request = (payload: unknown, expiresAt = Date.now() + 30000) => ({
  version: 1 as const,
  id: 'test-1',
  operation: 'synth-material',
  expiresAt,
  payload: payload as { material: string; size: number; seed: number },
})
function decode(buf: Buffer) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  let pos = 8,
    width = 0,
    channels = 0,
    color = '',
    end = false
  const idat: Buffer[] = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos),
      name = buf.toString('ascii', pos + 4, pos + 8),
      data = buf.subarray(pos + 8, pos + 8 + len)
    if (name === 'IHDR') {
      width = data.readUInt32BE(0)
      assert.equal(data.readUInt32BE(4), width)
      assert.equal(data[8], 8)
      channels = data[9] === 6 ? 4 : 1
      assert([0, 6].includes(data[9]))
    }
    if (name === 'sRGB') color = 'srgb'
    if (name === 'gAMA') {
      assert.equal(data.readUInt32BE(0), 100000)
      color = 'linear'
    }
    if (name === 'IDAT') idat.push(data)
    if (name === 'IEND') end = true
    pos += len + 12
  }
  assert(end)
  assert.equal(pos, buf.length)
  const raw = inflateSync(Buffer.concat(idat)),
    pixels = Buffer.alloc(width * width * channels)
  for (let y = 0; y < width; y++) {
    assert.equal(raw[y * (width * channels + 1)], 0)
    raw.copy(
      pixels,
      y * width * channels,
      y * (width * channels + 1) + 1,
      (y + 1) * (width * channels + 1),
    )
  }
  return { width, channels, color, pixels }
}
test('CLI produces lossless maps matching the kernel and refuses overwrite', async () => {
  const dir = await scratch()
  try {
    const args = [script, '--material', 'floorboard', '--size', '32', '--seed', '7', '--out', dir]
    const first = spawnSync(process.execPath, args, { encoding: 'utf8' })
    assert.equal(first.status, 0, first.stderr)
    const summary = JSON.parse(first.stdout)
    const { createKernel } = await import('../plugins/material-matsynth/kernel')
    const kernel = await createKernel(
      new Uint8Array(await readFile('public/plugins/material-matsynth/matsynth.wasm')),
    )
    const expected = kernel({ material: 'floorboard', size: 32, seed: 7 })
    for (const name of ['albedo', 'normal', 'roughness', 'height'] as const) {
      const file = await readFile(join(dir, `${name}.png`))
      const image = decode(file)
      assert.equal(image.width, 32)
      assert.equal(image.color, name === 'albedo' ? 'srgb' : 'linear')
      const pixels =
        name === 'albedo' || name === 'normal'
          ? expected[name]
          : Uint8Array.from(
              { length: 32 * 32 },
              (_, i) => expected.surface[i * 2 + (name === 'roughness' ? 1 : 0)],
            )
      assert.deepEqual(image.pixels, Buffer.from(pixels))
      assert.equal(summary.maps[name].sha256, createHash('sha256').update(file).digest('hex'))
    }
    const before = await readFile(join(dir, 'albedo.png'))
    const second = spawnSync(process.execPath, args, { encoding: 'utf8' })
    assert.notEqual(second.status, 0)
    assert.deepEqual(await readFile(join(dir, 'albedo.png')), before)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('S0 transport accepts a request, returns a correlated response, and rejects invalid payloads', async () => {
  const dir = await scratch()
  try {
    const payload = { material: 'floorboard', size: 16, seed: 7 }
    const result = await runSidecar(
      process.execPath,
      [script, '--stdio', '--out', dir],
      request(payload),
    )
    assert.equal(result.status, 'ok')
    await assert.rejects(
      runSidecar(
        process.execPath,
        [script, '--stdio', '--out', dir],
        request({ ...payload, out: '/tmp/escape' }),
      ),
      /invalid/,
    )
    await assert.rejects(
      runSidecar(process.execPath, [script, '--stdio', '--out', dir], request({ ...payload, size: 0 })),
      /invalid/,
    )
    const malformed = spawnSync(process.execPath, [script, '--stdio', '--out', dir], {
      input: JSON.stringify({ ...request(payload), expiresAt: 1 }),
      encoding: 'utf8',
    })
    assert.equal(malformed.status, 0)
    assert.equal(JSON.parse(malformed.stdout).error.code, 'expired')
    const unknown = spawnSync(process.execPath, [script, '--stdio', '--out', dir], {
      input: JSON.stringify({ ...request(payload), extra: true }),
      encoding: 'utf8',
    })
    assert.equal(JSON.parse(unknown.stdout).error.code, 'invalid')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('partial collision preserves existing files and removes files created by this attempt', async () => {
  const dir = await scratch()
  try {
    await writeFile(join(dir, 'normal.png'), 'existing')
    const result = spawnSync(
      process.execPath,
      [script, '--material', 'floorboard', '--size', '16', '--seed', '7', '--out', dir],
      { encoding: 'utf8' },
    )
    assert.notEqual(result.status, 0)
    assert.equal(await readFile(join(dir, 'normal.png'), 'utf8'), 'existing')
    await assert.rejects(readFile(join(dir, 'albedo.png')), { code: 'ENOENT' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('malformed and expired envelopes fail before invoking the kernel', async () => {
  const dir = await scratch()
  try {
    const args = [script, '--stdio', '--out', dir]
    const payload = { material: 'floorboard', size: 16, seed: 7 }
    for (const [input, code] of [
      [{ ...request(payload), expiresAt: 1 }, 'expired'],
      [{ ...request(payload), extra: true }, 'invalid'],
      [{ ...request(payload), operation: 'other' }, 'invalid'],
      [request({ ...payload, size: 0 }), 'invalid'],
      [request({ ...payload, path: '/tmp/escape' }), 'invalid'],
    ] as const) {
      const result = spawnSync(process.execPath, args, {
        input: JSON.stringify(input),
        encoding: 'utf8',
      })
      assert.equal(result.status, 0, result.stderr)
      const response = JSON.parse(result.stdout)
      assert.equal(response.id, 'test-1')
      assert.equal(response.error.code, code)
    }
    const broken = spawnSync(process.execPath, args, { input: '{', encoding: 'utf8' })
    assert.notEqual(broken.status, 0)
    assert.equal(broken.stdout, '')
    const oversized = spawnSync(process.execPath, args, {
      input: 'x'.repeat(1024 * 1024 + 1),
      encoding: 'utf8',
    })
    assert.notEqual(oversized.status, 0)
    assert.match(oversized.stderr, /byte limit/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
