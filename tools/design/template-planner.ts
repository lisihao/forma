import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { assemblySchema, compileAssembly, type AssemblyConfig } from '../../src/composer/assembly'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = resolve(root, 'native/TemplatePlanner.swift')
const directory = resolve(root, '.local/template-vision')
const binary = resolve(directory, 'template-planner')
const request = z.strictObject({
  brief: z.string().trim().min(1).max(600),
  image: z
    .string()
    .min(16)
    .max(11184812)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
    .optional(),
  approved: z.literal(true),
})
// Natural-language labels are never executed or used as identifiers. Reject
// common accidental contact details; the brief and image are not returned.
const label = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((v) => !/[\x00-\x1f\x7f<>]/.test(v) && !/@|https?:|www\.|\b\d{6,}\b/i.test(v))
const dimension = z.number().finite().min(0.05).max(5)
const fraction = z.number().finite().min(0.01).max(1)
const offset = z.tuple([z.number().finite().min(-0.5).max(0.5), z.number().finite().min(-0.5).max(0.5)])
const proposalSchema = z.strictObject({
  title: label.pipe(z.string().max(48)),
  category: label.pipe(z.string().max(40)),
  tags: z
    .array(label.pipe(z.string().max(40)))
    .min(1)
    .max(3),
  dimensions: z.tuple([dimension, dimension, dimension]),
  editableAxes: z
    .array(z.enum(['width', 'height', 'depth']))
    .min(1)
    .max(3),
  parts: z
    .array(
      z.strictObject({
        name: label,
        shape: z.enum(['box', 'cylinder', 'ellipsoid', 'cone', 'prism', 'pyramid']),
        finish: z.enum(['oak', 'metal', 'stone', 'plaster', 'matte', 'glass']),
        size: z.tuple([fraction, fraction, fraction]),
        attach: z.enum(['root', 'top', 'bottom', 'left', 'right', 'front', 'back']),
        offset,
      }),
    )
    .min(3)
    .max(8),
})
const response = z.strictObject({
  proposal: z.unknown(),
  model: z.literal('Apple FoundationModels'),
  vision: z.boolean(),
  elapsedMs: z.number().finite().nonnegative(),
  usage: z.strictObject({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    cached: z.number().int().nonnegative(),
  }),
})
const axes = ['width', 'height', 'depth'] as const
const labels = { width: '宽度', height: '高度', depth: '深度' }
const round = (n: number) => Math.round(n * 100) / 100
const decimal = (n: number) => String(Number(n.toFixed(6)))

/** Transform the model's per-part proportions into declarative Assembly IR.
 * The model chooses each solid, placement, sizes and which axes are editable;
 * this deterministic dimensional mapping is not another AI call or a template.
 * It contains no executable model-generated code or unconstrained expressions. */
export function lowerTemplateProposal(raw: unknown): {
  title: string
  category: string
  tags: string[]
  config: AssemblyConfig
} {
  const p = proposalSchema.parse(raw)
  const selected = new Set(p.editableAxes)
  if (selected.size !== p.editableAxes.length) throw Error('模型重复指定了可编辑尺寸。')
  const dimensions = p.dimensions.map(round)
  // The model chooses each relation and face offset. The host only resolves
  // adjacent bounding faces; curved solids may need manual visual inspection.
  const placed: { center: [number, number, number]; size: [number, number, number] }[] = []
  p.parts.forEach((part, i) => {
    if ((i === 0) !== (part.attach === 'root')) throw Error('模型的部件连接顺序无效。')
    if (i === 0) {
      placed.push({ center: [0, 0, 0], size: part.size })
      return
    }
    const prior = placed[i - 1]
    const pos: [number, number, number] = [...prior.center]
    const axis =
      part.attach === 'left' || part.attach === 'right'
        ? 0
        : part.attach === 'top' || part.attach === 'bottom'
          ? 1
          : 2
    const sign = ['right', 'top', 'front'].includes(part.attach) ? 1 : -1
    pos[axis] += (sign * (prior.size[axis] + part.size[axis])) / 2
    const tangent = [0, 1, 2].filter((a) => a !== axis)
    pos[tangent[0]] += part.offset[0] * prior.size[tangent[0]]
    pos[tangent[1]] += part.offset[1] * prior.size[tangent[1]]
    placed.push({ center: pos, size: part.size })
  })
  const bounds = axes.map((_, i) => ({
    min: Math.min(...placed.map((part) => part.center[i] - part.size[i] / 2)),
    max: Math.max(...placed.map((part) => part.center[i] + part.size[i] / 2)),
  }))
  const spans = bounds.map((b) => b.max - b.min)
  if (spans.some((span) => !Number.isFinite(span) || span < 0.02)) throw Error('模型的几何范围无效。')
  const parameters = axes.flatMap((key, i) => {
    if (!selected.has(key)) return []
    const initial = dimensions[i]
    const min = Math.max(0.01, round(initial * 0.5))
    const max = Math.max(min + 0.01, round(initial * 1.5))
    return [{ key, label: labels[key], min, max, step: 0.01, unit: 'm', initial }]
  })
  function coordinate(value: number, axis: number): string | number {
    if (value === 0) return 0
    return selected.has(axes[axis])
      ? `${decimal(value)}*${axes[axis]}`
      : Number((value * dimensions[axis]).toFixed(6))
  }
  const steps = p.parts.map((part, index) => ({
    id: `step_${index + 1}`,
    title: part.name,
    ...(index ? { after: [`step_${index}`] } : {}),
    pieces: [
      {
        component: `part_${index + 1}`,
        shape: part.shape,
        finish: part.finish,
        size: part.size.map((value, i) => coordinate(value / spans[i], i)) as [
          number | string,
          number | string,
          number | string,
        ],
        at: placed[index].center.map((value, i) =>
          coordinate(
            (value - (i === 1 ? bounds[i].min : (bounds[i].min + bounds[i].max) / 2)) / spans[i],
            i,
          ),
        ) as [number | string, number | string, number | string],
      },
    ],
  }))
  const maxDim = Math.max(...dimensions)
  const config = assemblySchema.parse({
    position: [0, 0],
    angle: 0,
    scale: Math.min(1, 0.8 / maxDim),
    values: {},
    design: {
      parameters,
      components: p.parts.map((part, i) => ({ id: `part_${i + 1}`, title: part.name, parameters: [] })),
      steps,
    },
  })
  compileAssembly(config)
  return { title: p.title, category: p.category, tags: p.tags, config }
}
function run(command: string, args: string[], input: Buffer, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolveResult, reject) => {
    signal.throwIfAborted()
    const child = spawn(command, args, {
      cwd: root,
      signal,
      timeout: 90000,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        TMPDIR: process.env.TMPDIR,
      },
    })
    const chunks: Buffer[] = []
    let size = 0
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 100000) child.kill()
      else chunks.push(chunk)
    })
    child.stdin.on('error', () => {})
    child.once('error', () => reject(Error('本机模型无法启动。')))
    child.once('close', (code) => {
      const data = Buffer.concat(chunks)
      if (signal.aborted || size > 100000) return reject(Error('本机模型调用已中止。'))
      if (code !== 0) {
        try {
          const parsed = JSON.parse(data.toString())
          if (
            [
              '本机模型不可用',
              '本机模型不支持图片视觉',
              '图片无效',
              '需要 macOS 27 或更新版本',
            ].includes(parsed.error)
          )
            return reject(Error(parsed.error))
        } catch {
          /* Do not expose model output or private inputs in errors. */
        }
        return reject(Error('本机模型未能完成设计，请调整要求后重试。'))
      }
      resolveResult(data)
    })
    child.stdin.end(input)
  })
}
let compiling: Promise<void> | undefined
async function ensurePlanner(signal: AbortSignal) {
  const digest = createHash('sha256').update(readFileSync(source)).digest('hex')
  if (
    existsSync(binary) &&
    existsSync(binary + '.source') &&
    readFileSync(binary + '.source', 'utf8') === digest
  )
    return
  if (!compiling)
    compiling = (async () => {
      mkdirSync(directory, { recursive: true })
      const temp = binary + '.' + process.pid
      await run(
        '/usr/bin/swiftc',
        ['-O', '-parse-as-library', source, '-o', temp],
        Buffer.alloc(0),
        new AbortController().signal,
      )
      renameSync(temp, binary)
      writeFileSync(binary + '.source', digest)
    })().finally(() => {
      compiling = undefined
    })
  await compiling
  signal.throwIfAborted()
}
export async function generateTemplateDesign(raw: unknown, signal: AbortSignal) {
  const parsed = request.safeParse(raw)
  if (!parsed.success) throw Error('请输入设计要求并确认本机处理。')
  const { brief, image } = parsed.data
  if (image) {
    const bytes = Buffer.from(image, 'base64')
    if (
      bytes.length > 8 * 1024 * 1024 ||
      bytes.toString('base64') !== image ||
      !(
        bytes.subarray(0, 2).toString('hex') === 'ffd8' ||
        bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
        (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
      )
    )
      throw Error('请提供有效的 PNG、JPEG 或 WebP 图片。')
  }
  if (process.platform !== 'darwin') throw Error('本机设计模型仅支持 macOS。')
  await ensurePlanner(signal)
  let output: z.infer<typeof response>
  try {
    output = response.parse(
      JSON.parse(
        (
          await run(
            binary,
            [],
            Buffer.from(JSON.stringify({ brief, ...(image ? { image } : {}) })),
            signal,
          )
        ).toString('utf8'),
      ),
    )
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      throw Error('本机模型返回格式无效。')
    throw error
  }
  if (output.vision !== !!image) throw Error('本机模型图片处理回执不匹配。')
  let result: ReturnType<typeof lowerTemplateProposal>
  try {
    result = lowerTemplateProposal(output.proposal)
  } catch {
    throw Error('本机模型的装配设计未通过验证，请调整要求后重试。')
  }
  return {
    ...result,
    evidence: {
      model: output.model,
      vision: output.vision,
      elapsedMs: output.elapsedMs,
      usage: output.usage,
      calls: 1,
    },
  }
}
