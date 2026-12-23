/** Read-only acceptance on a running Forma home page. Artifacts stay in a local temp directory. */
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir, cpus, platform, arch, release } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

const base = new URL(process.env.FORMA_AVATAR_URL || 'http://127.0.0.1:5350/home.html')
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password)
  throw Error('Use a credential-free 127.0.0.1 HTTP URL')
const out = await mkdtemp(join(tmpdir(), 'forma-avatar-acceptance-'))
const entry = `
import { GnmActor } from './src/spatial/gnm.ts'
import { worldPiece } from './src/spatial/soft-parts.ts'
import { createPortraitCpu } from './src/spatial/portrait-cpu.ts'
import { createPortraitGpu } from './src/spatial/portrait-gpu.ts'
window.avatarFixedReplay = async (pose, camera) => {
  const data = await (await fetch('/guide/lin.fgm')).arrayBuffer()
  const images = await Promise.all(['/guide/lin.png', '/guide/wardrobe.png'].map(async p => createImageBitmap(await (await fetch(p)).blob())))
  const atlas = document.createElement('canvas')
  atlas.width = images.reduce((s, x) => s + x.width, 0); atlas.height = Math.max(...images.map(x => x.height))
  const ctx = atlas.getContext('2d'); let x = 0
  for (const image of images) { ctx.drawImage(image, x, 0); x += image.width }
  const texture = ctx.getImageData(0, 0, atlas.width, atlas.height)
  const timings = {}
  for (const kind of ['gpu', 'cpu', 'cpu-fast']) {
    const actor = new GnmActor(data); actor.pose(pose)
    const canvas = document.createElement('canvas'); canvas.width = 1440; canvas.height = 633; canvas.id = 'fixed-' + kind
    document.body.append(canvas)
    const renderer = (kind === 'gpu' ? createPortraitGpu : createPortraitCpu)(canvas, actor.mesh, texture)
    const samples = []
    for (let i = 0; i < 8; i++) { const start = performance.now(); renderer.draw(camera, undefined, { right: false, detail: kind !== 'cpu-fast' }); samples.push(performance.now() - start) }
    timings[kind] = samples
  }
  return timings
}
window.avatarMeshAudit = (data, pose, subject) => {
  const model = new GnmActor(data), contact = model.pose(pose), vertices = model.mesh.positions.slice()
  let minY = Infinity, belowFloor = 0
  for (let i = 1; i < vertices.length; i += 3) { minY = Math.min(minY, vertices[i]); if (vertices[i] < -0.01) belowFloor++ }
  const pieces = subject.actor.model.pieces.map(p => worldPiece(p, subject.actor.pose))
  const cores = pieces.flatMap((p, index) => {
    if (!['base','arm','back','seat'].includes(p.role)) return []
    const inset = Math.max(0.015, p.r + p.puff + 0.015)
    const half = [p.w/2-inset, p.h/2-inset, p.d/2-inset]
    if (half.some(x=>x<=0)) return []
    const c=Math.cos(p.yaw), s=Math.sin(p.yaw), ct=Math.cos(p.tilt), st=Math.sin(p.tilt), cr=Math.cos(p.roll), sr=Math.sin(p.roll)
    const u=[c*cr,sr,s*cr], v=[-c*sr*ct-s*st,cr*ct,-s*sr*ct+c*st], w=[c*sr*st-s*ct,-cr*st,s*sr*st+c*ct]
    let count=0, maxDepth=0, example
    for(let i=0;i<vertices.length;i+=3) {
      const q=[vertices[i]-p.x,vertices[i+1]-p.y,vertices[i+2]-p.z]
      const dot = a => Math.abs(a[0]*q[0]+a[1]*q[1]+a[2]*q[2])
      const ds=[half[0]-dot(u),half[1]-dot(v),half[2]-dot(w)]
      if (ds.every(d=>d>0)) { count++; const depth=Math.min(...ds); if(depth>maxDepth){ maxDepth=depth; example=[vertices[i],vertices[i+1],vertices[i+2]] } }
    }
    return [{index,role:p.role,inset,count,maxDepth,example}]
  })
  const expression = name => {
    const plain={...pose,face:{...pose.face,[name]:0}}, full={...pose,face:{...pose.face,[name]:1}}
    model.pose(plain);const a=model.mesh.positions.slice();model.pose(full);const b=model.mesh.positions
    let max=0,changed=0,at
    for(let i=0;i<a.length;i+=3){const d=Math.hypot(b[i]-a[i],b[i+1]-a[i+1],b[i+2]-a[i+2]);if(d>1e-5)changed++;if(d>max){max=d;at=[a[i],a[i+1],a[i+2]]}}
    return {max,changed,at}
  }
  return { metadata: model.info, vertices: vertices.length/3, contact, minY, belowFloor, cores, expression:{blink:expression('blink'),smile:expression('smile')} }
}`
const built = await build({
  stdin: {
    contents: entry,
    resolveDir: process.cwd(),
    sourcefile: 'avatar-audit-entry.ts',
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
})
const bundle = built.outputFiles[0].text
// The production page disallows inline scripts. Provide only our read-only
// measurement helper as a same-origin module in this test context.
async function attachAudit(page) {
  const url = new URL('/__test/forma-avatar-measurement.js', base).href
  await page.route(
    url,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: bundle,
      }),
    { times: 1 },
  )
  await page.addScriptTag({ url })
}
const hash = async (path) => {
  const url = new URL(path, base)
  const response = await fetch(url)
  if (!response.ok) throw Error(`Asset ${path}: ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
}
const assets = await Promise.all(['/guide/lin.fgm', '/guide/lin.png', '/guide/wardrobe.png'].map(hash))
const sourcePaths = [
  'src/spatial/gnm.ts',
  'src/spatial/motion.ts',
  'src/spatial/stage.ts',
  'src/spatial/portrait-cpu.ts',
  'src/spatial/portrait-gpu.ts',
  'src/spatial/approach.ts',
  'src/home/frame.ts',
  'tools/avatar-acceptance.mjs',
  'package-lock.json',
]
const sources = await Promise.all(
  sourcePaths.map(async (path) => {
    const content = await readFile(path)
    return { path, sha256: createHash('sha256').update(content).digest('hex') }
  }),
)
const replayIndex = process.argv.indexOf('--replay')
if (replayIndex >= 0) {
  const file = process.argv[replayIndex + 1]
  if (!file) throw Error('--replay requires an earlier result.json')
  const previous = JSON.parse(await readFile(file, 'utf8'))
  const sample = previous.results.find((r) => r.backend === 'gpu')?.samples?.['smile-front']
  if (!sample?.pose || !sample?.camera) throw Error('result has no GPU smile-front pose/camera')
  for (const asset of assets) {
    if (previous.assets?.find((a) => a.path === asset.path)?.sha256 !== asset.sha256)
      throw Error('asset differs from reference: ' + asset.path)
  }
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 700 },
      deviceScaleFactor: 1,
    })
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url())
      if (
        u.protocol === 'data:' ||
        u.protocol === 'blob:' ||
        (u.origin === base.origin && !u.pathname.startsWith('/api/'))
      )
        return route.continue()
      return route.abort('blockedbyclient')
    })
    const page = await context.newPage()
    const replayUrl = new URL(base)
    replayUrl.search = '?fresh&persist=off&diagnostics&muteVoice'
    await page.goto(replayUrl.href, { waitUntil: 'domcontentloaded' })
    await attachAudit(page)
    const times = await page.evaluate(
      ({ pose, camera }) => window.avatarFixedReplay(pose, camera),
      sample,
    )
    for (const kind of ['gpu', 'cpu', 'cpu-fast'])
      await page.locator('#fixed-' + kind).screenshot({ path: join(out, 'fixed-' + kind + '.png') })
    const report = {
      target: base.href,
      reference: file,
      assets,
      sources,
      pose: sample.pose,
      camera: sample.camera,
      viewport: { width: 1440, height: 633 },
      times,
      out,
      limitations: [
        'No room-depth occlusion or background in this frozen replay.',
        'GPU draw timings are asynchronous submission, not GPU execution time.',
        'CPU timings are single-process samples, not a benchmark.',
      ],
    }
    await writeFile(join(out, 'replay.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  } finally {
    await browser.close()
  }
  process.exit(0)
}
const results = []
for (const backend of ['gpu', 'cpu']) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args:
      backend === 'cpu'
        ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis', '--mute-audio']
        : ['--mute-audio'],
  })
  const browserVersion = browser.version()
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  const errors = [],
    blocked = []
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (
      u.protocol === 'data:' ||
      u.protocol === 'blob:' ||
      (u.origin === base.origin && !u.pathname.startsWith('/api/'))
    )
      return route.continue()
    blocked.push(u.origin + u.pathname)
    return route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(30000)
  const result = { backend, browserVersion, screenshots: {}, samples: {}, errors, blocked }
  results.push(result)
  const inspect = () => page.evaluate(() => window.formaRoom.inspect())
  const waitFrame = () =>
    page.waitForFunction(
      () => {
        const s = window.formaRoom?.inspect()
        return s?.frame && s.frame.revision === s.issued && !s.frame.motion
      },
      null,
      { timeout: 90000 },
    )
  const phase = (name) =>
    page.waitForFunction((n) => window.formaRoom?.inspect().motion?.phase === n, name, {
      timeout: 90000,
    })
  async function capture(name) {
    await page.waitForTimeout(600)
    await waitFrame()
    const state = await inspect()
    const numerical = await page.evaluate(async () => {
      const api = window.formaRoom,
        s = api.inspect(),
        response = await fetch('/guide/lin.fgm')
      const measures = window.avatarMeshAudit(await response.arrayBuffer(), s.motion.pose, s.view.focus)
      const sample = (p) => {
        const q = api.project(p)
        return { point: q, depth: api.occlusion(q) }
      }
      return {
        frameId: s.frame.frameId,
        revision: s.revision,
        camera: s.frame.camera,
        pose: s.motion.pose,
        target: s.motion.target,
        body: s.person,
        visibility: {
          eyes: sample(s.person.eyes),
          hips: sample(s.person.hips),
          leftAnkle: sample(s.person.ankles[0]),
          rightAnkle: sample(s.person.ankles[1]),
        },
        measures,
      }
    })
    const file = join(out, `${backend}-${name}.png`)
    await page.screenshot({ path: file })
    result.screenshots[name] = file
    result.samples[name] = {
      camera: numerical.camera,
      pose: numerical.pose,
      target: numerical.target,
      body: numerical.body,
      visibility: numerical.visibility,
      measures: numerical.measures,
      frameId: numerical.frameId,
      revision: numerical.revision,
    }
    return state
  }
  try {
    const url = new URL(base)
    url.search = '?diagnostics&fresh&persist=off&muteVoice&backend=' + backend
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await phase('standing')
    await waitFrame()
    await attachAudit(page)
    const init = await inspect()
    result.stats = init.stats
    result.product = { key: init.view.focus.item.key, pose: init.view.focus.object.pose }
    result.room = init.view.room
    assert.equal(init.stats.backend, backend, `requested ${backend} room`)
    assert.equal(init.stats.figure, backend, `requested ${backend} figure`)
    await capture('standing')
    await page.locator('#sit').click()
    await phase('seated')
    const front = await capture('seated-front')
    assert.equal(front.motion.phase, 'seated')
    // Use blank wall so the gesture rotates the camera rather than dragging an object.
    const orbit = async () => {
      await page.mouse.move(1000, 250)
      await page.mouse.down()
      await page.mouse.move(1250, 250, { steps: 16 })
      await page.mouse.up()
      await waitFrame()
    }
    await orbit()
    const side = await capture('seated-lateral')
    assert.equal(side.motion.phase, 'seated', 'the orbit must not move the seated guide')
    assert.ok(
      Math.hypot(
        side.frame.camera.x - front.frame.camera.x,
        side.frame.camera.z - front.frame.camera.z,
      ) > 0.3,
      'lateral view must translate the camera',
    )
    await page.locator('#talk').click()
    await page.getByRole('button', { name: '笑一个', exact: true }).click()
    await page.waitForFunction(() => window.formaRoom.inspect().motion?.pose.face.smile > 0.86)
    const face = await capture('smile-front')
    assert.equal(face.motion.phase, 'seated', 'face view must preserve the seated pose')
    await orbit()
    const profile = await capture('smile-side')
    assert.equal(profile.motion.phase, 'seated')
    assert.ok(
      Math.abs(profile.frame.camera.yaw - face.frame.camera.yaw) > 0.2,
      'face side view must rotate the camera',
    )
    for (const name of ['seated-front', 'seated-lateral', 'smile-front', 'smile-side']) {
      const sample = result.samples[name],
        m = sample.measures
      assert.ok(sample.pose.sit > 0.99 && sample.target, name + ': seated state')
      assert.ok(Math.abs(m.contact.seatedMin - sample.target.surface.y) < 0.015, name + ': seat proxy')
      assert.ok(
        m.contact.footMin.every((y) => Math.abs(y) < 0.015),
        name + ': foot proxy',
      )
      assert.equal(m.belowFloor, 0, name + ': mesh vertices more than 1 cm below floor')
      assert.ok(
        m.expression.blink.max > 0.001 && m.expression.smile.max > 0.001,
        name + ': expression displacement',
      )
      const eye = sample.visibility.eyes.depth
      if (eye?.visible) assert.ok(eye.body < eye.room + 0.01, name + ': visible eye behind room depth')
    }
    result.completed = true
  } catch (e) {
    result.completed = false
    result.failure = e.stack || String(e)
    await page.screenshot({ path: join(out, `${backend}-failure.png`) }).catch(() => {})
  }
  await context.close()
  await browser.close()
}
if (results.every((r) => r.completed)) {
  const [gpu, cpu] = results
  assert.deepEqual(gpu.product, cpu.product, 'same product and placement')
  for (const name of ['seated-front', 'seated-lateral', 'smile-front', 'smile-side']) {
    const a = gpu.samples[name],
      b = cpu.samples[name]
    assert.equal(a.target.owner, b.target.owner)
    assert.equal(a.target.piece, b.target.piece)
    assert.ok(
      Math.hypot(
        a.target.surface.x - b.target.surface.x,
        a.target.surface.y - b.target.surface.y,
        a.target.surface.z - b.target.surface.z,
      ) < 1e-6,
      name + ': same seat target',
    )
  }
}
const output = {
  machine: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model },
  sources,
  timestamp: new Date().toISOString(),
  target: base.href,
  assets,
  results,
  out,
  limitations: [
    'Skin and clothing are a single dressed mesh; core overlaps are conservative candidates, not a garment/body segmentation or an exact SDF collision test.',
    'CPU and GPU follow the same input and camera gestures, but live breathing/blink time is not frozen; this is not a pixel-equality or performance benchmark.',
    'The room camera only translates laterally without orbiting; the stronger side angle is available in the seated face close-up, which does not show the full body.',
    'SeatedMin is the implementation contact proxy, not a physical pressure map; the screenshots need human visual inspection.',
  ],
}
await writeFile(join(out, 'result.json'), JSON.stringify(output, null, 2))
console.log(JSON.stringify(output, null, 2))
if (results.some((r) => !r.completed || r.errors.length || r.blocked.length)) process.exitCode = 1
