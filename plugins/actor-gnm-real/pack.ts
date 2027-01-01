/** GNR1 is the fitted, dressed mesh. It has no source PCA tables or intact
 * unclothed body. No untrusted code, URLs or model plugins are deserialized. */
type Channel = { name: string; scale: number; count: number }
type Header = {
  version: number
  source: string
  vertices: number
  skin: number
  parents: number[]
  bones: string[]
  control: number[]
  driver: number[]
  fraction: number[]
  ranges: [string, number, number][]
  tables: Record<string, [number, number, string]>
  fingertip: number
  scalp: number[]
  upper: number[][]
  lower: number[][]
  dials: Channel[]
  expressions: Channel[]
}
type Field = Channel & { runs: Uint16Array; xyz: Int16Array }
function valid(condition: boolean): asserts condition {
  if (!condition) throw Error('GNM 模型数据不完整或版本不兼容')
}
export function decodePack(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  valid(bytes.length >= 12 && view.getUint32(0) === 0x474e5231)
  const size = view.getUint32(4, true),
    base = 8 + Math.ceil(size / 4) * 4
  valid(size <= 100_000 && base < bytes.length)
  const h: Header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + size)))
  const n = h.vertices
  valid(
    h.version === 1 &&
      Number.isInteger(n) &&
      n < 65535 &&
      n > h.skin &&
      h.skin > 0 &&
      h.bones.length === 88 &&
      h.parents.length === 64 &&
      h.dials.length >= 16 &&
      h.dials.length <= 24 &&
      h.expressions.length >= 16 &&
      h.expressions.length <= 32,
  )
  // Production static packs can be slices with a non-aligned original offset.
  const data = bytes.byteOffset % 4 ? new Uint8Array(bytes) : bytes
  function read<T extends Uint8Array | Uint16Array | Float32Array | Int16Array>(
    key: string,
    kind: string,
    ctor: { new (b: ArrayBufferLike, offset: number, n: number): T; BYTES_PER_ELEMENT: number },
    length?: number,
  ) {
    const [offset, len, type] = h.tables[key] ?? []
    valid(
      Number.isInteger(offset) &&
        offset >= 0 &&
        Number.isInteger(len) &&
        len > 0 &&
        type === kind &&
        (length == null || length === len) &&
        base + offset + len * ctor.BYTES_PER_ELEMENT <= data.byteLength,
    )
    return new ctor(data.buffer, data.byteOffset + base + offset, len)
  }
  const pairs = read('pairs', 'u2', Uint16Array)
  valid(!(pairs.length % 2) && pairs.every((i) => i < h.skin))
  const positionField = read('position', 'i2', Int16Array, n * 3)
  const positions = Float32Array.from(positionField, (v, i) => v / 32000 + (i % 3 === 1 ? 0.9 : 0))
  const stream = read('triangle_deltas', 'u1', Uint8Array)
  const length = h.ranges.reduce((sum, r) => sum + r[2], 0)
  valid(Number.isInteger(length) && length > 0 && length <= stream.length)
  const triangles = new Uint16Array(length)
  let cursor = 0
  for (let i = 0; i < length; i++) {
    let code = 0,
      shift = 0,
      b
    do {
      valid(cursor < stream.length && shift <= 14)
      b = stream[cursor++]
      code |= (b & 127) << shift
      shift += 7
    } while (b & 128)
    const value = (i >= 6 ? triangles[i - 6] : 0) + ((code >>> 1) ^ -(code & 1))
    valid(value >= 0 && value < n)
    triangles[i] = value
  }
  valid(cursor === stream.length)
  const palette = read('palette', 'u1', Uint8Array)
  const binding = read('indices', 'u2', Uint16Array, n)
  const w = read('weights', 'u1', Uint8Array, n * 3)
  const indices = new Uint8Array(n * 4),
    weights = new Uint8Array(n * 4)
  for (let i = 0; i < n; i++) {
    const k = 4 * binding[i]
    valid(k + 4 <= palette.length)
    for (let a = 0; a < 4; a++) {
      indices[4 * i + a] = palette[k + a]
      weights[4 * i + a] = a < 3 ? w[i * 3 + a] : 255 - w[i * 3] - w[i * 3 + 1] - w[i * 3 + 2]
    }
  }
  const joints = read('joints', 'f4', Float32Array, 64 * 3)
  const deltas = read('joint_delta', 'f4', Float32Array, 64 * 3 * h.dials.length)
  valid(
    indices.every((v) => v < 88) && positions.every(Number.isFinite) && triangles.every((i) => i < n),
  )
  for (let i = 0; i < n * 4; i += 4)
    valid(weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3] === 255)
  let offset = 0
  for (const [, start, count] of h.ranges) {
    valid(start === offset && count > 0 && !(count % 3))
    offset += count
  }
  valid(
    offset === triangles.length &&
      [
        'knit',
        'slacks',
        'leather',
        'satin',
        'hosiery',
        'patent',
        'shoulders',
        'skin',
        'eye',
        'cornea',
      ].every((k) => h.ranges.some((r) => r[0] === k)),
  )
  function field(c: Channel, max: number): Field {
    const runs = read(c.name + '.runs', 'u2', Uint16Array)
    const xyz = read(c.name + '.xyz', 'i2', Int16Array, c.count * 3)
    valid(Number.isFinite(c.scale) && c.scale > 0 && !(runs.length % 2))
    let sum = 0
    for (let i = 0; i < runs.length; i += 2) {
      valid(runs[i] + runs[i + 1] <= max)
      sum += runs[i + 1]
    }
    valid(sum === c.count)
    return { ...c, runs, xyz }
  }
  return {
    h,
    positions,
    triangles,
    weights,
    indices,
    joints,
    deltas,
    pairs,
    scalp: read('scalp_radii', 'u2', Uint16Array, 144 * 85),
    uv: read('uv', 'u2', Uint16Array, n * 2),
    surface: read('field', 'u1', Uint8Array, n * 4),
    dials: h.dials.map((c) => field(c, pairs.length / 2 + n - h.skin)),
    expressions: h.expressions.map((c) => field(c, h.skin)),
  }
}
export type Pack = ReturnType<typeof decodePack>
function applyField(dst: Float32Array, field: Field, gain: number, pairs?: Uint16Array, skin = 0) {
  const { runs, xyz, scale } = field,
    w = gain * scale
  let k = 0
  for (let a = 0; a < runs.length; a += 2) {
    const end = runs[a] + runs[a + 1]
    for (let i = runs[a]; i < end; i++) {
      const x = w * xyz[k++],
        y = w * xyz[k++],
        z = w * xyz[k++]
      const pair = pairs && 2 * i < pairs.length
      const t = 3 * (pairs ? (pair ? pairs[2 * i] : i + skin - pairs.length / 2) : i)
      dst[t] += x
      dst[t + 1] += y
      dst[t + 2] += z
      if (pair) {
        const u = 3 * pairs[2 * i + 1]
        if (u !== t) {
          dst[u] -= x
          dst[u + 1] += y
          dst[u + 2] += z
        }
      }
    }
  }
}
export function projectIdentity(pack: Pack, morphs: Record<string, number>) {
  const rest = pack.positions.slice(),
    joints = pack.joints.slice()
  for (const [idx, c] of pack.dials.entries()) {
    const weight = Math.min(1, Math.max(-1, morphs[c.name] ?? 0))
    if (!weight) continue
    applyField(rest, c, weight, pack.pairs, pack.h.skin)
    for (let i = 0; i < joints.length; i++) joints[i] += weight * pack.deltas[idx * joints.length + i]
  }
  return { rest, joints }
}
export function express(
  pack: Pack,
  rest: Float32Array,
  output: Float32Array,
  values: Record<string, number>,
) {
  output.set(rest.subarray(0, pack.h.skin * 3))
  for (const c of pack.expressions) {
    const w = values[c.name]
    if (w) applyField(output, c, Math.max(-1, Math.min(1, w)))
  }
}
