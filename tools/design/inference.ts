import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modelPath = () => process.env.FORMA_DEPTH_ONNX || resolve(root, '.local/depth-small.onnx')
const planner = resolve(root, '.local/design-planner')
const estimate = resolve(root, 'tools/design/estimate.py')
export const analysisRequest = z.strictObject({
  image: z
    .string()
    .min(16)
    .max(11184812)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/),
  brief: z.string().trim().max(600),
  planner: z.enum(['apple', 'manual']),
  approved: z.literal(true),
})
export function availability() {
  return { depth: existsSync(modelPath()), apple: existsSync(planner) }
}

// Only a length-bounded pipe carries the source. Do not put data in arguments,
// a file, request URLs or the error text returned to the client.
function run(bin: string, args: string[], input: Buffer, signal: AbortSignal, failure: string) {
  return new Promise<Record<string, unknown>>((accept, reject) => {
    signal.throwIfAborted()
    const child = spawn(bin, args, {
      cwd: root,
      signal,
      timeout: 90000,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        TMPDIR: process.env.TMPDIR,
        PYTHONDONTWRITEBYTECODE: '1',
      },
    })
    const chunks: Buffer[] = []
    let size = 0
    child.stdout.on('data', (c: Buffer) => {
      size += c.length
      if (size > 1800000) child.kill()
      else chunks.push(c)
    })
    child.once('error', () => reject(Error(failure)))
    child.stdin.on('error', () => {
      /* process exit is authoritative */
    })
    child.once('close', (code) => {
      if (signal.aborted || code !== 0 || size > 1800000) return reject(Error(failure))
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!result || result.error) throw Error()
        accept(result)
      } catch {
        reject(Error(failure))
      }
    })
    child.stdin.end(input)
  })
}

export async function analyzePhoto(raw: unknown, signal: AbortSignal) {
  const body = analysisRequest.safeParse(raw)
  if (!body.success) throw Error('请确认本机处理范围，并选择 8 MiB 内的样品图片。')
  const { image, brief, planner: source } = body.data
  const bytes = Buffer.from(image, 'base64')
  if (
    bytes.length > 8 * 1024 * 1024 ||
    bytes.toString('base64') !== image ||
    !(
      bytes.readUInt16BE(0) === 0xffd8 ||
      bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
      (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    )
  )
    throw Error('请提供有效的 PNG、JPEG 或 WebP 图片。')
  if (!availability().depth) throw Error('请先配置本机估深模型 FORMA_DEPTH_ONNX。')
  if (source === 'apple' && !availability().apple)
    throw Error('设计模型尚未编译。请先执行 npm run native。')
  const depth = await run(
    'python3',
    [estimate, modelPath()],
    bytes,
    signal,
    '本机估深失败。请检查模型依赖，或换一张轮廓分明的照片。',
  )
  const proposed =
    source === 'apple'
      ? await run(
          planner,
          [],
          Buffer.from(JSON.stringify({ image, brief })),
          signal,
          '本机设计模型未能完成提案。可重试，或明确选择手动设置。',
        )
      : {
          plan: {
            title: '样品',
            observation: '已估计正面深度。展示参数由你指定。',
            uncertainty: '背面、厚度与绝对尺寸需核对。',
            depthPercent: 26,
            angle: 0,
            stand: 'none',
            finish: 'matte',
            tone: 'ivory',
          },
          vision: false,
          elapsedMs: 0,
          usage: null,
        }
  return {
    plan: proposed.plan,
    vision: proposed.vision,
    elapsedMs: proposed.elapsedMs,
    usage: proposed.usage ?? null,
    proposer: source,
    depth,
  }
}
