import { partEdits } from './parts'
import { z } from 'zod'
import { readWorldResource } from '../../src/composer/world-resources'
import type { GlbAsset } from '../../src/spatial/glb'
import {
  applicationSchema,
  forgeProposal,
  checkBindings,
  receiptSchema as aiReceipt,
  ruleChecks,
  finishEvidence,
  verifyRule,
  type ForgeApp,
} from './proposal'

export const names = { 'espresso-pot': '黄铜摩卡壶', 'mini-pavilion': '江南小亭' }
export type Sample = keyof typeof names
export const samples = Object.keys(names) as Sample[]
const path = (id: Sample, ext: string) => '/plugins/forge-sculta/' + id + ext
export const resources = samples.flatMap((id) =>
  ['.glb', '.json', '.quad.png'].map((ext) => path(id, ext)),
)
const recording = '/plugins/forge-sculta/apple-spindle.json'
resources.push(recording)
const bytes = new TextEncoder()
const text = new TextDecoder('utf-8', { fatal: true })
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const count = z.number().int().nonnegative()
const vector = z.tuple([z.number(), z.number(), z.number()])
const geometry = {
  version: z.literal('0.5.1'),
  watertight: z.literal(true),
  parts: z.array(z.string().min(1).max(500)).min(1).max(220),
  triangles: count.positive().max(500_000),
  bounds: z.strictObject({ min: vector, max: vector }),
  unit: z.enum(['m', 'cm', 'mm', 'um', 'in', 'ft']),
  // World IR keeps wall time in the build receipt, outside the portable geometry.
  compileMs: z.number().nonnegative().optional(),
}
const receiptSchema = z.strictObject({
  ...geometry,
  format: z.literal(1),
  source: z.string().min(1).max(65536),
  lint: z.strictObject({
    clean: z.literal(true),
    boolean_approximate: z.literal(false),
    contacts: count,
    findings: count,
    warnings: count,
  }),
  sha256: z.strictObject({ source: hash, glb: hash, quad: hash }),
})
const native = z.strictObject({
  ...geometry,
  glb: z.string().min(1).max(22_369_624),
  quad: z.string().min(1).max(5_592_408),
  lint: z.object({
    clean: z.literal(true),
    boolean_approximate: z.literal(false),
    contacts: z.array(z.unknown()),
    findings: z.array(z.unknown()),
    warnings: z.array(z.unknown()),
  }),
})
// Live data is part of the immutable revision. It survives a detached fork,
// undo and a second file:// export without a separate unbounded object store.
const packed = z
  .string()
  .max(1_500_000)
  .regex(/^v1\.[A-Za-z0-9+/]+={0,2}$/)
export const schema = z
  .strictObject({
    design: z.union([z.enum(samples), packed]).default('espresso-pot'),
    app: applicationSchema.optional(),
    partEdits: partEdits.optional(),
    behavior: forgeProposal.pick({ rule: true, click: true }).optional(),
    turn: z.number().int().min(0).max(7).default(0),
    position: z
      .tuple([z.number().min(-1.2).max(1.2), z.number().min(-0.42).max(0.42)])
      .default([-0.08, 0.28]),
  })
  .refine(
    (c) => !c.app || !c.partEdits?.some((p) => !c.app!.materials.some((m) => m.part === p.part)),
    '修改了不存在的部件',
  )
  .refine((c) => !c.app || !c.behavior, '一个物件只能声明一套联动')
  .refine((c) => !c.app || c.design.startsWith('v1.'), '规则作品缺少已核验几何')
export type Config = z.infer<typeof schema>
export type Receipt = z.infer<typeof receiptSchema>
export type Review = {
  design: string
  receipt: Receipt
  asset: GlbAsset
  image: string
  app?: ForgeApp
}
export const generated = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(false), receipt: aiReceipt, error: z.string().min(1).max(4096) }),
  z.strictObject({
    ok: z.literal(true),
    design: packed,
    app: applicationSchema.safeExtend({ receipt: aiReceipt }),
    checks: ruleChecks,
  }),
])
export function withApp(review: Review, app?: ForgeApp): Review {
  if (app) {
    if (app.glb !== review.asset.digest) throw Error('作品与模型回执的几何摘要不符')
    checkBindings(app.materials, review.receipt.parts)
  }
  return { ...review, app }
}
/** Preserve existing rule, click action, steward copy and matching part finishes
 * when a user manually edits and recompiles Sculta-Pipe geometry. */
export function carryApp(review: Review, app?: ForgeApp): Review {
  if (!app) return review
  const byPart = new Map(app.materials.map((m) => [m.part, m]))
  const fallback = app.materials[0] ?? { matter: 'brushed' as const, tint: 'brass' as const }
  const materials = review.receipt.parts.map((part) => {
    const prev = byPart.get(part)
    return prev ?? { part, matter: fallback.matter, tint: fallback.tint }
  })
  const parsed = applicationSchema.safeParse({
    ...app,
    glb: review.asset.digest,
    materials,
  })
  return parsed.success ? withApp(review, parsed.data) : review
}
export const displayName = (design: string) => (isSample(design) ? names[design] : '本机作品')
const isSample = (design: string): design is Sample => Object.hasOwn(names, design)

function base64(input: Uint8Array) {
  let binary = ''
  for (let i = 0; i < input.length; i += 0x8000)
    binary += String.fromCharCode(...input.subarray(i, i + 0x8000))
  return btoa(binary)
}
function decode(value: string) {
  const raw = atob(value)
  const result = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i)
  return result
}
async function sha(input: Uint8Array) {
  const sum = await crypto.subtle.digest('SHA-256', new Uint8Array(input))
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function checkedAsset(record: Receipt, glb: Uint8Array) {
  const model = await (
    await import('../../src/spatial/glb')
  ).importGlb(glb, { identityMode: 'file-only' })
  const parts = model.parts.map((p) => p.name)
  const triangles = model.parts
    .flatMap((p) => p.primitives)
    .reduce((sum, p) => sum + p.indices.length / 3, 0)
  if (
    model.source.generator !== 'sculta-core 0.5.1' ||
    model.digest !== record.sha256.glb ||
    triangles !== record.triangles ||
    parts.length !== record.parts.length ||
    new Set(parts).size !== parts.length ||
    new Set(record.parts).size !== parts.length ||
    parts.some((name) => !record.parts.includes(name))
  )
    throw Error('GLB 与部件清单或摘要不一致')
  // Sculta reports author-space XYZ (Z up). The GLB is in metres, Y up.
  const { min, max } = record.bounds
  const k = { m: 1, cm: 0.01, mm: 0.001, um: 1e-6, in: 0.0254, ft: 0.3048 }[record.unit]
  const expected = [min[0], min[2], -max[1], max[0], max[2], -min[1]]
  const actual = [...model.source.bounds.min, ...model.source.bounds.max]
  if (expected.some((x, i) => Math.abs(k * x - actual[i]) > 1e-5 * Math.max(1, Math.abs(actual[i]))))
    throw Error('GLB 与原始包围盒不一致')
  return model
}
async function review(
  design: string,
  record: Receipt,
  asset: GlbAsset,
  image: Uint8Array,
): Promise<Review> {
  if (
    (await sha(image)) !== record.sha256.quad ||
    (await sha(bytes.encode(record.source))) !== record.sha256.source
  )
    throw Error('四视图或源码与摘要不一致')
  const header = new DataView(image.buffer, image.byteOffset, image.byteLength)
  if (
    image.length < 57 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(16) !== 896 ||
    header.getUint32(20) !== 896
  )
    throw Error('四视图不是有效的工作室预览')
  return { design, receipt: record, asset, image: 'data:image/png;base64,' + base64(image) }
}

export async function readBounded(stream: ReadableStream<Uint8Array> | null, max: number) {
  if (!stream) throw Error('造物数据为空')
  const reader = stream.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > max) {
        await reader.cancel()
        throw Error('作品超出容量，请简化几何')
      }
      chunks.push(new Uint8Array(value))
    }
  } finally {
    reader.releaseLock()
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

async function inspectNative(
  source: string,
  response: unknown,
  saved?: string,
  capture?: Capture,
): Promise<Review> {
  const { glb, quad, lint, ...observation } = native.parse(response)
  const data = decode(glb)
  const image = decode(quad)
  const record = receiptSchema.parse({
    format: 1,
    source,
    ...observation,
    sha256: { source: await sha(bytes.encode(source)), glb: await sha(data), quad: await sha(image) },
    lint: {
      clean: lint.clean,
      boolean_approximate: lint.boolean_approximate,
      contacts: lint.contacts.length,
      findings: lint.findings.length,
      warnings: lint.warnings.length,
    },
  })
  const asset = await checkedAsset(record, data)
  let design = saved
  if (!design) {
    const raw = new Blob([JSON.stringify({ source, response })])
    const compressed = await readBounded(
      raw.stream().pipeThrough(new CompressionStream('gzip')),
      1_124_990,
    )
    design = packed.parse('v1.' + base64(compressed))
  }
  const verified = await review(design, record, asset, image)
  capture?.(data)
  return verified
}

type Read = typeof readWorldResource
// Exporters can copy the verified original without re-reading a packed archive.
type Capture = (glb: Uint8Array) => void
/** One retained review per active plugin, never a history of GPU objects. */
export function createLibrary(read: Read = readWorldResource, capture?: Capture) {
  let last: Review | undefined
  const listeners = new Set<(value: Review) => void>()
  const loading = new Map<string, Promise<GlbAsset>>()
  const cached = new Map<Sample, Promise<{ receipt: Receipt; asset: GlbAsset }>>()
  function builtin(id: Sample) {
    if (!cached.has(id)) {
      const load = Promise.all([read(path(id, '.json')), read(path(id, '.glb'))]).then(
        async ([meta, mesh]) => {
          const receipt = receiptSchema.parse(JSON.parse(text.decode(meta)))
          const asset = await checkedAsset(receipt, mesh)
          capture?.(mesh)
          return { receipt, asset }
        },
      )
      cached.set(id, load)
      void load.catch(() => cached.delete(id))
    }
    return cached.get(id)!
  }
  async function inspect(design: string) {
    if (last?.design === design) return last
    if (isSample(design)) {
      const [{ receipt, asset }, image] = await Promise.all([
        builtin(design),
        read(path(design, '.quad.png')),
      ])
      return review(design, receipt, asset, image)
    }
    const archive = decode(packed.parse(design).slice(3))
    const stream = new Blob([archive]).stream().pipeThrough(new DecompressionStream('gzip'))
    const raw = JSON.parse(text.decode(await readBounded(stream, 30_000_000)))
    return inspectNative(raw.source, raw.response, design, capture)
  }
  return {
    inspect,
    async recording() {
      const data = await read(recording)
      if ((await sha(data)) !== '2aa7c6af835ec88e44324c53cd9e049766114adb6dfff15897184a9d2b91637a')
        throw Error('已记录作品的摘要不一致')
      return generated.parse(JSON.parse(text.decode(data)))
    },
    async verify(value: Extract<z.infer<typeof generated>, { ok: true }>) {
      const { app } = value
      const { checks } = verifyRule(app.rule)
      const proof = app.receipt.verification
      const expected = app.receipt.mode ? checks : checks.slice(0, 3)
      if (JSON.stringify(value.checks) !== JSON.stringify(expected))
        throw Error('模型回执的边界算例与宿主复核不一致')
      const review = withApp(await inspect(value.design), app)
      if (
        app.receipt.mode &&
        (!proof ||
          proof.geometry.status !== 'passed' ||
          proof.geometry.parts !== review.receipt.parts.length ||
          proof.rule.status !== 'passed' ||
          proof.rule.when !== app.rule.when ||
          JSON.stringify(proof.rule.checks) !== JSON.stringify(checks) ||
          JSON.stringify(proof.materials) !== JSON.stringify(finishEvidence(app.materials)) ||
          proof.interaction.status !== 'passed' ||
          proof.interaction.click !== app.click ||
          JSON.stringify(proof.interaction.actions) !== JSON.stringify(app.rule.actions))
      )
        throw Error('四维核验回执与作品不符')
      return review
    },
    onReview(listener: (value: Review) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // Re-selecting an already approved object can restore a failed mount
    // after a transient asset read. It never commits a new design.
    reviewed(value: Review) {
      for (const listener of listeners) listener(value)
    },
    compile: (source: string, response: unknown) => inspectNative(source, response),
    retain(value: Review) {
      last = value
    },
    async model(design: string) {
      if (last?.design === design) return last.asset
      if (isSample(design)) return (await builtin(design)).asset
      // Identical instances share one in-flight decode, never a retained history.
      if (!loading.has(design))
        loading.set(
          design,
          inspect(design)
            .then((value) => value.asset)
            .finally(() => loading.delete(design)),
        )
      return loading.get(design)!
    },
  }
}
export type Library = ReturnType<typeof createLibrary>
