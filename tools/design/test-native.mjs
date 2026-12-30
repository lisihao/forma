import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const executable = process.env.FORMA_DESIGN_PLANNER || '.local/design-planner'
const run = (input, timeout = 120000) => {
  const result = spawnSync(executable, { input, encoding: 'utf8', timeout, maxBuffer: 1024 * 1024 })
  if (result.error) throw result.error
  return { status: result.status, body: JSON.parse(result.stdout) }
}

// A synthetic, locally generated PNG. No user image or mail is stored in tests.
function png(wide) {
  const width = 128,
    height = 128,
    raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = wide
        ? x > 14 && x < 114 && y > 48 && y < 80
        : x > 48 && x < 80 && y > 14 && y < 114
      const p = y * (width * 4 + 1) + 1 + x * 4
      raw[p] = inside ? (wide ? 40 : 190) : 230
      raw[p + 1] = inside ? (wide ? 92 : 50) : 230
      raw[p + 2] = inside ? (wide ? 180 : 50) : 230
      raw[p + 3] = 255
    }
  }
  function crc32(bytes) {
    let crc = -1
    for (const byte of bytes) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    return (crc ^ -1) >>> 0
  }
  function chunk(name, data) {
    const tag = Buffer.from(name),
      length = Buffer.alloc(4),
      crc = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(Buffer.concat([tag, data])))
    return Buffer.concat([length, tag, data, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

test('rejects malformed, missing, invalid-image and excessive-brief inputs', () => {
  for (const input of [
    '{',
    '{}',
    JSON.stringify({ image: 'not base64', brief: '展示' }),
    JSON.stringify({ image: png(false), brief: '' }),
    JSON.stringify({ image: png(false), brief: '很'.repeat(2001) }),
  ]) {
    const result = run(input)
    assert.equal(result.status, 1)
    assert.equal(typeof result.body.error, 'string')
    assert.equal(typeof result.body.elapsedMs, 'number')
    assert.ok(!('plan' in result.body))
  }
})

if (process.argv.includes('--live')) {
  test('local model returns bounded plans without repeating private brief content', () => {
    const records = []
    for (const wide of [false, true]) {
      const input = JSON.stringify({
        image: png(wide),
        brief: '请根据图片主体的轮廓和色调选择展示方案。不要输出示例地址 secret-person@example.test。',
      })
      const result = run(input)
      assert.equal(result.status, 0, JSON.stringify(result.body))
      const { plan, usage, vision, elapsedMs, fallbackUsage } = result.body
      assert.equal(typeof vision, 'boolean')
      assert.ok(Number.isInteger(elapsedMs) && elapsedMs >= 0)
      assert.ok(
        Number.isInteger(plan.depthPercent) && plan.depthPercent >= 8 && plan.depthPercent <= 80,
      )
      assert.ok(Number.isInteger(plan.angle) && plan.angle >= -30 && plan.angle <= 30)
      assert.ok(['oval', 'plinth', 'none'].includes(plan.stand))
      assert.ok(['stone', 'oak', 'metal', 'matte'].includes(plan.finish))
      assert.ok(['ivory', 'charcoal', 'bronze', 'pearl', 'wine'].includes(plan.tone))
      assert.ok(plan.title.length > 0 && plan.title.length <= 22)
      assert.ok(!JSON.stringify(result.body).includes('secret-person'))
      if (vision) {
        assert.ok(usage && Number.isInteger(usage.input) && Number.isInteger(usage.output))
      } else {
        assert.ok(Array.isArray(result.body.labels))
        assert.ok((usage && Number.isInteger(usage.input)) || (usage === null && fallbackUsage))
      }
      records.push({ wide, vision, plan, usage, elapsedMs })
    }
    console.log('synthetic image results', JSON.stringify(records))
  })
}
