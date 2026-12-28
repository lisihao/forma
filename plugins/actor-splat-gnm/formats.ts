import { inspectSpz } from './protocol'
import { unzipSync } from 'three/addons/libs/fflate.module.js'

type Kind = 'spz' | 'ply' | 'splat' | 'sog' | 'rad'
export function splatKind(name: string): Kind {
  const ext = /\.([^.]+)$/.exec(name)?.[1].toLowerCase()
  if (ext === 'spz' || ext === 'ply' || ext === 'splat' || ext === 'sog' || ext === 'rad') return ext
  throw Error('不支持的 Splat 文件格式')
}
export function sparkFileType(spark: typeof import('@sparkjsdev/spark'), kind: Kind) {
  return {
    spz: spark.SplatFileType.SPZ,
    ply: spark.SplatFileType.PLY,
    splat: spark.SplatFileType.SPLAT,
    sog: spark.SplatFileType.PCSOGSZIP,
    rad: spark.SplatFileType.RAD,
  }[kind]
}
const inspected = new WeakMap<File, number>()
const decoder = new TextDecoder('utf-8', { fatal: true })
function checkedCount(count: number, limit: number) {
  if (!Number.isSafeInteger(count) || count < 1 || count > limit)
    throw Error('Splat 点数无效或超出上限')
  return count
}
function inspectSplat(bytes: Uint8Array, limit: number) {
  if (!bytes.length || bytes.length % 32) throw Error('无效 .splat 长度')
  const count = checkedCount(bytes.length / 32, limit),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < bytes.length; i += 32) {
    for (let k = 0; k < 6; k++) {
      const v = view.getFloat32(i + k * 4, true)
      if (!Number.isFinite(v) || (k >= 3 && v <= 0)) throw Error('无效 .splat 点数据')
    }
    if (!(bytes[i + 28] || bytes[i + 29] || bytes[i + 30] || bytes[i + 31]))
      throw Error('无效 .splat 旋转')
  }
  return count
}
function inspectPly(bytes: Uint8Array, limit: number) {
  const prefix = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 65536)))
  const match = /(?:^|\n)end_header\r?\n/.exec(prefix)
  if (!match || (!prefix.startsWith('ply\n') && !prefix.startsWith('ply\r\n')))
    throw Error('无效 PLY 头')
  const end = match.index + match[0].length
  const lines = prefix.slice(0, end).trim().split(/\r?\n/)
  if (lines[1] !== 'format binary_little_endian 1.0') throw Error('仅支持二进制小端 Gaussian PLY')
  let count = 0,
    vertex = false,
    stride = 0
  const floats: { offset: number; size: number }[] = []
  const names = new Set<string>(),
    sizes: Record<string, number> = {
      char: 1,
      uchar: 1,
      int8: 1,
      uint8: 1,
      short: 2,
      ushort: 2,
      int16: 2,
      uint16: 2,
      int: 4,
      uint: 4,
      int32: 4,
      uint32: 4,
      float: 4,
      float32: 4,
      double: 8,
      float64: 8,
    }
  for (const line of lines.slice(2)) {
    const p = line.trim().split(/\s+/)
    if (p[0] === 'element') {
      if (p[1] !== 'vertex' || vertex || !/^\d+$/.test(p[2] || '')) throw Error('不支持的 PLY 元素')
      vertex = true
      count = checkedCount(Number(p[2]), limit)
    } else if (p[0] === 'property') {
      if (!vertex || p.length !== 3 || !sizes[p[1]] || names.has(p[2])) throw Error('无效 PLY 属性')
      names.add(p[2])
      if (['float', 'float32', 'double', 'float64'].includes(p[1]))
        floats.push({ offset: stride, size: sizes[p[1]] })
      stride += sizes[p[1]]
    } else if (!['comment', 'obj_info', 'end_header'].includes(p[0])) throw Error('无效 PLY 头')
  }
  for (const name of [
    'x',
    'y',
    'z',
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
  ])
    if (!names.has(name)) throw Error('PLY 缺少 Gaussian 属性')
  if (!stride || stride > 1024 || end + stride * count !== bytes.length) throw Error('PLY 数据长度不符')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < count; i++)
    for (const field of floats) {
      const pos = end + i * stride + field.offset
      if (!Number.isFinite(field.size === 4 ? view.getFloat32(pos, true) : view.getFloat64(pos, true)))
        throw Error('无效 PLY 点数据')
    }
  return count
}
function inspectWebp(b: Uint8Array) {
  if (b.length < 30) throw Error('无效 SOG 纹理')
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const tag = (start: number, text: string) =>
    [...text].every((c, i) => b[start + i] === c.charCodeAt(0))
  if (!tag(0, 'RIFF') || !tag(8, 'WEBP') || v.getUint32(4, true) + 8 !== b.length)
    throw Error('无效 SOG 纹理')
  let width = 0,
    height = 0
  if (tag(12, 'VP8X')) {
    width = 1 + b[24] + (b[25] << 8) + (b[26] << 16)
    height = 1 + b[27] + (b[28] << 8) + (b[29] << 16)
  } else if (tag(12, 'VP8 ') && b[23] === 0x9d && b[24] === 1 && b[25] === 0x2a) {
    width = v.getUint16(26, true) & 0x3fff
    height = v.getUint16(28, true) & 0x3fff
  } else if (tag(12, 'VP8L') && b[20] === 0x2f) {
    const bits = v.getUint32(21, true)
    width = (bits & 0x3fff) + 1
    height = ((bits >>> 14) & 0x3fff) + 1
  }
  if (!width || !height || width > 4096 || height > 4096 || width * height > 16_777_216)
    throw Error('SOG 纹理尺寸无效或超限')
}
function inspectSog(bytes: Uint8Array, limit: number) {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4)
    throw Error('无效 SOG 压缩包')
  let expanded = 0,
    entries = 0
  const seen = new Set<string>()
  const files = unzipSync(bytes, {
    filter: (entry) => {
      if (
        ++entries > 32 ||
        seen.has(entry.name) ||
        !/^[A-Za-z0-9_.-]+$/.test(entry.name) ||
        entry.name === '.' ||
        entry.name === '..' ||
        ![0, 8].includes(entry.compression)
      )
        throw Error('无效 SOG 条目')
      seen.add(entry.name)
      expanded += entry.originalSize
      if (expanded > 128_000_000 || entry.originalSize > 64_000_000) throw Error('SOG 解压超限')
      return true
    },
  })
  if (!files['meta.json'] || files['meta.json'].length > 65536) throw Error('SOG 缺少元数据')
  const meta = JSON.parse(decoder.decode(files['meta.json']))
  if (meta.version !== undefined && meta.version !== 1 && meta.version !== 2)
    throw Error('不支持的 SOG 版本')
  const count = checkedCount(meta.version === 2 ? meta.count : meta.means?.shape?.[0], limit)
  const required = ['means', 'scales', 'quats', 'sh0']
  for (const key of [...required, ...(meta.shN ? ['shN'] : [])]) {
    const part = meta[key]
    if (!part || !Array.isArray(part.files) || !part.files.length || part.files.length > 4)
      throw Error('无效 SOG 元数据')
    for (const name of part.files) {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]+\.webp$/i.test(name) || !files[name])
        throw Error('SOG 必须包含全部本地纹理')
      inspectWebp(files[name])
    }
  }
  return count
}
export async function inspectSplatFile(
  file: File,
  limit = 250_000,
  signal?: AbortSignal,
): Promise<number> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000)
    throw Error('Splat 点数上限必须在 1–1000000 之间')
  if (!file.size || file.size > 128_000_000) throw Error('Splat 文件必须在 128MB 以内')
  const kind = splatKind(file.name)
  signal?.throwIfAborted()
  const cached = inspected.get(file)
  if (cached !== undefined) return checkedCount(cached, limit)
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal?.throwIfAborted()
  let count: number
  if (kind === 'spz') count = await inspectSpz(bytes, limit)
  else if (kind === 'splat') count = inspectSplat(bytes, limit)
  else if (kind === 'ply') count = inspectPly(bytes, limit)
  else if (kind === 'sog') count = inspectSog(bytes, limit)
  else {
    const spark = await import('@sparkjsdev/spark')
    const paged = new spark.PagedSplats({ fileBytes: bytes, fileType: spark.SplatFileType.RAD })
    try {
      const { meta, chunksStart } = await paged.getRadMeta()
      count = checkedCount(meta.count, limit)
      if (
        !Array.isArray(meta.chunks) ||
        !meta.chunks.length ||
        meta.chunks.some(
          (c) =>
            c.filename !== undefined ||
            !Number.isSafeInteger(c.offset) ||
            c.offset < 0 ||
            !Number.isSafeInteger(c.bytes) ||
            c.bytes < 1 ||
            chunksStart + c.offset + c.bytes > bytes.length,
        )
      )
        throw Error('RAD 必须是完整单文件，不支持外部 chunk')
    } finally {
      paged.dispose()
    }
  }
  signal?.throwIfAborted()
  // Spark's decoding worker is available in browsers; perform the real decode before selection.
  if (kind !== 'spz' && typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    const spark = await import('@sparkjsdev/spark')
    const packed = new spark.PackedSplats({
      fileBytes: bytes,
      fileType: sparkFileType(spark, kind),
      fileName: file.name,
      maxSplats: count,
      nonLod: true,
    })
    try {
      await packed.initialized
      signal?.throwIfAborted()
      if (packed.getNumSplats() !== count) throw Error('Splat 解码点数不一致')
    } finally {
      packed.dispose()
    }
  }
  signal?.throwIfAborted()
  inspected.set(file, count)
  return count
}
