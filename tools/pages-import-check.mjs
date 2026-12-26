/** Image input and an explicit, separate loopback Vision provider. The Pages
 * server itself never handles a POST or supplies any model response. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { waitForHabitat as ready } from './habitat-gpu-check.mjs'

const imageHash = (url) =>
  createHash('sha256')
    .update(Buffer.from(url.split(',')[1], 'base64'))
    .digest('hex')
const state = (page) => page.evaluate(() => window.__habitat)
const sample = (page, index) => page.click('[data-shot-example="' + index + '"]')
const data = {
  title: '逐项核对账单',
  unit: '元',
  budget: 900,
  ledger: [{ name: '相纸', amount: 346.25, category: '材料', included: true }],
  tasks: [{ name: '整理凭证', done: false, urgency: 2, tags: ['财务'] }],
  atmosphere: '暖色室内光',
}
export const mockKey = 'pages-check-ephemeral-credential'
export async function visionServer(origin) {
  const calls = [],
    errors = []
  let reply = 'ok'
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.headers.origin, origin)
      assert.equal(req.url, '/v1/chat/completions')
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization')
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      assert.equal(req.method, 'POST')
      assert.equal(req.headers.authorization, 'Bearer ' + mockKey)
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks))
      assert.equal(body.model, 'mock-vision')
      const image = body.messages
        .find((m) => m.role === 'user')
        .content.find((v) => v.type === 'image_url').image_url.url
      assert.match(image, /^data:image\/png;base64,iVBOR/)
      const mode = reply
      calls.push({
        mode,
        bytes: Buffer.from(image.split(',')[1], 'base64').length,
        sha256: imageHash(image),
      })
      if (mode === 'late') await new Promise((resolve) => setTimeout(resolve, 500))
      const result =
        mode === 'range'
          ? { ...data, budget: 10000000 }
          : mode === 'missing'
            ? { ...data, budget: null }
            : data
      const content = mode === 'json' ? '{' : JSON.stringify(result)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 123, completion_tokens: 45 },
        }),
      )
    } catch (error) {
      errors.push(error.message)
      res.writeHead(400).end()
    }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    calls,
    errors,
    response(mode) {
      reply = mode
    },
    close: () => new Promise((ok) => server.close(ok)),
  }
}

async function adopt(page, before, expected) {
  assert.deepEqual((await state(page)).archive, before.archive, 'review changed the application')
  await page.click('#shape-confirm')
  await ready(page)
  const next = await state(page)
  assert.equal(next.spec.meta.title, expected.title)
  assert.equal(next.facts.spent, expected.spent)
  assert.equal(next.facts.pending, expected.pending)
  assert.equal(next.status, 'idle')
  await page.click('#skin')
  await ready(page)
  const switched = await state(page)
  assert.notEqual(switched.stage.skin, next.stage.skin)
  assert.deepEqual(switched.workspace, next.workspace)
  assert.deepEqual(switched.archive, next.archive)
  await page.click('#undo')
  await ready(page)
  assert.deepEqual(
    (await state(page)).archive,
    before.archive,
    'a single undo must restore the exact archive',
  )
  return {
    ...expected,
    skin: next.stage.skin,
    camera: next.stage.metrics.camera,
    switchBytes: switched.integrity,
  }
}

export async function selectImage(p, mime, color, drop = false) {
  // Deliberately send a PNG with no MIME metadata. File names are not OCR results.
  const uri = await p.evaluate(
    ({ mime, color }) => {
      const c = document.createElement('canvas')
      c.width = 96
      c.height = 48
      const ctx = c.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, c.width, c.height)
      return c.toDataURL(mime)
    },
    { mime, color },
  )
  const name = '自选.' + mime.split('/')[1]
  if (drop)
    await p.evaluate(
      ({ name, uri }) => {
        const dt = new DataTransfer()
        dt.items.add(new File([Uint8Array.from(atob(uri.split(',')[1]), (x) => x.charCodeAt(0))], name))
        // A modal dialog makes the scene behind it inert. Exercise the
        // visible drop surface both from the scene and within an open review.
        const target = document.querySelector('#sheet[open] #panel') ?? document.querySelector('#scene')
        const accepted = !target.dispatchEvent(
          new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
        )
        if (!accepted) throw Error('The selected drop surface did not claim the file')
      },
      { name, uri },
    )
  else
    await p
      .locator('[data-shot-file]')
      .setInputFiles({ name, mimeType: mime, buffer: Buffer.from(uri.split(',')[1], 'base64') })
  await p.waitForFunction(
    (name) => document.querySelector('[data-shot-source]')?.textContent === name,
    name,
  )
  assert.match(await p.innerText('[data-shot-notice]'), /仅提取画面氛围，请补填或配置视觉模型抽取文字/)
  assert.equal(await p.locator('[data-shot-row]').count(), 0)
  assert.equal(await p.isDisabled('#shape-confirm'), true)
  return {
    mime,
    sha256: imageHash(uri),
    pixels: await p.innerText('[data-shot-mood]'),
    skin: await p.inputValue('[data-shot-skin]'),
    camera: await p.inputValue('[data-shot-camera]'),
  }
}
export async function reviewImages(page, mock, capture) {
  const calls = mock.calls.length
  const before = await state(page),
    receipts = {}
  const open = async () => {
    await page.click('#shape-open')
    await page.click('[data-importer=screenshot]')
  }
  await open()
  assert.equal(await page.locator('[data-shot-example]').count(), 2)
  for (const button of await page.locator('[data-shot-example]').all())
    assert.ok(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1))
  await sample(page, 0)
  await page.waitForSelector('#shape-confirm:enabled')
  assert.match(await page.innerText('[data-shot-notice]'), /参考结构|作者提供/)
  assert.match(await page.innerText('[data-shot-summary]'), /1280/)
  assert.ok(await page.locator('#sheet').evaluate((s) => s.scrollWidth <= s.clientWidth + 1))
  await capture(page, 'screenshot-import')
  receipts.bill = await adopt(page, before, { title: '个人消费账单', spent: 1280, pending: 0 })
  await open()
  await sample(page, 1)
  await page.waitForSelector('#shape-confirm:enabled')
  assert.equal(await page.inputValue('[data-shot-skin]'), 'night-atelier')
  receipts.tasks = await adopt(page, before, { title: '团队任务看板', spent: 0, pending: 3 })
  const warm = await selectImage(page, 'image/png', '#d79e64', true)
  const cold = await selectImage(page, 'image/jpeg', '#a5c7f4')
  const dark = await selectImage(page, 'image/webp', '#152331')
  assert.equal(warm.skin, 'jiangnan-study')
  assert.equal(cold.skin, 'modern-studio')
  assert.equal(dark.skin, 'night-atelier')
  assert.equal(dark.camera, 'cinema')
  receipts.images = [warm, cold, dark]
  await page.fill('[data-shot-title]', '手动核对')
  await page.fill('[data-shot-budget]', '6')
  await page.click('[data-shot-add=tasks]')
  await page.fill('[data-shot-row=tasks] [data-field=name]', '手动录入的任务')
  receipts.manual = await adopt(page, before, { title: '手动核对', spent: 0, pending: 1 })
  assert.equal(mock.calls.length, calls)

  await open()
  await sample(page, 0)
  await page.waitForSelector('#shape-confirm:enabled')
  await page.click('.shot-vision summary')
  await page.fill('[data-shot-url]', mock.url)
  await page.fill('[data-shot-model]', 'mock-vision')
  await page.fill('[data-shot-key]', mockKey)
  assert.equal(mock.calls.length, calls)
  for (const mode of ['json', 'range', 'missing']) {
    mock.response(mode)
    await page.click('[data-shot-vision]')
    await page.waitForFunction(() => !document.querySelector('[data-shot-vision]').disabled)
    if (mode === 'missing') assert.equal(await page.inputValue('[data-shot-budget]'), '')
    else assert.match(await page.innerText('[data-shot-status]'), /提取失败/)
    assert.ok(await page.isDisabled('#shape-confirm'))
    assert.deepEqual((await state(page)).archive, before.archive)
  }
  // Exercise on-demand FileReader encoding on a user selection, in addition
  // to the bundled PNG used for the server's negative cases.
  const chosen = await selectImage(page, 'image/png', '#e8a97e')
  assert.equal(chosen.camera, 'handheld-real')
  mock.response('late')
  const response = page.waitForResponse(
    (r) => r.url() === mock.url + '/chat/completions' && r.request().method() === 'POST',
  )
  await page.click('[data-shot-vision]')
  await page.locator('[data-shot-vision]').evaluate((b) => b.click())
  assert.ok(await page.isDisabled('[data-shot-vision]'))
  await response
  assert.equal(mock.calls.length, calls + 4, 'duplicate Vision submission')
  assert.equal(mock.calls.at(-1).sha256, chosen.sha256, 'chose a new image but sent the previous one')
  await page.waitForSelector('#shape-confirm:enabled')
  assert.match(await page.innerText('[data-shot-usage]'), /123.*45/)
  assert.match(await page.innerText('[data-shot-notice]'), /视觉模型.*暖色室内光/)
  if (await page.locator('.shot-editor:not([open]) summary').count())
    await page.click('.shot-editor summary')
  await page.fill('[data-shot-row=ledger] [data-field=amount]', '346.75')
  receipts.mock = await adopt(page, before, { title: data.title, spent: 346.75, pending: 1 })

  // The late HTTP reply belongs to the first image only.
  await open()
  await sample(page, 0)
  await page.waitForSelector('#shape-confirm:enabled')
  await page.click('.shot-vision summary')
  await page.fill('[data-shot-url]', mock.url)
  await page.fill('[data-shot-model]', 'mock-vision')
  await page.fill('[data-shot-key]', mockKey)
  await page.click('[data-shot-vision]')
  await page.waitForFunction(() => document.querySelector('[data-shot-vision]').disabled)
  for (let i = 0; i < 40 && mock.calls.length < calls + 5; i++) await page.waitForTimeout(25)
  assert.equal(mock.calls.length, calls + 5)
  await sample(page, 1)
  await page.waitForSelector('#shape-confirm:enabled')
  await page.waitForTimeout(600)
  assert.equal(await page.inputValue('[data-shot-title]'), '团队任务看板')
  await page
    .locator('[data-shot-file]')
    .setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('damaged') })
  await page.waitForFunction(() =>
    document.querySelector('#shape-error').textContent.includes('读取图片失败'),
  )
  assert.ok(await page.isDisabled('#shape-confirm'))
  await page.click('#close')
  assert.deepEqual((await state(page)).archive, before.archive)
  assert.deepEqual(mock.errors, [])
  receipts.visionRequests = mock.calls.slice(calls)
  receipts.staleReplyDiscarded = true
  return receipts
}
