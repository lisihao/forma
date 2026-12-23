import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

function mutateGlb(change) {
  const source = readFileSync(resolve('public/objects/forma-console-v1.glb'))
  const jsonLength = source.readUInt32LE(12),
    doc = JSON.parse(
      source
        .subarray(20, 20 + jsonLength)
        .toString('utf8')
        .trim(),
    )
  change(doc)
  const bytes = Buffer.from(JSON.stringify(doc)),
    padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4, 0x20)
  bytes.copy(padded)
  const bin = source.subarray(20 + jsonLength),
    result = Buffer.alloc(20 + padded.length + bin.length)
  source.copy(result, 0, 0, 20)
  result.writeUInt32LE(result.length, 8)
  result.writeUInt32LE(padded.length, 12)
  padded.copy(result, 20)
  bin.copy(result, 20 + padded.length)
  return result
}
const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (base.hostname !== '127.0.0.1' || base.protocol !== 'http:' || base.username || base.password)
  throw Error('只支持本机应用')
const cases = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, cpu: false },
  { name: 'mobile', viewport: { width: 390, height: 844 }, cpu: false },
  { name: 'cpu', viewport: { width: 900, height: 700 }, cpu: true },
]
for (const item of cases) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: item.cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [],
  })
  const page = await browser.newPage({
    viewport: item.viewport,
    isMobile: item.name === 'mobile',
    hasTouch: item.name === 'mobile',
    deviceScaleFactor: 1,
  })
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.glb') await new Promise((r) => setTimeout(r, 600))
      return read.call(this)
    }
    const digest = SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest = async function (...args) {
      if (window.__delayDigest) await new Promise((r) => setTimeout(r, 600))
      return digest.apply(this, args)
    }
  })
  const errors = [],
    external = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (new URL(request.url()).hostname !== '127.0.0.1') external.push(request.url())
  })
  await page.goto(new URL('objects.html' + (item.cpu ? '?backend=cpu' : ''), base).href)
  await page.waitForFunction(() => document.querySelector('#version')?.textContent?.includes('版本 1'))
  await page.screenshot({ path: `/tmp/forma-objects-${item.name}.png`, fullPage: true })
  assert.equal(await page.locator('#total').innerText(), '¥2,598')
  assert.equal(await page.locator('#backend').innerText(), item.cpu ? '软件渲染' : '图形加速')
  assert.deepEqual(await page.locator('#instances span:visible').allTextContents(), ['甲', '乙'])
  if (item.name === 'mobile') {
    const sizes = await page
      .locator('.history button,.stage-tools button')
      .evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height]))
    assert.equal(sizes.length, 7)
    assert.ok(sizes.every(([w, h]) => w >= 44 && h >= 44))
  }
  if (item.name === 'desktop') {
    await page.mouse.click(467, 341)
    assert.match(await page.locator('#selected').innerText(), /甲 · 左音箱/)
    await page.mouse.move(467, 341)
    await page.mouse.down()
    await page.mouse.move(410, 499, { steps: 8 })
    await page.mouse.up()
    assert.match(await page.locator('#binding').innerText(), /属于甲，放在地面/)
    await page.locator('#undo').click()
  }
  await page.locator('#transfer').click()
  assert.match(await page.locator('#status').innerText(), /请先移开乙的左音箱/)
  await page.locator('#clearSlot').click()
  assert.match(await page.locator('#binding').innerText(), /属于乙，放在地面/)
  await page.locator('#transfer').click()
  assert.match(await page.locator('#binding').innerText(), /属于甲，由乙承托/)
  assert.equal(await page.locator('#total').innerText(), '¥2,598')
  const beforeMove = await page.locator('#tag').boundingBox()
  await page.locator('#moveHost').click()
  const afterMove = await page.locator('#tag').boundingBox()
  assert.ok(
    beforeMove && afterMove && Math.abs(afterMove.x - beforeMove.x) > 1,
    'attached part follows host',
  )
  assert.match(await page.locator('#status').innerText(), /随之移动/)
  await page.locator('#previewVersion').click()
  await page.locator('#preview').waitFor({ state: 'visible' })
  assert.match(await page.locator('#binding').innerText(), /属于甲，由乙承托/)
  await page.locator('#reject').click()
  assert.match(await page.locator('#version').innerText(), /版本 1/)
  await page.locator('#previewVersion').click()
  await page.locator('#accept').click()
  assert.match(await page.locator('#version').innerText(), /版本 2/)
  assert.match(await page.locator('#binding').innerText(), /属于甲，由乙承托/)
  await page.locator('#undo').click()
  assert.match(await page.locator('#version').innerText(), /版本 1/)
  await page.locator('#redo').click()
  assert.match(await page.locator('#version').innerText(), /版本 2/)
  await page.locator('#top').click()
  await page.locator('#plus').click()
  await page.locator('#orbit').click()
  if (item.name === 'desktop') {
    const missing = mutateGlb((doc) => {
      delete doc.nodes.find((n) => n.extras?.formaId)?.extras.formaId
    })
    await page
      .locator('#file')
      .setInputFiles({ name: 'missing-id.glb', mimeType: 'model/gltf-binary', buffer: missing })
    await page.waitForFunction(() => document.querySelector('#fileName')?.textContent === '读取失败')
    assert.match(await page.locator('#feedback').innerText(), /缺少唯一稳定身份/)
    assert.equal(await page.locator('#updateFile').isDisabled(), true)
    assert.match(await page.locator('#version').innerText(), /版本 2/)
    const different = mutateGlb((doc) => {
      const node = doc.nodes.find((n) => n.extras?.formaId === 'speaker-left')
      node.translation = [0.03, 0, 0]
    })
    await page
      .locator('#file')
      .setInputFiles({ name: 'changed.glb', mimeType: 'model/gltf-binary', buffer: different })
    await page.waitForFunction(() =>
      document.querySelector('#fileName')?.textContent?.includes('changed.glb'),
    )
    await page.locator('#updateFile').click()
    await page.waitForFunction(() =>
      document.querySelector('#feedback')?.textContent?.includes('无法预演'),
    )
    assert.match(await page.locator('#feedback').innerText(), /不兼容/)
    assert.match(await page.locator('#version').innerText(), /版本 2/)
  }
  await page.locator('#file').setInputFiles(resolve('public/objects/forma-console-v1.glb'))
  await page.waitForFunction(() => document.querySelector('#fileName')?.textContent?.includes('已读取'))
  await page.locator('#updateFile').click()
  await page.locator('#preview').waitFor({ state: 'visible' })
  await page.locator('#reject').click()
  const noIds = mutateGlb((doc) => {
    for (const node of doc.nodes)
      if (node.extras) {
        delete node.extras.formaId
        delete node.extras.formaRole
      }
  })
  await page
    .locator('#file')
    .setInputFiles({ name: 'unidentified.glb', mimeType: 'model/gltf-binary', buffer: noIds })
  await page.locator('#newFileOnly').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#updateFile').isDisabled(), true)
  assert.equal(await page.locator('#newFile').isDisabled(), true)
  // A later file selection wins over the pending local read, even with the same input control.
  await page
    .locator('#file')
    .setInputFiles({ name: 'slow.glb', mimeType: 'model/gltf-binary', buffer: noIds })
  await page.locator('#file').setInputFiles(resolve('public/objects/forma-console-v1.glb'))
  await page.waitForFunction(() =>
    document.querySelector('#fileName')?.textContent?.includes('forma-console-v1.glb'),
  )
  await page.waitForTimeout(700)
  assert.equal(await page.locator('#newFileOnly').isVisible(), false)
  assert.equal(await page.locator('#updateFile').isEnabled(), true)
  // A file-only creation in flight must not replace a later selected file or the scene.
  await page
    .locator('#file')
    .setInputFiles({ name: 'unidentified.glb', mimeType: 'model/gltf-binary', buffer: noIds })
  await page.locator('#newFileOnly').waitFor({ state: 'visible' })
  await page.evaluate(() => {
    window.__delayDigest = true
  })
  await page.locator('#newFileOnly').click()
  await page.evaluate(() => {
    window.__delayDigest = false
  })
  await page.locator('#file').setInputFiles(resolve('public/objects/forma-console-v1.glb'))
  await page.waitForFunction(() =>
    document.querySelector('#fileName')?.textContent?.includes('forma-console-v1.glb'),
  )
  await page.waitForTimeout(700)
  assert.equal(await page.locator('#assetName').innerText(), '唱机组合')
  assert.equal(await page.locator('#newFileOnly').isVisible(), false)
  // Explicit consent creates an isolated scene, and authored files cannot update it.
  await page
    .locator('#file')
    .setInputFiles({ name: 'unidentified.glb', mimeType: 'model/gltf-binary', buffer: noIds })
  await page.locator('#newFileOnly').waitFor({ state: 'visible' })
  await page.locator('#showImport').click()
  assert.equal(await page.locator('#file').evaluate((f) => document.activeElement === f), true)
  await page.locator('#amount').fill('')
  await page.locator('#newFileOnly').click()
  assert.match(await page.locator('#status').innerText(), /有效的单价/)
  assert.equal(await page.locator('#assetName').innerText(), '唱机组合')
  await page.locator('#amount').fill('21')
  await page.locator('#newFileOnly').click()
  await page.waitForFunction(() => document.querySelector('#assetName')?.textContent === '本地资产')
  assert.equal(await page.locator('#total').innerText(), '¥21')
  assert.equal(await page.locator('#instances span').count(), 0)
  await page.locator('#file').setInputFiles(resolve('public/objects/forma-console-v1.glb'))
  await page.waitForFunction(() =>
    document.querySelector('#fileName')?.textContent?.includes('forma-console-v1.glb'),
  )
  assert.equal(await page.locator('#updateFile').isDisabled(), true)
  assert.match(await page.locator('#feedback').innerText(), /不支持版本更新/)
  await page.locator('#amount').fill('42')
  await page.locator('#newFile').click()
  assert.equal(await page.locator('#total').innerText(), '¥42')
  assert.equal(await page.locator('#assetName').innerText(), '本地资产')
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log(
    `${item.name}: assembly, revision, history, local file, camera, ${item.cpu ? 'CPU' : 'GPU'} passed`,
  )
  await browser.close()
}
