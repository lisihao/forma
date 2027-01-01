import { findAgy, invokeAgy, probeAgy } from './agy'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { z } from 'zod'
import { findCodexExecutable, invokeCodexJson } from '../capability-dev/strong-model'
import { localLumen, trustedLumenRoot } from '../render/lumen-bridge'
import {
  usageSchema,
  type Vendor,
  type Profile,
  type Probe,
  type LocalTool,
  type Usage,
  type ModelEntry,
  type inputFile,
} from '../../src/compute/contract'
import { json } from './transport'

const status = (ready: boolean, detail: string): Probe => ({ ready, detail })
export async function probeNative(id: 'apple' | 'codex') {
  if (id === 'codex') {
    const cli = await findCodexExecutable()
    return status(!!cli, cli ? '已找到 CLI · 使用时验证登录' : '未找到 CLI')
  }
  try {
    const job = promisify(execFile)(resolve('.local/model-planner'), [], {
      timeout: 4500,
      maxBuffer: 8000,
    })
    job.child.stdin?.on('error', () => {}).end('{"mode":"status"}')
    if (JSON.parse((await job).stdout).available) return status(true, '系统模型已就绪')
  } catch {
    /* Unsupported on CI and on machines without Apple Intelligence. */
  }
  return status(false, '系统模型未就绪')
}
export async function probeTool(id: LocalTool, entry: Profile['tools'][LocalTool], origin: string) {
  const custom = entry.path
  if (id === 'humanoit') {
    const dir =
      custom || process.env.HUMANOIT_PREVIEW_HOME || join(homedir(), 'Forma-Private-Assets', 'Humanoit')
    const assets = await stat(join(dir, 'PrivateAssets/CharacterRuntime')).then(
      (s) => s.isDirectory(),
      () => false,
    )
    let mcp = '未启动'
    try {
      const { parentOrigin } = await json(
        'http://127.0.0.1:5872',
        '/forma-status',
        z.object({ parentOrigin: z.string() }),
        { timeout: 1300 },
      )
      mcp = parentOrigin === origin ? '已连接' : '当前地址未授权'
    } catch {
      /* Detection never starts the workbench. */
    }
    return status(
      assets && mcp === '已连接',
      (assets ? '资产目录已找到' : '未找到资产目录') + ' · MCP ' + mcp,
    )
  }
  if (id === 'lumen') {
    const installed = await localLumen(custom || undefined)
    if (installed && custom && resolve(custom) !== trustedLumenRoot())
      return status(false, '已找到 0.9.0，设置 FORMA_LUMEN_HOME 后重启以启用')
    return status(
      !!installed,
      installed ? '已检测到 0.9.0' + (installed.denoiser ? ' · OIDN' : '') : '未找到 Lumen 0.9.0',
    )
  }
  const app = id === 'blender' ? 'Blender' : 'Angelo'
  const all = custom
    ? [custom]
    : [
        '/Applications/' + app + '.app/Contents/MacOS/' + app,
        ...(process.env.PATH || '')
          .split(delimiter)
          .filter(Boolean)
          .map((dir) => join(dir, id)),
      ]
  for (const path of all) {
    try {
      if ((await stat(path)).isFile()) {
        await access(path, constants.X_OK)
        return status(true, '已找到可执行文件')
      }
    } catch {
      /* probe only */
    }
  }
  return status(false, '未找到可执行文件')
}
function headers(id: Vendor, key?: string): Record<string, string> {
  if (!key) return {}
  if (id === 'gemini') return { 'x-goog-api-key': key }
  if (id === 'claude') return { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
  return { Authorization: 'Bearer ' + key }
}
export async function probeModel(
  id: Vendor,
  profile: ModelEntry,
  key: string | undefined,
  signal: AbortSignal,
) {
  if (id === 'agy') return probeAgy(profile.model, signal)
  if (id === 'apple' || id === 'codex') return probeNative(id)
  const list = await json(
    profile.base,
    '/models',
    z.object({
      models: z.array(z.object({ name: z.string() })).optional(),
      data: z.array(z.object({ id: z.string() })).optional(),
    }),
    { headers: headers(id, key), signal },
  )
  const found =
    list.models?.some((r) => r.name.replace(/^models\//, '') === profile.model) ||
    list.data?.some((r) => r.id === profile.model)
  return status(!!found, found ? '已连通 · 已找到模型' : '服务已连接，未找到所选模型')
}
export type Completion = { data: unknown; usage: Usage | null }
export type RequestSpec = {
  prompt: string
  instruction: string
  schema: object
  image?: z.infer<typeof inputFile>
}
// Normalize provider dialects here. Auth headers & raw error bodies stay on the local service.
export async function complete(
  id: Vendor,
  model: ModelEntry,
  key: string | undefined,
  req: RequestSpec,
  signal: AbortSignal,
): Promise<Completion> {
  const { prompt, instruction, schema, image } = req
  if (id === 'agy') {
    const command = await findAgy()
    if (!command) throw Error('未找到本机命令行工具。')
    return invokeAgy(command, model.model, req, signal)
  }
  if (id === 'codex') {
    const command = await findCodexExecutable()
    if (!command || image) throw Error('当前 CLI 仅接受文字。')
    const r = await invokeCodexJson(
      { command, signal, prompt, instruction, model: model.model, secrets: [], timeoutMs: 360000 },
      schema,
    )
    return { data: r.data, usage: r.usage ? { ...r.usage, cached: r.cached } : null }
  }
  if (id === 'apple') throw Error('本机系统模型使用专用的离线通道。')
  const text =
    instruction +
    '\nReturn only JSON conforming to this schema.\n' +
    JSON.stringify(schema) +
    '\n' +
    prompt
  const max_tokens = Math.min(16384, model.budget)
  const { path, body } =
    id === 'gemini'
      ? {
          path: '/models/' + encodeURIComponent(model.model) + ':generateContent',
          body: {
            contents: [
              {
                role: 'user',
                parts: [
                  { text },
                  ...(image ? [{ inlineData: { mimeType: image.mime, data: image.base64 } }] : []),
                ],
              },
            ],
            generationConfig: { responseMimeType: 'application/json', maxOutputTokens: max_tokens },
          },
        }
      : id === 'claude'
        ? {
            path: '/messages',
            body: {
              model: model.model,
              max_tokens,
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text },
                    ...(image
                      ? [
                          {
                            type: 'image',
                            source: { type: 'base64', media_type: image.mime, data: image.base64 },
                          },
                        ]
                      : []),
                  ],
                },
              ],
            },
          }
        : {
            path: '/chat/completions',
            body: {
              model: model.model,
              max_tokens,
              messages: [
                {
                  role: 'user',
                  content: image
                    ? [
                        { type: 'text', text },
                        {
                          type: 'image_url',
                          image_url: { url: 'data:' + image.mime + ';base64,' + image.base64 },
                        },
                      ]
                    : text,
                },
              ],
            },
          }
  const r = await json(model.base, path, z.record(z.string(), z.any()), {
    method: 'POST',
    headers: headers(id, key),
    body,
    timeout: 180000,
    signal,
  })
  const u = r.usage ?? r.usageMetadata
  const usage = usageSchema.safeParse({
    input: u?.prompt_tokens ?? u?.input_tokens ?? u?.promptTokenCount,
    output: u?.completion_tokens ?? u?.output_tokens ?? u?.candidatesTokenCount,
    cached:
      u?.prompt_tokens_details?.cached_tokens ??
      u?.cache_read_input_tokens ??
      u?.cachedContentTokenCount ??
      0,
  })
  const answer =
    r.choices?.[0]?.message?.content ??
    r.content?.[0]?.text ??
    r.candidates?.[0]?.content?.parts?.[0]?.text
  if (typeof answer !== 'string' || (key && answer.includes(key)))
    throw Error('模型未返回可用的 JSON。')
  try {
    return {
      data: JSON.parse(answer.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')),
      usage: usage.success ? usage.data : null,
    }
  } catch {
    throw Error('模型输出未通过格式校验。')
  }
}
