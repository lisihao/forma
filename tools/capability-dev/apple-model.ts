import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { FormaExpr } from './compiler'

const defaultPlanner =
  process.env.FORMA_CAPABILITY_PLANNER_PATH ??
  fileURLToPath(new URL('../../.local/model-planner', import.meta.url))
const usageSchema = z.strictObject({
  input: z.int().nonnegative(),
  output: z.int().nonnegative(),
  cached: z.int().nonnegative().optional(),
  calls: z.int().positive().optional(),
})
export type AppleUsage = z.infer<typeof usageSchema>

export const capabilityBriefSchema = z.strictObject({
  titleZh: z.string().min(1).max(40),
  titleEn: z.string().min(1).max(60),
  summary: z.string().min(1).max(160),
  verbs: z.array(z.string().min(1).max(40)).min(1).max(6),
  metricZh: z.string().min(1).max(24),
  metricEn: z.string().min(1).max(32),
  inputFormat: z.string().min(1).max(160),
  okName: z.string().min(1).max(60),
  okInput: z.array(z.int32()).min(1).max(16),
  okExpected: z.int32(),
  failName: z.string().min(1).max(60),
  failInput: z.array(z.int32()).min(1).max(16),
  failStatus: z.enum(['infeasible', 'invalid_input', 'missing_data']),
})
export type CapabilityBrief = z.infer<typeof capabilityBriefSchema>

const capabilityCodeSchema = z.strictObject({
  note: z.string().max(240).optional(),
  mode: z.enum(['direct', 'loop', 'pair']),
  minLen: z.int().min(0).max(16),
  start: z.enum(['0', '1', '2']),
  valid: z.string().max(240),
  itemValid: z.string().max(240),
  initAcc: z.string().max(240),
  take: z.string().max(240),
  nextAcc: z.string().max(240),
  feasible: z.string().max(240),
  output: z.string().max(240),
})

function invokePlanner(
  body: Record<string, unknown>,
  signal?: AbortSignal,
  plannerPath = defaultPlanner,
): Promise<{ raw: Record<string, unknown>; usage?: AppleUsage }> {
  const payload = JSON.stringify(body)
  const limit = body.mode === 'capability-code' ? 24 * 1024 : 8192
  if (Buffer.byteLength(payload) > limit) return Promise.reject(Error('Apple 模型输入过长'))
  return new Promise((resolve, reject) => {
    const child = execFile(
      plannerPath,
      [],
      {
        signal,
        timeout: 90_000,
        maxBuffer: 128 * 1024,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
      },
      (error, stdout) => {
        if (error) {
          if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
          return reject(
            Error(
              (error as NodeJS.ErrnoException).code === 'ENOENT'
                ? '请先运行 npm run native 编译本机 Apple 模型运行器'
                : error.killed
                  ? 'Apple 本机模型超时'
                  : 'Apple 本机模型进程中止',
            ),
          )
        }
        try {
          const parsed = JSON.parse(stdout) as Record<string, unknown>
          const usage = parsed.usage === undefined ? undefined : usageSchema.parse(parsed.usage)
          resolve({ raw: parsed, usage })
        } catch {
          reject(Error('Apple 本机模型返回了无效回执'))
        }
      },
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(payload)
  })
}

export async function probeAppleModel(signal?: AbortSignal, plannerPath = defaultPlanner) {
  try {
    const { raw } = await invokePlanner({ mode: 'status' }, signal, plannerPath)
    return raw.available === true
      ? { available: true as const, model: 'Apple FoundationModels' }
      : {
          available: false as const,
          reason: typeof raw.error === 'string' ? raw.error : '本机模型不可用',
        }
  } catch (error) {
    return {
      available: false as const,
      reason: error instanceof Error ? error.message : '本机模型不可用',
    }
  }
}

export async function draftCapabilityBrief(
  prompt: string,
  signal?: AbortSignal,
  plannerPath = defaultPlanner,
): Promise<{ brief: CapabilityBrief; usage?: AppleUsage }> {
  const { raw, usage } = await invokePlanner({ mode: 'capability-spec', prompt }, signal, plannerPath)
  if (raw.available !== true || raw.error)
    throw Error(typeof raw.error === 'string' ? raw.error : 'Apple 本机模型未返回需求草案')
  return { brief: capabilityBriefSchema.parse(raw.capability), usage }
}

export async function generateCapabilityCode(
  prompt: string,
  signal?: AbortSignal,
  plannerPath = defaultPlanner,
  fixedInputCount?: number,
): Promise<{ code: string; note?: string; usage?: AppleUsage }> {
  if (
    fixedInputCount !== undefined &&
    (!Number.isInteger(fixedInputCount) || fixedInputCount < 1 || fixedInputCount > 6)
  )
    throw Error('固定输入个数必须为 1–6')
  const { raw, usage } = await invokePlanner(
    { mode: 'capability-code', prompt, ...(fixedInputCount === undefined ? {} : { fixedInputCount }) },
    signal,
    plannerPath,
  )
  if (raw.available !== true || raw.error)
    throw Error(typeof raw.error === 'string' ? raw.error : 'Apple 本机模型未返回程序源码')
  const parsed = capabilityCodeSchema.parse(raw.capability)
  if (
    fixedInputCount !== undefined &&
    (!Number.isInteger(fixedInputCount) ||
      fixedInputCount < 1 ||
      fixedInputCount > 6 ||
      parsed.mode !== 'direct' ||
      parsed.minLen !== fixedInputCount)
  )
    throw Error('固定输入数量与模型结果不符')
  const expr: FormaExpr = {
    format: 'forma-expr/1',
    mode: parsed.mode,
    minLen: parsed.minLen,
    start: Number(parsed.start),
    valid:
      fixedInputCount === undefined
        ? parsed.valid
        : `n == ${fixedInputCount} && (${parsed.valid || '1'})`,
    itemValid: parsed.itemValid,
    initAcc: parsed.initAcc,
    take: parsed.take,
    nextAcc: parsed.nextAcc,
    feasible: parsed.feasible,
    output: parsed.output,
  }
  return {
    code: JSON.stringify(expr),
    note: parsed.note,
    usage,
  }
}
