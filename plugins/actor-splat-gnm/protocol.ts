/** A deliberately bounded subset: SPZ's gzip versions 1–3. */
export async function inspectSpz(bytes: Uint8Array, limit = 250_000): Promise<number> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000)
    throw Error('SPZ 点数上限必须在 1–1000000 之间')
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length < 18 ||
    bytes.length > 128_000_000 ||
    bytes[0] !== 31 ||
    bytes[1] !== 139
  )
    throw Error('仅支持 gzip SPZ v1–3')
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader()
  let total = 0,
    expected = 0,
    count = 0
  const header = new Uint8Array(16)
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (total < 16) header.set(value.subarray(0, Math.min(value.length, 16 - total)), total)
      total += value.length
      if (!expected && total >= 16) {
        const view = new DataView(header.buffer)
        const version = view.getUint32(4, true)
        count = view.getUint32(8, true)
        const degree = header[12]
        if (
          view.getUint32(0, true) !== 0x5053474e ||
          version < 1 ||
          version > 3 ||
          !count ||
          count > 1_000_000 ||
          degree > 3 ||
          header[13] > 24 ||
          (header[14] & ~1) !== 0
        )
          throw Error('无效或超限 SPZ 头')
        if (count > limit)
          throw new RangeError('SPZ 点数超限，当前最多 ' + limit.toLocaleString('zh-CN') + ' 点。')
        const sh = [0, 9, 24, 45][degree]
        expected = 16 + count * ((version === 1 ? 6 : 9) + 1 + 3 + 3 + (version === 3 ? 4 : 3) + sh)
      }
      if (total > (expected || 16 + limit * 65)) throw Error('SPZ 解压数据超限或含多余数据')
    }
    if (!expected || total !== expected) throw Error('SPZ 数据不完整')
    return count
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export type BoneName = 'torso' | 'head' | 'rightUpperArm' | 'rightForearm' | 'rightHand'
export type Runs = [number, number, number][]
export type Expression = number | { strength: number; weights: Runs; delta: [number, number, number] }
export type SplatRig = {
  format: 'forma.splat-companion.v1'
  count: number
  attribution: { author: string; license: string; source?: string }
  palm?: [number, number, number]
  bones: { name: BoneName; pivot: [number, number, number]; weights: Runs }[]
  expressions?: Partial<Record<'jawOpen' | 'eyeBlink' | 'mouthSmile' | 'browInnerUp', Expression>>
}
const names = new Set(['torso', 'head', 'rightUpperArm', 'rightForearm', 'rightHand'])
/** Both the UI and IK require a weighted, non-degenerate arm and a palm. */
export function supportsSplatGrip(rig?: SplatRig): boolean {
  if (!rig?.palm) return false
  let parent: [number, number, number] | undefined
  for (const name of ['rightUpperArm', 'rightForearm', 'rightHand']) {
    const bone = rig.bones.find((b) => b.name === name)
    if (!bone?.weights.some(([, , w]) => w > 0)) return false
    const [x, y, z] = bone.pivot
    if (parent && (x - parent[0]) ** 2 + (y - parent[1]) ** 2 + (z - parent[2]) ** 2 <= 1e-8)
      return false
    parent = bone.pivot
  }
  return true
}
const expressionNames = new Set(['jawOpen', 'eyeBlink', 'mouthSmile', 'browInnerUp'])
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
export function parseSplatRig(value: unknown, count: number): SplatRig {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 1_000_000 ||
    !object(value) ||
    value.format !== 'forma.splat-companion.v1' ||
    value.count !== count ||
    !object(value.attribution)
  )
    throw Error('无效 splat rig')
  const a = value.attribution
  if (
    typeof a.author !== 'string' ||
    !a.author.trim() ||
    a.author.length > 500 ||
    typeof a.license !== 'string' ||
    !a.license.trim() ||
    a.license.length > 500 ||
    (a.source !== undefined && (typeof a.source !== 'string' || a.source.length > 2000))
  )
    throw Error('无效 rig 来源')
  if (!Array.isArray(value.bones) || value.bones.length > 5) throw Error('无效 rig 骨骼')
  const seen = new Set<string>(),
    influences = new Uint8Array(count)
  const bones = value.bones.map((b: unknown) => {
    if (
      !object(b) ||
      typeof b.name !== 'string' ||
      !names.has(b.name) ||
      seen.has(b.name) ||
      !Array.isArray(b.pivot) ||
      b.pivot.length !== 3 ||
      !b.pivot.every(
        (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000,
      ) ||
      !Array.isArray(b.weights) ||
      b.weights.length > count
    )
      throw Error('无效 rig 骨骼')
    seen.add(b.name)
    let end = 0
    const weights = b.weights.map((run: unknown) => {
      if (
        !Array.isArray(run) ||
        run.length !== 3 ||
        !Number.isSafeInteger(run[0]) ||
        !Number.isSafeInteger(run[1]) ||
        run[0] < end ||
        run[1] < 1 ||
        run[0] + run[1] > count ||
        typeof run[2] !== 'number' ||
        !Number.isFinite(run[2]) ||
        run[2] < 0 ||
        run[2] > 1
      )
        throw Error('无效 rig 权重')
      end = run[0] + run[1]
      if (run[2] > 0)
        for (let i = run[0]; i < end; i++) if (++influences[i] > 4) throw Error('每个点最多四个骨骼')
      return [run[0], run[1], run[2]] as [number, number, number]
    })
    return { name: b.name as BoneName, pivot: [...b.pivot] as [number, number, number], weights }
  })
  let palm: SplatRig['palm']
  if (value.palm !== undefined) {
    if (
      !Array.isArray(value.palm) ||
      value.palm.length !== 3 ||
      !value.palm.every(
        (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000,
      )
    )
      throw Error('无效掌心')
    palm = [...value.palm] as [number, number, number]
    if (!seen.has('rightHand')) throw Error('掌心需要右手骨骼')
  }
  let expressions: SplatRig['expressions']
  if (value.expressions !== undefined) {
    if (!object(value.expressions)) throw Error('无效 rig 表情')
    expressions = {}
    for (const [key, v] of Object.entries(value.expressions)) {
      if (!expressionNames.has(key)) throw Error('无效 rig 表情')
      if (typeof v === 'number') {
        if (!Number.isFinite(v) || v < 0 || v > 1) throw Error('无效 rig 表情')
        expressions[key as keyof NonNullable<SplatRig['expressions']>] = v
        continue
      }
      if (
        !object(v) ||
        typeof v.strength !== 'number' ||
        !Number.isFinite(v.strength) ||
        v.strength < 0 ||
        v.strength > 1 ||
        !Array.isArray(v.delta) ||
        v.delta.length !== 3 ||
        !v.delta.every(
          (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1,
        ) ||
        !Array.isArray(v.weights) ||
        v.weights.length > count
      )
        throw Error('无效 rig 表情')
      let end = 0
      const weights = v.weights.map((r: unknown) => {
        if (
          !Array.isArray(r) ||
          r.length !== 3 ||
          !Number.isSafeInteger(r[0]) ||
          !Number.isSafeInteger(r[1]) ||
          r[0] < end ||
          r[1] < 1 ||
          r[0] + r[1] > count ||
          typeof r[2] !== 'number' ||
          !Number.isFinite(r[2]) ||
          r[2] < 0 ||
          r[2] > 1
        )
          throw Error('无效表情权重')
        end = r[0] + r[1]
        return [r[0], r[1], r[2]] as [number, number, number]
      })
      expressions[key as keyof NonNullable<SplatRig['expressions']>] = {
        strength: v.strength,
        delta: [...v.delta] as [number, number, number],
        weights,
      }
    }
  }
  return {
    format: 'forma.splat-companion.v1',
    count,
    attribution: {
      author: a.author,
      license: a.license,
      ...(typeof a.source === 'string' ? { source: a.source } : {}),
    },
    bones,
    ...(palm ? { palm } : {}),
    ...(expressions ? { expressions } : {}),
  }
}
