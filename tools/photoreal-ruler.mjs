/**
 * Screenshot ruler. Measurements use gamma-encoded sRGB after compositing alpha
 * over white. Area downsampling limits the long edge to 960 pixels. Y is
 * 0.299R+0.587G+0.114B (0..255); percentiles use linear interpolation.
 * over: any RGB >=250 (%); d40: Y<40 (%); p5/p50/p95: Y (0..255).
 * S50/S90: HSV saturation (%) for 25<Y<245. darkA/darkB: mean CIE
 * Lab D65 a-star and b-star for Y<40, including black. hf50: median population standard
 * deviation of the four-neighbour Y Laplacian in complete 48x48 tiles;
 * flat: percentage of those tiles with standard deviation <3. Edges use
 * reflected neighbours. hf50/flat and empty color subsets are null when no
 * samples exist. Pixel counts and tile counts are supplied for interpretation.
 * This is a documented approximation of the reference method, not an OpenCV
 * bit-exact implementation; do not mix values without checking differences.
 */
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { crc32, inflateSync } from 'node:zlib'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const run = promisify(execFile)
const maxPixels = 40_000_000

/** Decode non-interlaced 8-bit RGB/RGBA/gray/gray-alpha PNGs. */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer)
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) throw Error('Not a PNG file')
  let offset = 8,
    width,
    height,
    channels,
    idat = [],
    ended = false,
    seenHeader = false
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) throw Error('Truncated PNG chunk')
    const len = buffer.readUInt32BE(offset),
      end = offset + 12 + len
    if (end > buffer.length) throw Error('Truncated PNG chunk data')
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + len)
    if (crc32(buffer.subarray(offset + 4, offset + 8 + len)) !== buffer.readUInt32BE(offset + 8 + len))
      throw Error(`PNG ${type} CRC mismatch`)
    if (!seenHeader && type !== 'IHDR') throw Error('PNG missing IHDR')
    if (type === 'IHDR') {
      if (seenHeader || len !== 13) throw Error('Invalid PNG IHDR')
      seenHeader = true
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[data[9]]
      if (!width || !height || width * height > maxPixels)
        throw Error('Invalid or oversized PNG dimensions')
      if (data[8] !== 8 || !channels || data[10] || data[11] || data[12])
        throw Error(
          'Unsupported PNG: require non-interlaced 8-bit RGB, RGBA, grayscale or grayscale-alpha',
        )
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') {
      if (len) throw Error('Invalid PNG IEND')
      ended = true
      break
    } else if (type === 'tRNS') throw Error('Unsupported PNG tRNS transparency')
    else if (type.charCodeAt(0) >= 65 && type.charCodeAt(0) <= 90 && type !== 'PLTE')
      throw Error(`Unsupported critical PNG chunk ${type}`)
    offset = end
  }
  if (!ended || !idat.length) throw Error('Incomplete PNG: missing image data or IEND')
  const stride = width * channels,
    expected = (stride + 1) * height
  let raw
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected })
  } catch (e) {
    throw Error(`Invalid PNG compressed data: ${e.message}`)
  }
  if (raw.length !== expected) throw Error('Invalid PNG scanline length')
  const decoded = Buffer.alloc(stride * height),
    rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    if (filter > 4) throw Error(`Invalid PNG filter ${filter}`)
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x,
        left = x >= channels ? decoded[i - channels] : 0,
        up = y ? decoded[i - stride] : 0,
        ul = y && x >= channels ? decoded[i - stride - channels] : 0
      let prediction = 0
      if (filter === 1) prediction = left
      if (filter === 2) prediction = up
      if (filter === 3) prediction = Math.floor((left + up) / 2)
      if (filter === 4) {
        const p = left + up - ul,
          a = Math.abs(p - left),
          b = Math.abs(p - up),
          c = Math.abs(p - ul)
        prediction = a <= b && a <= c ? left : b <= c ? up : ul
      }
      decoded[i] = (raw[y * (stride + 1) + 1 + x] + prediction) & 255
    }
    for (let x = 0; x < width; x++) {
      const i = y * stride + x * channels,
        j = (y * width + x) * 4
      if (channels < 3) {
        rgba[j] = rgba[j + 1] = rgba[j + 2] = decoded[i]
        rgba[j + 3] = channels === 2 ? decoded[i + 1] : 255
      } else {
        rgba[j] = decoded[i]
        rgba[j + 1] = decoded[i + 1]
        rgba[j + 2] = decoded[i + 2]
        rgba[j + 3] = channels === 4 ? decoded[i + 3] : 255
      }
    }
  }
  return { width, height, data: rgba }
}

/** Load PNG, or JPEG through macOS's existing sips utility when available. */
export async function loadImage(path) {
  try {
    const bytes = await readFile(path)
    if (bytes.subarray(0, 8).equals(signature)) return decodePng(bytes)
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw Error('Unsupported image: expected PNG or JPEG')
    const tmp = await mkdtemp(join(tmpdir(), 'forma-ruler-'))
    try {
      const out = join(tmp, 'decoded.png')
      try {
        await run('sips', ['-s', 'format', 'png', resolve(path), '--out', out], {
          maxBuffer: 1024 * 1024,
        })
      } catch (e) {
        throw Error(`JPEG conversion failed (macOS sips required): ${e.message}`)
      }
      return decodePng(await readFile(out))
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  } catch (e) {
    throw Error(`${path}: ${e.message}`, { cause: e })
  }
}

function percentile(a, p) {
  if (!a.length) return null
  const n = (a.length - 1) * p,
    i = Math.floor(n),
    f = n - i
  return a[i] * (1 - f) + a[Math.min(i + 1, a.length - 1)] * f
}
function linear(v) {
  v /= 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
function labAB(r, g, b) {
  r = linear(r)
  g = linear(g)
  b = linear(b)
  const f = (v) => (v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116)
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
  return [500 * (x - y), 200 * (y - z)]
}
function resize(image) {
  const { width: w, height: h, data } = image
  const scale = Math.min(1, 960 / Math.max(w, h)),
    width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale))
  const out = new Float64Array(width * height * 3)
  // Integrate each output pixel's rectangular footprint in source coordinates.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const x0 = (x * w) / width,
        x1 = ((x + 1) * w) / width,
        y0 = (y * h) / height,
        y1 = ((y + 1) * h) / height
      let r = 0,
        g = 0,
        b = 0,
        weight = 0
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++)
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wt =
              (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy)),
            i = (sy * w + sx) * 4,
            alpha = data[i + 3] / 255
          r += (data[i] * alpha + 255 * (1 - alpha)) * wt
          g += (data[i + 1] * alpha + 255 * (1 - alpha)) * wt
          b += (data[i + 2] * alpha + 255 * (1 - alpha)) * wt
          weight += wt
        }
      const i = (y * width + x) * 3
      out[i] = r / weight
      out[i + 1] = g / weight
      out[i + 2] = b / weight
    }
  return { width, height, data: out }
}

/** Measure an RGBA 8-bit image; returns JSON-serializable values and counts. */
export function measureImage(image) {
  if (
    !image ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width <= 0 ||
    image.height <= 0 ||
    image.width * image.height > maxPixels ||
    !(image.data instanceof Uint8Array) ||
    image.data.length !== image.width * image.height * 4
  )
    throw Error('Expected a bounded, nonempty RGBA Uint8Array and matching dimensions')
  const { width, height, data } = resize(image),
    count = width * height,
    ys = new Float64Array(count),
    lum = [],
    sat = [],
    tiles = []
  let over = 0,
    dark = 0,
    da = 0,
    db = 0
  for (let i = 0; i < count; i++) {
    const r = data[i * 3],
      g = data[i * 3 + 1],
      b = data[i * 3 + 2],
      y = (299 * r + 587 * g + 114 * b) / 1000,
      max = Math.max(r, g, b),
      min = Math.min(r, g, b)
    ys[i] = y
    lum.push(y)
    if (max >= 250) over++
    if (y < 40) {
      dark++
      const [a, bb] = labAB(r, g, b)
      da += a
      db += bb
    }
    if (y > 25 && y < 245) sat.push(max ? (100 * (max - min)) / max : 0)
  }
  const reflect = (v, size) => (size === 1 ? 0 : v < 0 ? 1 : v >= size ? size - 2 : v)
  for (let y = 0; y + 48 <= height; y += 48)
    for (let x = 0; x + 48 <= width; x += 48) {
      let sum = 0,
        sq = 0
      for (let yy = y; yy < y + 48; yy++)
        for (let xx = x; xx < x + 48; xx++) {
          const l =
            ys[yy * width + reflect(xx - 1, width)] +
            ys[yy * width + reflect(xx + 1, width)] +
            ys[reflect(yy - 1, height) * width + xx] +
            ys[reflect(yy + 1, height) * width + xx] -
            4 * ys[yy * width + xx]
          sum += l
          sq += l * l
        }
      tiles.push(Math.sqrt(Math.max(0, sq / 2304 - (sum / 2304) ** 2)))
    }
  for (const values of [lum, sat, tiles]) values.sort((x, y) => x - y)
  return {
    width,
    height,
    pixels: count,
    over: (100 * over) / count,
    d40: (100 * dark) / count,
    p5: percentile(lum, 0.05),
    p50: percentile(lum, 0.5),
    p95: percentile(lum, 0.95),
    S50: percentile(sat, 0.5),
    S90: percentile(sat, 0.9),
    darkA: dark ? da / dark : null,
    darkB: dark ? db / dark : null,
    hf50: percentile(tiles, 0.5),
    flat: tiles.length ? (100 * tiles.filter((v) => v < 3).length) / tiles.length : null,
    samples: { saturation: sat.length, dark, tiles: tiles.length },
  }
}
export async function measureFile(path) {
  return measureImage(await loadImage(path))
}

async function main(paths) {
  if (!paths.length) {
    console.error('Usage: node tools/photoreal-ruler.mjs IMAGE [IMAGE ...]')
    process.exitCode = 2
    return
  }
  const results = []
  for (const path of paths) {
    try {
      results.push({ file: path, metrics: await measureFile(path) })
    } catch (e) {
      results.push({ file: path, error: e.message })
      process.exitCode = 1
    }
  }
  console.log(JSON.stringify({ version: 1, results }, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main(process.argv.slice(2))
