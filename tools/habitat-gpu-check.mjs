import assert from 'node:assert/strict'

// ResizeObserver runs after layout. A freshly closed inspector may already
// report full CSS width while the old camera and drawing buffer are still in
// use. Never read a 3D hit position across those two views.
export async function waitForHabitat(page) {
  await page.waitForFunction(() => {
    const view = window.__habitat
    const m = view?.stage?.metrics
    if (!m?.frames || view.stage.animated || m.queued || window.__matsynth?.phase === 'loading')
      return false
    if (view.mode === 'table') return true
    const canvas = document.querySelector('#scene')
    return (
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0 &&
      canvas.width === Math.floor(canvas.clientWidth * m.dpr) &&
      canvas.height === Math.floor(canvas.clientHeight * m.dpr)
    )
  })
}

// Observe actual GL uploads and submissions, not just renderer.info. When
// testing a fallback we only hide extensions. We never advertise support.
export async function instrumentGL(page, hidden = []) {
  await page.addInitScript((hidden) => {
    window.draws = 0
    window.uploads = []
    const proto = WebGL2RenderingContext.prototype
    if (hidden.length) {
      const get = proto.getExtension,
        supported = proto.getSupportedExtensions
      proto.getExtension = function (name) {
        if (hidden.includes(name)) return null
        return get.call(this, name)
      }
      proto.getSupportedExtensions = function () {
        return supported.call(this)?.filter((name) => !hidden.includes(name)) ?? null
      }
    }
    for (const method of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
      'drawRangeElements',
    ]) {
      const draw = proto[method]
      proto[method] = function (...args) {
        window.draws++
        return draw.apply(this, args)
      }
    }
    for (const method of [
      'compressedTexImage2D',
      'compressedTexSubImage2D',
      'texSubImage2D',
      'texImage2D',
    ]) {
      const upload = proto[method]
      proto[method] = function (...args) {
        const sub = method.includes('SubImage')
        const level = args[1],
          format = args[sub ? 6 : 2],
          width = args[sub ? 4 : 3],
          height = args[sub ? 5 : 4]
        const bytes = args.find(ArrayBuffer.isView)?.byteLength
        if (bytes && width === height && width === 2048 >> level && level >= 0 && level < 12) {
          window.uploads.push({ level, format, width, bytes })
        }
        return upload.apply(this, args)
      }
    }
  }, hidden)
}

export const astc = 'WEBGL_compressed_texture_astc',
  bc7 = 'EXT_texture_compression_bptc',
  etc2 = 'WEBGL_compressed_texture_etc'

export async function checkLighting(page) {
  const { lighting, extensions, uploads, error } = await page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    return {
      lighting: window.__habitat.stage.lighting,
      extensions: gl.getSupportedExtensions(),
      uploads: window.uploads,
      error: gl.getError(),
    }
  })
  assert.equal(error, 0, 'WebGL error after lightmap upload')
  const format = extensions.includes(astc)
    ? 'ASTC'
    : extensions.includes(bc7)
      ? 'BC7'
      : extensions.includes(etc2)
        ? 'ETC2'
        : 'RGBA8'
  assert.equal(lighting.format, format)
  assert.equal(lighting.size, 2048)
  assert.equal(lighting.mipLevels, 12)
  assert.equal(lighting.channel, 1)
  assert.equal(lighting.courtyard[0], 2048)
  assert.ok(lighting.courtyard[1] > 0 && lighting.courtyard[1] <= 2048)
  const channels = { ASTC: 0x93b0, BC7: 0x8e8c, ETC2: 0x9278, RGBA8: 0x1908 }
  const chain = uploads.filter(
    (u) => u.format === channels[format] || (format === 'RGBA8' && u.format === 0x8058),
  )
  let bytes = 0
  for (let level = 0; level < 12; level++) {
    const width = 2048 >> level
    const size = format === 'RGBA8' ? width ** 2 * 4 : Math.ceil(width / 4) ** 2 * 16
    assert.ok(
      chain.some((u) => u.level === level && u.width === width && u.bytes === size),
      format + ' mip ' + level + ' missing from WebGL uploads: ' + JSON.stringify(uploads.slice(-17)),
    )
    bytes += size
  }
  return {
    ...lighting,
    uploadBytesPerMap: bytes,
    supported: [astc, bc7, etc2].filter((ext) => extensions.includes(ext)),
  }
}

/** Fail one of two parallel image batches. Count successful allocations
 * and their releases even if the remaining assets finish later. */
export async function failedImage(browser, origin, filename) {
  const p = await browser.newPage({ locale: 'zh-CN' })
  try {
    p.setDefaultTimeout(10000)
    await p.addInitScript(() => {
      const create = window.createImageBitmap
      const close = ImageBitmap.prototype.close
      const live = new Set()
      window.bitmaps = { created: 0, closed: 0, failed: 0 }
      window.createImageBitmap = async function (...args) {
        try {
          const image = await create.apply(window, args)
          live.add(image)
          window.bitmaps.created++
          return image
        } catch (error) {
          window.bitmaps.failed++
          throw error
        }
      }
      ImageBitmap.prototype.close = function () {
        if (live.delete(this)) window.bitmaps.closed++
        return close.call(this)
      }
    })
    await p.route('**/habitat/' + filename, (route) =>
      route.fulfill({ status: 200, contentType: 'image/webp', body: 'broken image' }),
    )
    await p.goto(origin + '/habitat.html')
    await p.waitForFunction(() => document.querySelector('#loading').textContent.includes('无法打开'))
    await p.waitForFunction(
      () =>
        window.bitmaps.failed === 1 && window.bitmaps.created === 13 && window.bitmaps.closed === 13,
    )
    await p.click('#table')
    await p.locator('#ledger-table [data-id=camera]').waitFor({ state: 'visible' })
    return { filename, ...(await p.evaluate(() => window.bitmaps)) }
  } finally {
    await p.close()
  }
}

export async function instrumentLifetime(page) {
  await page.addInitScript(() => {
    // Count WebGL handles, not an estimated VRAM total. Weak sets do
    // not pin deleted or unreachable allocations during the probe.
    window.liveGL = {}
    const proto = WebGL2RenderingContext.prototype
    for (const key of [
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
    ]) {
      const live = new WeakSet()
      const create = proto['create' + key],
        remove = proto['delete' + key]
      window.liveGL[key] = 0
      proto['create' + key] = function (...args) {
        const handle = create.apply(this, args)
        if (handle) {
          live.add(handle)
          window.liveGL[key]++
        }
        return handle
      }
      proto['delete' + key] = function (handle) {
        if (live.delete(handle)) window.liveGL[key]--
        return remove.call(this, handle)
      }
    }
    window.frameRequests = 0
    const original = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      window.frameRequests++
      return original(callback)
    }
  })
}

/** Read only counters after settling. waitForFunction itself can use rAF, so
 * the timed window contains no polling, screenshot or synthetic events. */
export async function measureQuiet(page) {
  await waitForHabitat(page)
  const sample = () =>
    page.evaluate(() => ({
      time: performance.now(),
      requests: window.frameRequests,
      draws: window.draws,
      frames: window.__habitat.stage.metrics.frames,
    }))
  const before = await sample()
  await page.waitForTimeout(1100)
  const after = await sample()
  const delta = {
    ms: after.time - before.time,
    requests: after.requests - before.requests,
    draws: after.draws - before.draws,
    frames: after.frames - before.frames,
  }
  assert.ok(delta.ms >= 1000)
  for (const k of ['requests', 'draws', 'frames']) assert.equal(delta[k], 0, JSON.stringify(delta))
  return delta
}
