import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const assets = [
  {
    name: 'oak',
    source: 'public/places/wood.jpg',
    sourceHash: '377fa07523a1d2a52fb4a3b099eba0e81a6167038210cdd9791c07a0f1d39497',
    sourceDimensions: [2048, 2048],
    widthLimit: 1536,
    dimensions: [1536, 1536],
    format: 'VP8 ',
    bytes: 918582,
    hash: 'fb067e8ce1d3f86827684090a22c752a10d08eeed18ee1f5540e878c6d46f55b',
  },
  {
    name: 'view',
    source: 'public/places/grove.jpg',
    sourceHash: '96c641a18238c06c5e2fce19f8ec976c65304cd13368015b6c0b8ebab78c703a',
    sourceDimensions: [8192, 4096],
    widthLimit: 3072,
    dimensions: [3072, 1536],
    format: 'VP8L',
    bytes: 4401578,
    hash: '0c839eabff758aa3f8e8ad246ded29b0b009a00f0000b6634b21ebe0a405bc3b',
  },
  {
    name: 'art',
    source: 'public/lab/wheat.jpg',
    sourceHash: 'e1efd8d461fc08d8937945ddfabd9a51e8e0bdc60b101bb2552db620f092d580',
    sourceDimensions: [1600, 1273],
    widthLimit: 1024,
    dimensions: [1024, 815],
    format: 'VP8 ',
    bytes: 457284,
    hash: '62ee5cbda385dedcc1de0f76b53fe3b4cce78ac5543fbf56869b0fc0d94be1e2',
  },
]
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** Read the JPEG frame header without installing an image-processing package. */
function jpegDimensions(bytes: Buffer) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8)
  let offset = 2
  while (offset < bytes.length) {
    assert.equal(bytes[offset++], 0xff)
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    const size = bytes.readUInt16BE(offset)
    assert.ok(size >= 2 && offset + size <= bytes.length)
    if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker))
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)]
    offset += size
  }
  throw Error('JPEG has no supported frame header')
}

/** The project outputs single-frame WebP files with one image chunk. */
function webpDimensions(bytes: Buffer) {
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.subarray(8, 12).toString(), 'WEBP')
  const kind = bytes.subarray(12, 16).toString()
  const length = bytes.readUInt32LE(16)
  assert.equal(20 + length + (length % 2), bytes.length)
  if (kind === 'VP8 ') {
    assert.deepEqual(bytes.subarray(23, 26), Buffer.from([0x9d, 0x01, 0x2a]))
    return { kind, width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
  }
  assert.equal(kind, 'VP8L')
  assert.equal(bytes[20], 0x2f)
  const packed = bytes.readUInt32LE(21)
  return { kind, width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
}

test('pinned inputs and WebP copies keep the intended dimensions and documented bytes', () => {
  let originalBytes = 0,
    webpBytes = 0
  for (const asset of assets) {
    const original = readFileSync(asset.source)
    const converted = readFileSync('public/room-textures/' + asset.name + '.webp')
    assert.equal(hash(original), asset.sourceHash)
    assert.deepEqual(jpegDimensions(original), asset.sourceDimensions)
    assert.equal(hash(converted), asset.hash)
    assert.equal(converted.length, asset.bytes)
    const frame = webpDimensions(converted)
    assert.equal(frame.kind, asset.format)
    assert.deepEqual([frame.width, frame.height], asset.dimensions)
    assert.equal(frame.width, Math.min(asset.sourceDimensions[0], asset.widthLimit))
    assert.equal(
      frame.height,
      Math.round((asset.sourceDimensions[1] * frame.width) / asset.sourceDimensions[0]),
    )
    assert.ok(converted.length < original.length)
    originalBytes += original.length
    webpBytes += converted.length
  }
  assert.equal(originalBytes, 16_446_160)
  assert.equal(webpBytes, 5_777_444)
  assert.ok(webpBytes / originalBytes < 0.36)
})

test('published provenance identifies all source and output digests and dimensions', () => {
  const documentation = readFileSync('docs/room-textures.md', 'utf8')
  for (const asset of assets) {
    assert.ok(documentation.includes(asset.source))
    assert.ok(documentation.includes(asset.sourceHash))
    assert.ok(documentation.includes(asset.hash))
    assert.ok(documentation.includes(asset.dimensions.join(' × ')))
    assert.ok(documentation.includes(asset.bytes.toLocaleString('en-US')))
  }
})

test('generator refuses existing output before needing external encoders', () => {
  const output = mkdtempSync(join(tmpdir(), 'forma-existing-textures-'))
  const sentinel = join(output, 'untouched')
  writeFileSync(sentinel, 'unchanged')
  try {
    const result = spawnSync(process.execPath, ['tools/prepare-room-textures.mjs', '--out', output], {
      encoding: 'utf8',
      env: { ...process.env, PATH: '' },
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Output already exists/)
    assert.equal(result.stdout, '')
    assert.equal(readFileSync(sentinel, 'utf8'), 'unchanged')
    const help = execFileSync(process.execPath, ['tools/prepare-room-textures.mjs', '--help'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: '' },
    })
    assert.match(help, /NEW_DIRECTORY/)
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
})
