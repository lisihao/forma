/** Every output tick is one Chrome surface capture. No canvas stand-ins or catch-up frames. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { waitForHabitat } from '../habitat-gpu-check.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const output = join(root, 'deliverables/Habitat-Q5-Film')
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const viewport = { width: 1920, height: 1080 }
export const frameName = (i) => String(i).padStart(5, '0') + '.jpg'

// HEAD alone misses local edits. Hash the runtime inputs, excluding unrelated
// docs, test output and the shot list (each act has its own schedule digest).
function runtimeHash() {
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-co',
      '-z',
      '--exclude-standard',
      '--',
      'habitat.html',
      'src',
      'plugins',
      'public',
      'examples/habitat',
      'package.json',
      'package-lock.json',
      'vite.config.ts',
      'tools/habitat-gpu-check.mjs',
      'tools/launch-film/record.mjs',
    ],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean)
    .sort()
  const digest = createHash('sha256')
  for (const file of files) digest.update(file + '\0' + sha(readFileSync(join(root, file))))
  return digest.digest('hex')
}

const id = z.string().regex(/^[a-z][a-z0-9-]{0,55}$/)
const title = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\r\n]+$/)
const time = z.number().nonnegative()
const scalar = z.union([z.string(), z.number(), z.boolean()])
const path = z.string().regex(/^[\w-]+(\.[\w-]+)*$/)
const hud = z.enum([
  'clean',
  'app',
  'project-panel',
  'part-panel',
  'physics-panel',
  'outdoor',
  'home-styles',
  'companion-panel',
  'routine',
  'world-query-panel',
  'intent-panel',
])
const target = z.string().trim().min(1)
const cue = z.union([
  ...['click', 'down', 'up', 'press'].map((k) => z.strictObject({ at: time, [k]: target })),
  ...['select', 'fill'].map((k) => z.strictObject({ at: time, [k]: target, value: z.string() })),
  z.strictObject({ at: time, pick: z.string().regex(/^[\w-]+$/) }),
  z.strictObject({ at: time, hud }),
  z.strictObject({ at: time, expect: path, value: scalar }),
  z.strictObject({ at: time, visible: target, value: target }),
  z.strictObject({ at: time, sameObject: target, position: path }),
])
const camera = z
  .strictObject({
    mode: z.enum(['frame', 'orbit', 'drone', 'walk']),
    keys: z.array(z.tuple([time, z.array(z.number())])).min(1),
  })
  .refine(
    ({ mode, keys }) =>
      keys.every(([, p]) => {
        const roaming = mode === 'drone' || mode === 'walk'
        return (
          p.length === (mode === 'orbit' ? 3 : 6) &&
          (roaming
            ? Math.abs(p[4]) <= Math.PI / 2 && p[5] >= 0.65 && p[5] <= 3
            : p.at(-2) >= 0.06 && p.at(-2) <= 1.21 && p.at(-1) >= 0.74 && p.at(-1) <= 8)
        )
      }) &&
      (mode !== 'walk' || keys.length === 1),
    'invalid lens or walk start',
  )
const shot = z
  .strictObject({
    id,
    title,
    seconds: z.number().int().min(1).max(180),
    poster: time,
    hud,
    rate: z.number().int().min(1).max(4).default(1),
    camera: camera.optional(),
    sun: z
      .array(z.tuple([time, z.int().min(0).max(1439)]))
      .min(1)
      .optional(),
    cues: z.array(cue).default([]),
    proof: z.record(path, z.union([scalar, z.strictObject({ gt: z.number() })])).default({}),
    split: z.enum(['wireframe', 'ao']).optional(),
  })
  .refine(
    (s) =>
      [s.camera?.keys, s.sun].every(
        (keys) =>
          !keys || keys.every(([t], i) => (i === 0 ? t === 0 : t > keys[i - 1][0]) && t <= s.seconds),
      ),
    'keys must start at zero and increase within shot',
  )
  .refine(
    (s) =>
      s.poster < s.seconds &&
      s.cues.every(({ at }, i) => at < s.seconds && (!i || at >= s.cues[i - 1].at)),
    'poster or ordered cues outside shot',
  )
  .refine(
    (s) => !s.split || (s.hud === 'clean' && s.camera?.mode === 'frame' && !s.cues.length && !s.sun),
    'repeat only a clean, camera-only move for Inspector',
  )
const act = z.discriminatedUnion('status', [
  z.strictObject({
    id,
    title,
    status: z.literal('ready'),
    enabled: z.literal(true),
    world: id,
    shots: z.array(shot).min(1),
  }),
  z.strictObject({
    id,
    title,
    status: z.literal('reserved'),
    enabled: z.literal(false),
    shots: z.tuple([]),
  }),
])
const unique = (rows) => new Set(rows.map((r) => r.id)).size === rows.length
export const shotlistSchema = z
  .strictObject({
    version: z.literal(1),
    fps: z.int().min(1).max(60),
    acts: z.array(act).min(1),
  })
  .refine((s) => unique(s.acts) && unique(s.acts.flatMap((a) => a.shots)), 'duplicate act or shot id')
  .refine((s) => s.acts.some((a) => a.id === 'act-q4e'), 'missing act-q4e slot')

export function plan(input, only, fps) {
  const list = shotlistSchema.parse(input)
  fps ??= list.fps
  assert.ok(Number.isInteger(fps) && fps >= 1 && fps <= 60, 'fps must be an integer in 1..60')
  const acts = list.acts.filter((a) => a.enabled && (only === undefined || a.id === only))
  assert.ok(acts.length, 'unknown or reserved act: ' + only)
  let frames = 0,
    captures = 0
  for (const s of acts.flatMap((a) => a.shots)) {
    s.frames = s.seconds * fps
    assert.ok(
      s.cues.every((c) => Math.ceil(c.at * fps - 1e-8) < s.frames),
      s.id + ': cue after last sample',
    )
    frames += s.frames
    captures += s.frames * (s.split ? 2 : 1)
  }
  return {
    fps,
    acts,
    frames,
    captures,
    seconds: frames / fps,
    reserved: list.acts.filter((a) => !a.enabled).map((a) => a.id),
  }
}
export function options(argv = process.argv.slice(2)) {
  const { values: v } = parseArgs({
    args: argv,
    options: {
      act: { type: 'string' },
      fps: { type: 'string' },
      shotlist: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  })
  const file = v.shotlist ?? new URL('shotlist.json', import.meta.url)
  const p = plan(
    JSON.parse(readFileSync(file, 'utf8')),
    v.act,
    v.fps === undefined ? undefined : Number(v.fps),
  )
  return { ...p, dir: join(output, p.fps + 'fps'), only: v.act, dry: v['dry-run'] }
}

// Quintic smootherstep. Adjacent segments share zero velocity and acceleration.
export function ease(t) {
  const x = Math.min(1, Math.max(0, t))
  return x * x * x * (x * (6 * x - 15) + 10)
}
export function sample(keys, t) {
  const i = keys.findIndex(([at]) => at > t)
  if (i <= 0) return keys[i === 0 ? 0 : keys.length - 1][1]
  const [a, u] = keys[i - 1],
    [b, v] = keys[i],
    k = ease((t - a) / (b - a))
  return Array.isArray(u) ? u.map((n, j) => n + (v[j] - n) * k) : u + (v - u) * k
}

export async function chrome() {
  const { chromium } = await import('playwright-core')
  return chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
}

// This Vite server is private to the take. Only the existing camera operations are
// exposed. The actual app owns all controls, state, WebGL draws and Inspector passes.
async function studio() {
  const { createServer } = await import('vite')
  const app = join(root, 'src/habitat/app.ts')
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    plugins: [
      {
        name: 'forma-film-camera',
        enforce: 'pre',
        transform(code, file) {
          if (file === app)
            return (
              code +
              `
        window.__filmCamera=(mode,at)=>{
          if(mode==='frame')stage.frameAt(at.slice(0,3),...at.slice(3))
          else if(mode==='orbit')stage.orbit(...at)
          else if(!stage.restore({by:mode,at}))throw Error('Outside navigation bounds: '+at)
        }`
            )
        },
      },
    ],
  })
  await server.listen()
  return server
}

async function setHud(page, mode) {
  await page.evaluate((mode) => {
    if (mode === 'app') delete document.body.dataset.film
    else document.body.dataset.film = mode
  }, mode)
  // A resize must land before the first virtual rAF of the next composition.
  await page.waitForFunction(
    () => {
      const c = document.querySelector('#scene')
      return c.clientWidth === c.width && c.clientHeight === c.height
    },
    null,
    { polling: 20 },
  )
}

// Observe Three's scene registry without intercepting a draw or changing the scene.
// Remember the first live node, not just its reusable entity name.
function observeObjects() {
  const scenes = new Set()
  const originals = new Map()
  window.__THREE_DEVTOOLS__ = new EventTarget()
  window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
    if (detail.isScene) scenes.add(new WeakRef(detail))
  })
  window.__filmPosition = (name) => {
    const matches = []
    for (const ref of scenes)
      ref.deref()?.traverse((node) => {
        if (node.name === name) matches.push(node)
      })
    if (matches.length !== 1) throw Error('Expected one live ' + name + ', saw ' + matches.length)
    const [node] = matches
    if (!originals.has(name)) originals.set(name, node)
    if (originals.get(name) !== node) throw Error('Replaced object: ' + name)
    return node.position.toArray()
  }
}

async function open(page, base, world) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_OPERATION|context lost/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      (url.origin === new URL(base).origin && !url.pathname.startsWith('/api/'))
    )
      return route.continue()
    errors.push('unexpected request ' + url.pathname)
    return route.abort()
  })
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.goto(base + 'habitat.html?diagnostics#' + world)
  await page.waitForFunction(
    (id) => {
      const h = window.__habitat,
        s = h?.stage
      return (
        h?.spec.meta.id === id &&
        s?.guide?.ready &&
        (id === 'co-built-home'
          ? s.outdoor?.panorama
          : Object.values(s.widgets).every((w) => w?.phase === 'ready')) &&
        (!['golden-meadow', 'project-island'].includes(id) || s.outdoor?.mapped)
      )
    },
    world,
    { timeout: 60000 },
  )
  await waitForHabitat(page)
  await page.evaluate(() => document.fonts.ready)
  await page.addStyleTag({
    content: `
    /* Hallmark · Forma Habitat · film viewfinder · v2.0.0 */
    /* Keep the real controls beside the subject and the horizon clear. */
    body[data-film] {grid-template-rows:minmax(0,1fr)}
    body[data-film] > header,body[data-film] #inspector,
    body[data-film]:not([data-film="routine"]) main > :not(#room),
    body[data-film="routine"] :is(#feedback,#normal .actions,#numbers),
    ${hud.options
      .filter((id) => id !== 'app')
      .map((id) => 'body[data-film="' + id + '"] #room > :not(#scene,#' + id + ')')
      .join(',')} {display:none!important}
    body[data-film] #scene:focus-visible {outline:none}
    body[data-film="routine"] footer {zoom:1.5}
    body[data-film="companion-panel"] #room[data-fitting],
    body[data-film="world-query-panel"] #room[data-querying],
    body[data-film="intent-panel"] #room[data-planning] {grid-template-columns:minmax(0,1fr) 552px}
    body[data-film="companion-panel"] #companion-panel {zoom:1.2}
    body[data-film="companion-panel"] :is(.look-nav,#look-wardrobe ~ section) {display:none}
    body[data-film="world-query-panel"] #world-query-panel {zoom:1.45}
    body[data-film="intent-panel"] #intent-panel {zoom:1.25}
    body[data-film="intent-panel"] #intent-panel[data-phase="skills"] {zoom:1.45}
  `,
  })
  await page.clock.pauseAt(new Date('2026-01-01T00:05:00Z'))
  page.setDefaultTimeout(6000)
  const adapter = await page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    return gl.getParameter(
      gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
    )
  })
  const client = await page.context().newCDPSession(page)
  return { page, client, errors, adapter }
}

async function action(p, c) {
  if (c.click) await p.locator(c.click).click()
  else if (c.hud) await setHud(p, c.hud)
  else if (c.down) {
    await p.locator('#scene').focus()
    await p.keyboard.down(c.down)
  } else if (c.up) await p.keyboard.up(c.up)
  else if (c.press) await p.keyboard.press(c.press)
  else if (c.fill) await p.locator(c.fill).fill(c.value)
  else if (c.select) await p.locator(c.select).selectOption(c.value)
  else if (c.pick) {
    const { x, y } = await p.evaluate((id) => {
      const point = window.__habitat.stage.coords['widget/' + id]
      if (!point?.visible) throw Error('Cannot pick ' + id)
      const box = document.querySelector('#scene').getBoundingClientRect()
      return { x: box.x + point.x, y: box.y + point.y }
    }, c.pick)
    await p.mouse.click(x, y)
  } else if (c.sameObject) {
    const { actual, expected } = await p.evaluate(
      ({ sameObject, position }) => ({
        actual: window.__filmPosition(sameObject),
        expected: position.split('.').reduce((o, k) => o?.[k], window.__habitat),
      }),
      c,
    )
    assert.deepEqual(actual, expected, c.sameObject + ' at ' + c.at + 's')
  } else if (c.visible) {
    const shown = await p.locator(c.visible).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return (
        el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth &&
        r.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) &&
        el.innerText
      )
    })
    assert.ok(shown && shown.includes(c.value), c.visible + ' at ' + c.at + 's: ' + shown)
  } else if (c.expect) {
    const value = await p.evaluate(
      (path) => path.split('.').reduce((o, k) => o?.[k], window.__habitat),
      c.expect,
    )
    assert.equal(value, c.value, c.expect + ' at ' + c.at + 's')
  }
}

async function take(session, shot, mode, dir, fps) {
  const { page, client, errors } = session
  const folder = join(dir, shot.id, mode)
  await mkdir(folder, { recursive: true })
  await setHud(page, shot.hud)
  await page.mouse.move(1, 1)
  const seen = Object.create(null),
    poses = createHash('sha256'),
    frames = createHash('sha256')
  const webgl = { frames: 0, ticksWithoutDraw: 0, pendingTicks: 0, pendingWithoutDraw: 0 }
  const start = performance.now()
  let previous,
    repeats = 0,
    next = 0,
    elapsed = 0,
    received = 0
  for (let i = 0; i < shot.frames; i++) {
    const t = i / fps
    while (shot.cues[next]?.at <= t + 1e-9) await action(page, shot.cues[next++])
    const cam = shot.camera
    const lens = cam && (i === 0 || t <= cam.keys.at(-1)[0]) ? sample(cam.keys, t) : null
    const sun = shot.sun ? Math.round(sample(shot.sun, t)) : null
    const before = await page.evaluate(
      ({ mode, lens, sun }) => {
        if (lens) window.__filmCamera(mode, lens)
        if (sun !== null) {
          const slider = document.querySelector('#solar-minute')
          if (slider.valueAsNumber !== sun) {
            slider.valueAsNumber = sun
            slider.dispatchEvent(new Event('input', { bubbles: true }))
          }
        }
        const { frames, queued } = window.__habitat.stage.metrics
        return { frames, queued }
      },
      { mode: cam?.mode, lens, sun },
    )
    const stamp = Math.round(((i + 1) * 1000 * shot.rate) / fps)
    await page.clock.runFor(stamp - elapsed)
    elapsed = stamp
    const { pose, readings, count } = await page.evaluate(
      ({ mode, fields }) => {
        const h = window.__habitat,
          s = h.stage,
          m = s.metrics,
          canvas = document.querySelector('#scene')
        if (
          h.pluginErrors.length ||
          s.renderMode !== mode ||
          !m.frames ||
          canvas.getContext('webgl2').isContextLost()
        )
          throw Error('Bad Habitat frame ' + JSON.stringify([h.pluginErrors, s.renderMode, mode]))
        if (mode === 'wireframe' && !(m.sceneLines > 0)) throw Error('Inspector submitted no lines')
        const pose = [
          ...s.navigation.position,
          ...s.navigation.direction,
          s.viewpoint?.at[5] ?? s.zoom,
          canvas.width,
          canvas.height,
        ]
        const readings = fields.map((path) => path.split('.').reduce((o, k) => o?.[k], h))
        return { pose, readings, count: m.frames }
      },
      { mode, fields: Object.keys(shot.proof) },
    )
    const delta = count - before.frames
    assert.ok(delta >= 0, 'Habitat renderer reset mid-shot')
    if (lens) assert.ok(delta > 0, shot.id + ': camera change did not draw at frame ' + i)
    webgl.frames += delta
    if (!delta) webgl.ticksWithoutDraw++
    if (before.queued) {
      webgl.pendingTicks++
      if (!delta) webgl.pendingWithoutDraw++
    }
    poses.update(JSON.stringify(pose))
    Object.entries(shot.proof).forEach(([path, test], j) => {
      const value = readings[j]
      if (
        !seen[path] &&
        (typeof test === 'object' ? typeof value === 'number' && value > test.gt : value === test)
      )
        seen[path] = { frame: i, value }
    })
    assert.deepEqual(errors, [])
    const { data } = await client.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 96,
      fromSurface: true,
    })
    const bytes = Buffer.from(data, 'base64')
    assert.ok(bytes.length > 0, 'empty frame')
    if (previous?.equals(bytes)) repeats++
    previous = bytes
    frames.update(bytes)
    await writeFile(join(folder, frameName(i)), bytes)
    received++
  }
  const wallSeconds = (performance.now() - start) / 1000
  const track = {
    mode,
    frames: received,
    dropped: shot.frames - received,
    wallSeconds,
    captureFps: received / wallSeconds,
    repeats,
    webgl,
    cameraSha256: poses.digest('hex'),
    sha256: frames.digest('hex'),
    seen,
  }
  console.log(shot.id, mode, shot.frames + ' frames', track.captureFps.toFixed(2) + ' captured/s', seen)
  assert.equal(next, shot.cues.length)
  for (const path in shot.proof)
    assert.ok(
      Object.hasOwn(seen, path),
      shot.id + ' never observed ' + path + ' ' + JSON.stringify(shot.proof[path]),
    )
  return track
}

async function recordAct(browser, base, act, { dir, fps }, runtime) {
  const folder = join(dir, act.id),
    receipt = join(folder, 'capture.json')
  await mkdir(folder, { recursive: true })
  await rm(receipt, { force: true })
  const started = new Date().toISOString()
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, locale: 'zh-CN' })
  try {
    if (act.shots.some((s) => s.cues.some((c) => c.sameObject)))
      await page.addInitScript(observeObjects)
    const session = await open(page, base, act.world)
    const shots = []
    for (const shot of act.shots) {
      const tracks = [await take(session, shot, 'final', folder, fps)]
      if (shot.split) {
        await setHud(page, 'app')
        await page.click('#inspect')
        await page.click('[data-render="' + shot.split + '"]')
        tracks.push(await take(session, shot, shot.split, folder, fps))
        assert.equal(tracks[0].cameraSha256, tracks[1].cameraSha256, 'Inspector camera drift')
        assert.notEqual(tracks[0].sha256, tracks[1].sha256, 'identical Inspector and Final')
        await setHud(page, 'app')
        await page.click('[data-render="final"]')
        await page.click('#hide')
      }
      shots.push({ id: shot.id, tracks })
    }
    assert.deepEqual(session.errors, [])
    assert.equal(runtimeHash(), runtime, 'Runtime inputs changed during recording')
    const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
    const data = {
      source,
      started,
      finished: new Date().toISOString(),
      node: process.version,
      platform: process.platform + '-' + process.arch,
      chrome: browser.version(),
      adapter: session.adapter,
      fps,
      viewport,
      runtime,
      recorder: sha(readFileSync(new URL(import.meta.url))),
      actHash: sha(JSON.stringify(act)),
      shots,
    }
    await writeFile(receipt, JSON.stringify(data, null, 2) + '\n')
  } finally {
    await page.close()
  }
}

async function main() {
  const p = options()
  if (p.dry) return console.log(JSON.stringify(p, null, 2))
  const runtime = runtimeHash()
  const server = await studio()
  try {
    const browser = await chrome()
    try {
      for (const act of p.acts) await recordAct(browser, server.resolvedUrls.local[0], act, p, runtime)
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
