// Reproduce the compact six-face, three-mip environment asset from Forma's
// actual modern room probe. Start Vite first; override FORMA_BAKE_URL when the
// server is not on localhost:5173. This runs locally with installed Chrome.
// Its floating point pixels depend on the GPU/driver, so compare screenshots
// when rebaking rather than treating hashes across devices as equivalent.
import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  page.on('console', (msg) => console.log(msg.text()))
  await page.goto(process.env.FORMA_BAKE_URL ?? 'http://127.0.0.1:5173/')
  const result = await page.evaluate(async () => {
    const THREE = await import('/node_modules/.vite/deps/three.js')
    const [
      { createHabitatInterior },
      { daylightProbe },
      { decodeImage },
      { unpackGeometry },
      { decodeVessel },
    ] = await Promise.all([
      import('/src/habitat/interior.ts'),
      import('/src/spatial/daylight.ts'),
      import('/src/studio/world-assets.ts'),
      import('/src/spatial/packed-geometry.ts'),
      import('/src/spatial/window-bay.ts'),
    ])
    const resource = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer())
    const image = async (path) =>
      createImageBitmap(
        new Blob([await resource(path)], {
          type: path.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
        }),
        { colorSpaceConversion: 'none', premultiplyAlpha: 'none' },
      )
    const [oak, art, vessel, glaze, normal, walnut, polish, grain] = await Promise.all([
      resource('/habitat/oak.webp').then((b) => decodeImage(b, 1280)),
      resource('/habitat/art.webp').then((b) => decodeImage(b, 512)),
      resource('/habitat/vase.fgp')
        .then((b) => unpackGeometry(b, 'mesh'))
        .then(decodeVessel),
      image('/objects/vase.jpg'),
      image('/objects/vase-normal.jpg'),
      image('/habitat/walnut.webp'),
      image('/habitat/polish.webp'),
      image('/habitat/polish-normal.webp'),
    ])
    const assets = { oak, art, vessel, glaze, normal, deskMaps: { walnut, polish, grain } }
    const room = createHabitatInterior(
      {
        w: 6.4,
        d: 6,
        clearance: 0,
        obstacles: [],
        route: [],
        enclosure: { height: 3.45, windowWall: 'back', doorwayWall: 'none' },
      },
      assets,
      true,
    )
    const canvas = document.createElement('canvas'),
      context = canvas.getContext('webgl2', { antialias: true, alpha: false })
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
    const target = daylightProbe(renderer, room.room.group, 6.4, 6)
    if (!target) throw Error('No floating point target')
    const gl = renderer.getContext(),
      frames = renderer.properties.get(target).__webglFramebuffer,
      levels = frames[0].length
    const all = []
    for (let face = 0; face < 6; face++)
      for (let mip = 3; mip < levels; mip++) {
        const side = target.width >> mip,
          px = new Float32Array(side * side * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, frames[face][mip])
        gl.readPixels(0, 0, side, side, gl.RGBA, gl.FLOAT, px)
        const err = gl.getError()
        if (err) throw Error('readPixels ' + err)
        const half = new Uint16Array(px.length)
        for (let k = 0; k < px.length; k++) half[k] = THREE.DataUtils.toHalfFloat(px[k])
        all.push(new Uint8Array(half.buffer))
      }
    const pixels = new Uint8Array(all.reduce((n, v) => n + v.length, 0))
    let offset = 0
    for (const chunk of all) {
      pixels.set(chunk, offset)
      offset += chunk.length
    }
    const bytes = pixels
    let binary = ''
    for (let k = 0; k < bytes.length; k += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(k, k + 0x8000))
    const meta = {
      width: target.width,
      height: target.height,
      format: target.texture.format,
      type: target.texture.type,
      mapping: target.texture.mapping,
      colorSpace: target.texture.colorSpace,
      flipY: target.texture.flipY,
      minFilter: target.texture.minFilter,
      magFilter: target.texture.magFilter,
      mag: target.texture.magFilter,
      mipmaps: target.texture.generateMipmaps,
      bytes: bytes.length,
    }
    target.dispose()
    room.dispose()
    renderer.dispose()
    for (const b of [oak, art, glaze, normal, walnut, polish, grain]) if ('close' in b) b.close()
    return { meta, data: btoa(binary) }
  })
  const raw = Buffer.from(result.data, 'base64'),
    compressed = gzipSync(raw, { level: 9 })
  await writeFile('public/plugins/world-coastal-valley/reflection-32.f16z', compressed)
  console.log(result.meta, 'gzip', compressed.length)
} finally {
  await browser.close()
}
