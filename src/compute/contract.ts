import { z } from 'zod'
export const vendors = ['apple', 'local', 'codex', 'agy', 'openai', 'gemini', 'claude'] as const
export const tools = ['humanoit', 'lumen', 'blender', 'angelo'] as const
export const uses = ['planning', 'design', 'vision'] as const
export const primitives = [
  'sam3d-objects',
  'sam3d-body',
  'trellis2',
  'trellis3',
  'preview-mesh',
] as const
export const methods = [
  'gpu3d.generate_asset',
  'gpu3d.reconstruct_object',
  'gpu3d.extract_body_pose',
] as const
export type Vendor = (typeof vendors)[number]
export type LocalTool = (typeof tools)[number]
export type Purpose = (typeof uses)[number]
export type Primitive = (typeof primitives)[number]
export type Method = (typeof methods)[number]
export const operations: Record<Primitive, Method> = {
  'sam3d-objects': 'gpu3d.reconstruct_object',
  'sam3d-body': 'gpu3d.extract_body_pose',
  trellis2: 'gpu3d.generate_asset',
  trellis3: 'gpu3d.generate_asset',
  'preview-mesh': 'gpu3d.generate_asset',
}
export const methodNames: Record<Method, string> = {
  'gpu3d.generate_asset': '生成三维物件',
  'gpu3d.reconstruct_object': '从照片重建物件',
  'gpu3d.extract_body_pose': '提取人体姿态',
}
export const providerNames: Record<Vendor, string> = {
  apple: 'Apple Foundation Models',
  local: '本地 OpenAI 兼容',
  codex: 'Codex CLI',
  agy: 'Antigravity CLI (agy)',
  openai: 'OpenAI 兼容',
  gemini: 'Gemini',
  claude: 'Claude',
}
export const toolNames: Record<LocalTool, string> = {
  humanoit: 'Humanoit',
  lumen: 'Lumen 0.9',
  blender: 'Blender',
  angelo: 'Angelo',
}
export const routeNames: Record<Purpose, string> = {
  planning: '日常规划',
  design: '强模型造物',
  vision: '视觉看图',
}
export const canUse = (id: Vendor, use: Purpose) =>
  !((id === 'codex' && use === 'vision') || (id === 'apple' && use === 'design'))
export const isOnline = (id: Vendor) => !['apple', 'local'].includes(id)
export const keyVendors = ['local', 'openai', 'gemini', 'claude'] as const
export const usesKey = (id: Vendor) => keyVendors.some((v) => v === id)
export const idSchema = z.enum(vendors)
export const toolSchema = z.enum(tools)
export const routesSchema = z
  .object({ planning: idSchema.nullable(), design: idSchema.nullable(), vision: idSchema.nullable() })
  .strict()
export const tokenCount = z.int().min(0).max(1e9)
export const usageSchema = z
  .object({ input: tokenCount, output: tokenCount, cached: tokenCount })
  .strict()
export type Usage = z.infer<typeof usageSchema>
export const handshake = 'forma.gpu3d/1'
export const gpuCaps = z
  .object({
    protocol: z.literal(handshake),
    gpu: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9 .()+_-]{1,72}$/),
    memoryMiB: z.int().nonnegative().max(4_000_000),
    primitives: z.array(z.enum(primitives)).max(5),
    simulated: z.boolean(),
    maxInputBytes: z
      .int()
      .positive()
      .max(128 * 1024 * 1024),
  })
  .strict()
export type Capabilities = z.infer<typeof gpuCaps>
export const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const inputFile = z.strictObject({
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'model/gltf-binary']),
  base64: z.string().min(4).max(11_184_812),
})
export const jobInput = z
  .strictObject({
    method: z.enum(methods),
    primitive: z.enum(primitives),
    description: z.string().trim().max(650),
    input: inputFile.optional(),
  })
  .refine(
    (r) =>
      operations[r.primitive] === r.method &&
      (r.method === 'gpu3d.generate_asset'
        ? !!(r.description || r.input)
        : !!r.input?.mime.startsWith('image/')),
  )
export type JobInput = z.infer<typeof jobInput>
export const pose = z
  .object({
    format: z.literal('forma.pose/1'),
    points: z
      .array(
        z.tuple([
          z.number().finite(),
          z.number().finite(),
          z.number().finite(),
          z.number().min(0).max(1),
        ]),
      )
      .min(1)
      .max(256),
  })
  .strict()
export const maxGlbBytes = 16 * 1024 * 1024
export const jobId = z.string().regex(/^[a-zA-Z0-9_-]{1,72}$/)
export const jobState = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['queued', 'running']), progress: z.int().min(0).max(99) }),
  z.strictObject({ status: z.enum(['failed', 'cancelled']) }),
  z.strictObject({
    status: z.literal('succeeded'),
    kind: z.enum(['glb', 'pose']),
    bytes: z.int().positive().max(maxGlbBytes),
    sha256: digest,
  }),
])
export type JobStatus = z.infer<typeof jobState>
export const modelEntry = z.strictObject({
  enabled: z.boolean(),
  base: z.string().trim().max(420),
  model: z
    .string()
    .trim()
    .max(96)
    .regex(/^[\w.\-:@/]*$/),
  budget: z.int().min(128).max(1_000_000),
})
export type ModelEntry = z.infer<typeof modelEntry>
export const toolEntry = z.strictObject({
  enabled: z.boolean(),
  path: z
    .string()
    .trim()
    .max(1024)
    .regex(/^[^\u0000\r\n]*$/),
})
export const gpuEntry = z.strictObject({
  base: z.string().trim().max(420),
  note: z.string().trim().max(72),
})
export const profileSchema = z.strictObject({
  version: z.literal(1),
  models: z.record(idSchema, modelEntry),
  tools: z.record(toolSchema, toolEntry),
  routes: routesSchema,
  gpu: gpuEntry.nullable(),
  usage: z
    .array(
      z.strictObject({
        id: idSchema,
        use: z.enum(uses),
        at: z.int().positive(),
        ms: z.int().nonnegative(),
        tokens: usageSchema.nullable(),
      }),
    )
    .max(100),
})
export type Profile = z.infer<typeof profileSchema>
export const defaults: Record<Vendor, string> = {
  apple: '',
  local: 'http://127.0.0.1:11434/v1',
  codex: '',
  agy: '',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  claude: 'https://api.anthropic.com/v1',
}
export function fresh(): Profile {
  return profileSchema.parse({
    version: 1,
    models: Object.fromEntries(
      vendors.map((id) => [
        id,
        {
          base: defaults[id],
          model: '',
          enabled: id === 'apple',
          budget: id === 'apple' ? 4096 : 8192,
        },
      ]),
    ),
    tools: Object.fromEntries(tools.map((id) => [id, { path: '', enabled: true }])),
    routes: { planning: 'apple', vision: 'apple', design: null },
    gpu: null,
    usage: [],
  })
}
export type Probe = { ready: boolean; detail: string; options?: { id: string; title: string }[] }
export type PanelState = Profile & {
  revision: string
  keyStorage: 'keychain' | 'memory'
  checks: Record<Vendor, Probe & { hasKey: boolean }>
  installed: Record<LocalTool, Probe>
  worker?: { caps: Capabilities; expires: number }
}
// The only compute data allowed into planner and template contexts.
// IDs come from local enums. Exclude paths, user labels, remote strings and credentials.
export type Availability = {
  routes: Partial<Record<Purpose, Vendor>>
  models: Vendor[]
  tools: LocalTool[]
  gpu?: { primitives: Primitive[]; memoryMiB: number; simulated: boolean; expires: number }
}
export function projection(s: PanelState): Availability {
  const models = vendors.filter((id) => s.models[id].enabled && s.checks[id].ready)
  const routes = Object.fromEntries(
    uses.flatMap((k) => {
      const id = s.routes[k]
      return id && models.includes(id) && canUse(id, k) ? [[k, id]] : []
    }),
  )
  const gpu =
    s.worker && s.worker.expires > Date.now()
      ? {
          primitives: [...s.worker.caps.primitives],
          memoryMiB: s.worker.caps.memoryMiB,
          simulated: s.worker.caps.simulated,
          expires: s.worker.expires,
        }
      : undefined
  return {
    routes,
    models,
    tools: tools.filter((id) => s.tools[id].enabled && s.installed[id].ready),
    ...(gpu ? { gpu } : {}),
  }
}
export function readyRoute(s: PanelState, use: Purpose): Vendor {
  const id = projection(s).routes[use]
  if (!id) throw Error('请在「AI 与算力」配置并测试' + routeNames[use] + '模型。')
  return id
}

// Validation may reorder object keys. Bind every value and array position, not insertion order.
export function approvalContent(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  )
}
