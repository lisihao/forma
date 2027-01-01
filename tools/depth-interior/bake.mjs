// Rebuild the original public catalogue using the actual Forma WebGL2 baker.
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const origin = process.env.FORMA_DEV_ORIGIN || 'http://127.0.0.1:5567'
const pt = process.argv.includes('--lumen-pt')
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const page = await browser.newPage({ viewport: { width: 1120, height: 760 } })
const out = pt ? 'test-results/room-pt' : 'public/plugins/material-depth-interior'
await mkdir(out, { recursive: true })
const hashes = {}
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 500))
})
page.on('pageerror', (e) => errors.push(e.message))
try {
  await page.routeWebSocket('**/*', (ws) => ws.onMessage(() => {}))
  await page.goto(origin + '/habitat.html#seaside-residence', { waitUntil: 'domcontentloaded' })
  await page.exposeFunction('writePack', async (id, data, hash) => {
    if (!/^[a-z][a-z0-9-]{0,55}$/.test(id)) throw Error('invalid id')
    const bytes = Buffer.from(data, 'base64')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    await writeFile(resolve(out, id + '.fdi'), bytes)
    hashes[id] = hash
  })
  const receipts = await page.evaluate(async (pt) => {
    const { ensureCatalog } = await import('/src/plugins/activation.ts')
    const { bakeRoom } = await import('/plugins/material-depth-interior/bake.ts')
    await ensureCatalog(['widgets:assembly'])
    const { rooms, furnishRoom } = await import('/plugins/material-depth-interior/catalogue-room.ts')
    const { publicRooms } = await import('/plugins/material-depth-interior/catalog.ts')
    const { openRoom } = await import('/plugins/material-depth-interior/archive.ts')
    const receipts = []
    for (const asset of publicRooms) {
      const packId = asset.uri.split('://')[1]
      const {
        bytes,
        sha256,
        meta,
        elapsedMs,
        receipts: frames,
      } = await bakeRoom(
        {
          title: asset.title,
          tags: asset.tags,
          packId,
          roomSceneIr: furnishRoom(asset.title, rooms[packId]),
          windowSize: [6, 3.2],
          depthMeters: 4.9,
          quality: pt ? 'lumen-pt' : 'fast',
        },
        new AbortController().signal,
      )
      await openRoom(bytes, asset.uri)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 16384)
        binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
      await window.writePack(packId, btoa(binary), sha256)
      receipts.push({ packId, bytes: bytes.length, sha256, segments: meta.segments, elapsedMs, frames })
      if (pt) break
    }
    return receipts
  }, pt)
  console.log(JSON.stringify(receipts))
  assert.deepEqual(errors, [])
  if (!pt)
    await writeFile(
      'plugins/material-depth-interior/public-checksums.ts',
      '// Rebuild with tools/depth-interior/bake.mjs\nexport const publicChecksums: Record<string,string> = ' +
        JSON.stringify(hashes, null, 2) +
        '\n',
    )
  else await writeFile(out + '/receipts.json', JSON.stringify(receipts, null, 2))
} finally {
  if (errors.length) console.log(errors)
  await browser.close()
}
