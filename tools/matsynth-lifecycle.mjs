import assert from 'node:assert/strict'
import { waitForHabitat } from './habitat-gpu-check.mjs'

// Install before navigation, alongside instrumentGL and instrumentLifetime.
export async function installMaterialProbe(page) {
  await page.addInitScript(() => {
    const jobs = { compiled: 0, created: 0, terminated: 0, peak: 0 }
    const compile = WebAssembly.compile
    WebAssembly.compile = async function (...args) {
      const module = await compile.apply(this, args)
      if (WebAssembly.Module.exports(module).some((item) => item.name === 'synthesize')) jobs.compiled++
      return module
    }
    const workers = new WeakSet()
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options)
        if (options?.name === 'Matsynth') {
          workers.add(this)
          jobs.created++
          jobs.peak = Math.max(jobs.peak, jobs.created - jobs.terminated)
        }
      }
      terminate() {
        super.terminate()
        if (workers.delete(this)) jobs.terminated++
      }
    }
    const proto = WebGL2RenderingContext.prototype
    const ids = new WeakMap(),
      buffers = new WeakMap(),
      contexts = new WeakMap()
    const active = new Map()
    let nextTexture = 1,
      nextBuffer = 1
    const state = (gl) => {
      let s = contexts.get(gl)
      if (!s) contexts.set(gl, (s = { unit: gl.TEXTURE0, bindings: new Map() }))
      return s
    }
    const key = (s, target) => s.unit + ':' + target
    const textureId = (texture) => {
      if (!ids.has(texture)) ids.set(texture, nextTexture++)
      return ids.get(texture)
    }
    const activeTexture = proto.activeTexture,
      bindTexture = proto.bindTexture,
      remove = proto.deleteTexture
    proto.activeTexture = function (unit) {
      const result = activeTexture.call(this, unit)
      state(this).unit = unit
      return result
    }
    proto.bindTexture = function (target, texture) {
      const result = bindTexture.call(this, target, texture)
      const bindings = state(this).bindings
      if (texture) bindings.set(key(state(this), target), texture)
      else bindings.delete(key(state(this), target))
      return result
    }
    proto.deleteTexture = function (texture) {
      const result = remove.call(this, texture)
      if (texture) {
        active.delete(ids.get(texture))
        for (const [k, bound] of state(this).bindings)
          if (bound === texture) state(this).bindings.delete(k)
      }
      return result
    }
    for (const method of ['texImage2D', 'texSubImage2D']) {
      const upload = proto[method]
      proto[method] = function (...args) {
        const result = upload.apply(this, args)
        const sub = method === 'texSubImage2D'
        const [target, level] = args
        const width = args[sub ? 4 : 3],
          height = args[sub ? 5 : 4]
        const format = args[6],
          type = args[7],
          pixels = args[8]
        const channels = format === this.RGBA ? 4 : format === this.RG ? 2 : 0
        if (
          level === 0 &&
          channels &&
          type === this.UNSIGNED_BYTE &&
          (width === 512 || width === 1024) &&
          height === width &&
          ArrayBuffer.isView(pixels) &&
          pixels.byteLength === channels * width * height &&
          pixels.buffer.byteLength === 10 * width * height
        ) {
          const texture = state(this).bindings.get(key(state(this), target))
          if (texture) {
            if (!buffers.has(pixels.buffer)) buffers.set(pixels.buffer, nextBuffer++)
            const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)
            let a = 2166136261,
              b = 0x9e3779b9,
              nonzero = 0
            for (let i = 0; i < bytes.length; i++) {
              const value = bytes[i]
              a = Math.imul(a ^ value, 16777619)
              b = Math.imul(b ^ value, 2246822519)
              if ((channels === 4 ? i % 4 !== 3 : i % 2 === 1) && value !== 0) nonzero++
            }
            active.set(textureId(texture), {
              id: textureId(texture),
              buffer: buffers.get(pixels.buffer),
              offset: pixels.byteOffset,
              width,
              height,
              bytes: pixels.byteLength,
              format: channels === 4 ? 'RGBA8' : 'RG8',
              nonzero,
              hash: (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'),
            })
          }
        }
        return result
      }
    }
    window.__materialProbe = {
      jobs,
      snapshot: () => [...active.values()].map((entry) => ({ ...entry })),
    }
  })
}

const toggle = '[data-toggle="material-matsynth"]'
const seedControl = '[data-matsynth="seed"]'
const sizeControl = '[data-matsynth="size"]'
const keys = [
  'Texture',
  'Buffer',
  'Framebuffer',
  'Renderbuffer',
  'VertexArray',
  'Program',
  'Shader',
  'Sampler',
  'Query',
  'TransformFeedback',
]

export async function auditMaterials(page, rounds = 3) {
  assert.ok(Number.isInteger(rounds) && rounds >= 2, 'rounds must be an integer >= 2')
  const ready = async (phase, seed, size) => {
    await page.waitForFunction(
      ({ phase, seed, size, toggle }) => {
        const m = window.__matsynth
        if (phase === 'disabled')
          return !m && document.querySelector(toggle)?.getAttribute('aria-checked') === 'false'
        return (
          m &&
          m.phase === phase &&
          (seed == null || m.seed === seed) &&
          (size == null || m.size === size)
        )
      },
      { phase, seed, size, toggle },
    )
    await waitForHabitat(page)
  }
  const checked = async () => (await page.locator(toggle).getAttribute('aria-checked')) === 'true'
  const setEnabled = async (enabled) => {
    if ((await checked()) !== enabled) await page.locator(toggle).click()
    assert.equal(await checked(), enabled, 'material switch state')
  }
  const seed = async (value) => {
    const input = page.locator(seedControl)
    await input.fill(String(value))
    await input.dispatchEvent('change')
  }
  const size = async (value) => page.locator(sizeControl).selectOption(String(value))
  const start = await page.evaluate(() => ({
    workspace: JSON.stringify(window.__habitat.workspace),
    probe: !!window.__materialProbe,
    live: !!window.liveGL,
  }))
  assert.ok(start.probe && start.live, 'install material and lifetime probes before navigation')
  assert.equal(await checked(), true)
  const snapshot = async (phase, expectedSeed, expectedSize) => {
    await ready(phase, expectedSeed, expectedSize)
    const s = await page.evaluate(() => ({
      workspace: JSON.stringify(window.__habitat.workspace),
      live: { ...window.liveGL },
      materials: window.__matsynth?.materials ?? [],
      textures: window.__materialProbe.snapshot(),
      error: document.querySelector('#scene').getContext('webgl2').getError(),
    }))
    assert.equal(s.workspace, start.workspace, 'material action changed workspace')
    assert.equal(s.error, 0, 'WebGL error')
    assert.deepEqual(Object.keys(s.live).sort(), [...keys].sort(), 'missing liveGL counters')
    assert.ok(keys.every((key) => Number.isInteger(s.live[key]) && s.live[key] >= 0))
    return s
  }
  const groups = (s, side) => {
    const byBuffer = new Map()
    for (const t of s.textures.filter((t) => t.width === side)) {
      if (!byBuffer.has(t.buffer)) byBuffer.set(t.buffer, [])
      byBuffer.get(t.buffer).push(t)
    }
    const result = [...byBuffer.values()]
    assert.ok(
      s.materials.length > 0 && result.length === s.materials.length,
      'expected one active upload buffer per material',
    )
    for (const group of result) {
      const expected = [
        [0, 'RGBA8', 4 * side ** 2],
        [4 * side ** 2, 'RGBA8', 4 * side ** 2],
        [8 * side ** 2, 'RG8', 2 * side ** 2],
      ]
      for (const [offset, format, bytes] of expected) {
        const matching = group.filter((t) => t.offset === offset)
        assert.ok(matching.length > 0, 'missing plane upload')
        assert.ok(
          matching.every(
            (t) =>
              t.format === format &&
              t.bytes === bytes &&
              t.width === side &&
              t.height === side &&
              t.nonzero > 0,
          ),
          'invalid or empty uploaded plane',
        )
        assert.ok(
          matching.every((t) => t.hash === matching[0].hash),
          'shared plane uploads differ',
        )
      }
      assert.ok(
        group.every((t) => expected.some(([offset]) => offset === t.offset)),
        'unexpected plane offset',
      )
    }
    return result
  }
  const signature = (g) =>
    g
      .map((group) =>
        [...new Set(group.map((t) => t.offset))]
          .sort((a, b) => a - b)
          .map((offset) => group.find((t) => t.offset === offset).hash)
          .join(':'),
      )
      .sort()
  const ids = (g) => g.flat().map((t) => t.id)
  let checkedDeletions = 0
  const released = (old, current) => {
    const active = new Set(current.textures.map((t) => t.id))
    assert.ok(
      old.every((id) => !active.has(id)),
      'old material textures were not deleted',
    )
    checkedDeletions += old.length
  }
  const timing = (s) => s.materials.map(({ material, ms }) => ({ material, ms }))
  const initial = await snapshot('ready', 7, 512),
    original = groups(initial, 512)
  assert.equal(original.length, 7)
  assert.equal(ids(original).length, 21, 'expected shared GPU texture triples')
  const history = [],
    timings = []
  let largeSignature
  for (let round = 0; round < rounds + 2; round++) {
    const checkpoints = {}
    const before = await snapshot('ready', 7, 512),
      beforeGroups = groups(before, 512)
    assert.deepEqual(signature(beforeGroups), signature(original))
    checkpoints.base = before.live
    await seed(8)
    const changed = await snapshot('ready', 8, 512),
      changedGroups = groups(changed, 512)
    released(ids(beforeGroups), changed)
    const priorSignatures = new Set(signature(original))
    assert.ok(
      signature(changedGroups).every((entry) => !priorSignatures.has(entry)),
      'seed did not change every material',
    )
    checkpoints.seed = changed.live
    await size(1024)
    const large = await snapshot('ready', 8, 1024),
      largeGroups = groups(large, 1024)
    released(ids(changedGroups), large)
    checkpoints.large = large.live
    largeSignature = signature(largeGroups)
    await setEnabled(false)
    const off = await snapshot('disabled', null, null)
    released(ids(largeGroups), off)
    assert.equal(off.textures.length, 0, 'material textures remain after disable')
    assert.equal(await page.locator(seedControl).count(), 0)
    assert.equal(await page.locator(sizeControl).count(), 0)
    checkpoints.off = off.live
    await setEnabled(true)
    const on = await snapshot('ready', 8, 1024),
      onGroups = groups(on, 1024)
    assert.deepEqual(
      signature(onGroups),
      largeSignature,
      'same large parameters changed uploaded pixels',
    )
    checkpoints.on = on.live
    await size(512)
    const small = await snapshot('ready', 8, 512),
      smallGroups = groups(small, 512)
    released(ids(onGroups), small)
    assert.deepEqual(signature(smallGroups), signature(changedGroups))
    checkpoints.small = small.live
    await seed(7)
    const restored = await snapshot('ready', 7, 512),
      restoredGroups = groups(restored, 512)
    released(ids(smallGroups), restored)
    assert.deepEqual(
      signature(restoredGroups),
      signature(original),
      'seed restoration changed uploaded pixels',
    )
    checkpoints.restored = restored.live
    if (round >= 2) {
      history.push(checkpoints)
      timings.push({
        seed512: timing(changed),
        large1024: timing(large),
        restored512: timing(restored),
      })
    }
  }
  for (const sample of history.slice(1))
    assert.deepEqual(sample, history[0], 'liveGL drift at equivalent checkpoints')
  const prior = await snapshot('ready', 7, 512),
    old = ids(groups(prior, 512))
  // Change both settings and disable synchronously, without waiting for either bake.
  await page.evaluate(
    ({ seedControl, sizeControl, toggle }) => {
      const input = document.querySelector(seedControl)
      input.value = '9'
      input.dispatchEvent(new Event('change', { bubbles: true }))
      const select = document.querySelector(sizeControl)
      select.value = '1024'
      select.dispatchEvent(new Event('change', { bubbles: true }))
      document.querySelector(toggle).click()
    },
    { seedControl, sizeControl, toggle },
  )
  const racedOff = await snapshot('disabled', null, null)
  released(old, racedOff)
  assert.equal(racedOff.textures.length, 0, 'textures survived race disable')
  assert.deepEqual(racedOff.live, history[0].off, 'race disable leaked GL handles')
  await setEnabled(true)
  const racedOn = await snapshot('ready', 9, 1024),
    racedGroups = groups(racedOn, 1024)
  await size(512)
  const racedSmall = await snapshot('ready', 9, 512),
    racedSmallGroups = groups(racedSmall, 512)
  released(ids(racedGroups), racedSmall)
  await seed(7)
  const final = await snapshot('ready', 7, 512),
    finalGroups = groups(final, 512)
  released(ids(racedSmallGroups), final)
  assert.deepEqual(signature(finalGroups), signature(original), 'race restoration changed pixels')
  assert.deepEqual(final.live, history[0].restored, 'race restoration leaked GL handles')
  const finalIds = ids(finalGroups)
  await page.evaluate((selector) => {
    for (let i = 0; i < 4; i++) {
      const control = document.querySelector(selector)
      if (!control) throw Error('material switch disappeared during rapid toggles')
      control.click()
    }
  }, toggle)
  const toggled = await snapshot('ready', 7, 512),
    toggledGroups = groups(toggled, 512)
  released(finalIds, toggled)
  assert.deepEqual(signature(toggledGroups), signature(original), 'rapid toggles changed pixels')
  assert.deepEqual(toggled.live, history[0].restored, 'rapid toggles leaked GL handles')
  const jobs = await page.evaluate(() => window.__materialProbe.jobs)
  assert.equal(jobs.compiled, 1, 'compiled more than one module')
  assert.equal(jobs.peak, 1, 'overlapping material workers')
  assert.equal(jobs.created, jobs.terminated, 'material worker still alive')
  return {
    jobs,
    rounds,
    warmups: 2,
    live: history[0],
    materials: original.length,
    liveProgramTextures: ids(original).length,
    checkedDeletions,
    sizes: [512, 1024],
    timings,
    seedChangedPixels: true,
    reproducible: true,
    rapidToggle: true,
    workspaceUnchanged: true,
    glError: 0,
    hashes512: signature(original),
    hashes1024: largeSignature,
  }
}
