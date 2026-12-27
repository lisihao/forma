// One production journey. Only the OpenAI-compatible response is scripted.
// No real model credentials, provider requests or synthetic usage figures.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { waitForHabitat as ready } from './habitat-gpu-check.mjs'

const out = resolve('test-results/world-ir')
const demo = resolve('deliverables/Habitat-World-IR')
await mkdir(out, { recursive: true })
await mkdir(demo, { recursive: true })
const sample = JSON.parse(await readFile('examples/habitat/midnight-cafe.world.json', 'utf8'))
const credential = randomUUID()
const base = await mkdtemp(join(tmpdir(), 'forma-world-'))
const stats = { requests: 0, offlineHTTP: 0, errors: [] }
const mock = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const { model, messages } = JSON.parse(body)
  if (
    req.url !== '/v1/chat/completions' ||
    req.headers.authorization !== 'Bearer ' + credential ||
    body.includes(credential) ||
    model !== 'scripted-response' ||
    !messages[1].content.includes('海边咖啡馆')
  ) {
    res.writeHead(400)
    return res.end()
  }
  stats.requests++
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(sample) } }] }))
})
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
const endpoint = 'http://127.0.0.1:' + (await listen(mock)) + '/v1'
const free = createServer()
const port = await listen(free)
await new Promise((done) => free.close(done))
await mkdir(join(base, '.forma'))
await writeFile(
  join(base, '.forma/models.json'),
  JSON.stringify({
    providers: {
      loopback: {
        title: '回环模拟（脚本响应）',
        baseUrl: endpoint,
        model: 'scripted-response',
        apiKey: credential,
      },
    },
  }),
  { mode: 0o600 },
)
const server = spawn(process.execPath, ['tools/serve.mjs'], {
  env: {
    HOME: base,
    PATH: join(homedir(), '.local/bin') + ':' + process.env.PATH,
    FORMA_PORT: String(port),
    FORMA_SCULTA: join(homedir(), '.forma/bin/sculta'),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
const shot = async (p, name) => {
  await p.mouse.move(0, 0)
  await ready(p)
  const png = await p.screenshot({ animations: 'disabled' })
  const bytes = execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '94', '-o', '-', '--', '-'], {
    input: png,
    maxBuffer: 32 * 1024 * 1024,
  })
  await writeFile(join(out, name + '.webp'), bytes)
  console.log(name, bytes.length)
}
async function visit(url, offline = false) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1560, height: 1000 },
    deviceScaleFactor: 1.5,
    offline,
  })
  const p = await context.newPage()
  p.on('request', (r) => {
    if (offline && /^https?:/.test(r.url())) stats.offlineHTTP++
  })
  p.on('pageerror', (e) => stats.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') stats.errors.push(m.text().slice(0, 250))
  })
  await p.goto(url + '?diagnostics')
  await ready(p)
  return p
}
async function read(p) {
  await ready(p)
  return p.evaluate(() => {
    const { spec, stage, archive, workspace, facts, line, environment, pluginErrors, revision } =
      window.__habitat
    return {
      meta: spec.meta,
      actor: spec.character.actor,
      ids: spec.widgets?.map((w) => w.id),
      revision,
      archive: JSON.stringify({ archive, workspace }),
      facts,
      line,
      environment,
      pluginErrors,
      skin: stage.skin,
      lens: stage.metrics.camera,
      ae: stage.metrics.ae,
      coords: stage.coords,
      lighting: stage.lighting,
      kettle: stage.widgets.kettle,
      beacon: stage.widgets.beacon,
      minutes: spec.widgets?.find((w) => w.id === 'focus')?.config.minutes,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
    }
  })
}
async function live(p) {
  await p.waitForFunction(() =>
    ['kettle', 'beacon'].every((id) => {
      const w = window.__habitat?.stage?.widgets[id]
      return w?.phase === 'ready' && w.meshes && w.meshes === w.finished
    }),
  )
  const s = await read(p)
  assert.equal(s.gl, 0)
  assert.deepEqual(s.pluginErrors, [])
  assert.equal(s.lens, 'cinema')
  assert.equal(s.actor, 'lin')
  assert.deepEqual(s.ids, ['beacon', 'kettle', 'focus'])
  for (const id of s.ids) assert.ok(s.coords['widget/' + id]?.visible, id)
  assert.ok(!s.archive.includes(credential) && !s.archive.includes(endpoint))
  return s
}
async function click(p, key) {
  const before = await read(p)
  const at = before.coords[key]
  assert.ok(at?.visible, key)
  const box = await p.locator('#scene').boundingBox()
  await p.mouse.click(box.x + at.x, box.y + at.y)
  const after = await live(p)
  assert.equal(after.revision, before.revision + 1, '3D click ' + key)
  return after
}
async function compile(p, button, route) {
  const reply = p.waitForResponse((r) => r.url().endsWith('/api/forma/world/' + route))
  await p.click(button)
  const r = await reply
  const result = await r.json()
  assert.ok(r.ok(), result.error)
  assert.ok(!JSON.stringify(result).includes(credential))
  await p.waitForFunction(() =>
    ['review', 'error'].includes(document.querySelector('.world-builder')?.dataset.phase),
  )
  assert.equal(
    await p.getAttribute('.world-builder', 'data-phase'),
    'review',
    await p.innerText('#world-status'),
  )
  assert.equal(await p.locator('.world-object').count(), 3)
  return result
}
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('服务提前结束')
    }),
  ])
  browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  console.log('Chrome', browser.version())
  const p = await visit('http://127.0.0.1:' + port + '/habitat.html')
  const presets = p.waitForResponse((r) => r.url().endsWith('/world/providers'))
  await p.click('#world-open')
  const providers = await (await presets).json()
  assert.ok(!JSON.stringify(providers).includes(credential))
  await p.waitForSelector('#world-provider:enabled')
  for (const [id, url] of Object.entries({
    codex: 'https://api.openai.com/v1',
    neon: 'https://generativelanguage.googleapis.com/v1beta/openai',
    ds: 'https://api.deepseek.com/v1',
    local: 'http://127.0.0.1:11434/v1',
    loopback: endpoint,
  })) {
    await p.selectOption('#world-provider', id)
    assert.equal(await p.inputValue('#world-url'), url)
    assert.equal(await p.inputValue('#world-key'), '')
  }
  console.log('presets OK; codex CLI detected', providers.find((p) => p.id === 'codex').cliAvailable)
  await p.getByRole('button', { name: '海边咖啡馆', exact: true }).click()
  const result = await compile(p, '#world-generate', 'generate')
  assert.equal(result.receipt.ai.provider, 'loopback')
  assert.equal(result.receipt.ai.calls[0].usage, null)
  assert.equal(stats.requests, 1)
  assert.deepEqual(result.receipt.reused, [])
  const ir = JSON.parse(await p.inputValue('#world-ir'))
  assert.equal(ir.version, 'forma.world.v1')
  await shot(p, 'blueprint')
  await p.click('#world-enter')
  const night = await live(p)
  assert.equal(night.skin, 'night-atelier')
  assert.equal(night.facts.spent, 860)
  assert.deepEqual(night.beacon.litParts, ['lens'])
  assert.ok(night.kettle.tilt < 0 && night.kettle.lift > 0.1)
  assert.notEqual(night.beacon.digest, night.kettle.digest)
  await shot(p, 'night')
  console.log('mounted', night.beacon, night.kettle, night.lens, night.ae)
  assert.notEqual((await click(p, 'widget/kettle')).kettle.yaw, night.kettle.yaw)
  assert.ok((await click(p, 'widget/beacon')).beacon.lift > 0.09)
  assert.equal((await click(p, 'widget/focus')).minutes, 45)
  const calm = await click(p, 'entry/salt')
  assert.equal(calm.facts.spent, 700)
  assert.equal(calm.beacon.glow, '000000')
  assert.equal(calm.environment.weather, 1)
  assert.notEqual(calm.line, night.line)
  const done = await click(p, 'task/blend')
  assert.equal(done.kettle.tilt, 0)
  assert.equal(done.kettle.lift, 0)
  assert.equal(done.environment.fruitCount, 5)
  console.log('clicks and laws OK')
  const origin = await click(p, 'entry/salt')
  await p.click('#world-open')
  const edit = JSON.parse(await p.inputValue('#world-ir'))
  edit.world.skin = 'jiangnan-study'
  edit.objects.find((o) => o.id === 'kettle').materials.find((m) => m.part === 'body').tint = 'copper'
  edit.objects.find((o) => o.id === 'beacon').rule.color = 'mint'
  await p.fill('#world-ir', JSON.stringify(edit, null, 2))
  const changed = await compile(p, '#world-compile', 'compile')
  assert.equal(changed.receipt.ai, null)
  assert.deepEqual(changed.receipt.reused, ['beacon', 'kettle'])
  await p.click('#world-enter')
  const day = await live(p)
  assert.equal(day.skin, 'jiangnan-study')
  assert.ok(day.lighting?.size > 0)
  assert.equal(day.beacon.glow, '8bffcf')
  assert.equal(day.kettle.digest, night.kettle.digest)
  assert.equal(day.minutes, 45)
  await shot(p, 'recompiled')
  await p.click('#undo')
  const original = await read(p)
  assert.ok(original.archive === origin.archive, 'one undo must restore the archive before this edit')
  assert.equal(original.skin, origin.skin)
  await p.click('#redo')
  assert.ok((await live(p)).archive === day.archive, 'one redo must restore the edited world')
  const download = p.waitForEvent('download')
  await p.click('#export')
  await p.click('#share-download')
  const path = join(demo, 'Tide-Cafe.html')
  await (await download).saveAs(path)
  const html = await readFile(path)
  assert.ok(!html.includes(credential) && !html.includes(endpoint))
  await p.context().close()
  const file = await visit(pathToFileURL(path).href, true)
  const offline = await live(file)
  assert.ok(offline.archive === day.archive, 'offline archive mismatch')
  assert.equal((await click(file, 'entry/salt')).beacon.glow, '000000')
  assert.equal(stats.requests, 1)
  assert.equal(stats.offlineHTTP, 0)
  assert.deepEqual(stats.errors, [])
  console.log({
    ...stats,
    htmlBytes: html.length,
    dayLightmap: day.lighting,
    generation: result.receipt.elapsedMs,
    recompile: changed.receipt.elapsedMs,
    objects: result.receipt.objects.map(({ id, parts, triangles, compileMs }) => ({
      id,
      parts,
      triangles,
      compileMs,
    })),
  })
} catch (e) {
  console.error(stats)
  for (const p of browser?.contexts().flatMap((c) => c.pages()) ?? []) {
    await p.screenshot({ path: join(out, 'failure.png') }).catch(() => {})
    console.error(
      (await p.locator('#world-status, #feedback:not([hidden])').allTextContents())
        .join(' ')
        .slice(0, 300),
    )
  }
  throw e
} finally {
  await browser?.close()
  server.kill()
  mock.closeAllConnections()
  mock.close()
  await rm(base, { recursive: true, force: true })
}
