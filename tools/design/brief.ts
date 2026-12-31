import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createDesignBrief } from '../../src/habitat/design-brief'
import { dimensionsSchema, facadeObservation } from '../../src/world-ir/design-inference'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = resolve(root, 'native/DesignBriefPlanner.swift')
const binary = resolve(root, '.local/design-brief-planner')
const request = z.strictObject({
  image: z
    .string()
    .min(16)
    .max(11184812)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/),
  brief: z.string().trim().max(600),
  approved: z.literal(true),
  dimensions: dimensionsSchema.optional(),
  measured: dimensionsSchema.optional(),
})
const response = z.strictObject({
  observation: z.unknown(),
  model: z.literal('Apple FoundationModels'),
  vision: z.literal(true),
  elapsedMs: z.number().nonnegative(),
  usage: z.strictObject({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    cached: z.number().nonnegative(),
  }),
})
function run(
  command: string,
  args: string[],
  input: Buffer,
  signal: AbortSignal,
  timeout = 90000,
): Promise<Buffer> {
  return new Promise((resolveResult, reject) => {
    signal.throwIfAborted()
    const child = spawn(command, args, {
      cwd: root,
      signal,
      timeout,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        TMPDIR: process.env.TMPDIR,
      },
    })
    const chunks: Buffer[] = []
    let count = 0
    child.stdout.on('data', (chunk: Buffer) => {
      count += chunk.length
      if (count > 100000) child.kill()
      else chunks.push(chunk)
    })
    child.stdin.on('error', () => {})
    child.once('error', () => reject(Error('本机设计视觉模型无法启动。')))
    child.once('close', (code) => {
      const data = Buffer.concat(chunks)
      if (signal.aborted || count > 100000) return reject(Error('本机设计视觉模型已中止。'))
      if (code !== 0) {
        try {
          const parsed = JSON.parse(data.toString())
          if (typeof parsed.error === 'string') return reject(Error(parsed.error.slice(0, 300)))
        } catch {
          /* no diagnostic */
        }
        return reject(Error('本机设计视觉模型不可用。'))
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
  if (!compiling) {
    // Compilation is independent of the request's cancellation; subsequent calls
    // share it and never see a partially written executable.
    compiling = (async () => {
      mkdirSync(resolve(root, '.local'), { recursive: true })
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
  }
  await compiling
  signal.throwIfAborted()
}
export async function analyzeBrief(raw: unknown, signal: AbortSignal) {
  const input = request.parse(raw)
  const bytes = Buffer.from(input.image, 'base64')
  if (
    bytes.length > 8 * 1024 * 1024 ||
    bytes.toString('base64') !== input.image ||
    !(
      bytes.subarray(0, 2).toString('hex') === 'ffd8' ||
      bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
      (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    )
  )
    throw Error('请提供有效的 PNG、JPEG 或 WebP 图片。')
  if (process.platform !== 'darwin') throw Error('图片视觉设计需要支持视觉的本机 Apple 模型。')
  await ensurePlanner(signal)
  const output = response.parse(
    JSON.parse(
      (
        await run(
          binary,
          [],
          Buffer.from(JSON.stringify({ image: input.image, brief: input.brief })),
          signal,
        )
      ).toString('utf8'),
    ),
  )
  const result = createDesignBrief(output.observation, input.dimensions, input.measured)
  return {
    ...result,
    evidence: {
      model: output.model,
      vision: output.vision,
      elapsedMs: output.elapsedMs,
      usage: output.usage,
      observation: facadeObservation.parse(output.observation),
    },
  }
}

const revisions = z.strictObject({
  observation: facadeObservation,
  dimensions: dimensionsSchema.optional(),
  measured: dimensionsSchema.optional(),
  corrections: facadeObservation
    .pick({
      roof: true,
      storeys: true,
      windows: true,
      doors: true,
      widthRatio: true,
      wallColour: true,
      massing: true,
      porch: true,
      terrace: true,
      wallMaterial: true,
      roofTone: true,
    })
    .partial()
    .optional(),
})
/** A local revision uses retained observation and never starts a model process. */
export function reviseBrief(raw: unknown) {
  const { observation, dimensions, measured, corrections = {} } = revisions.parse(raw)
  const result = createDesignBrief({ ...observation, ...corrections }, dimensions, measured)
  return { ...result, evidence: { origin: 'local-revision' as const, observation, corrections } }
}
