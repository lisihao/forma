import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { spawn } from 'node:child_process'
import { tsImport } from 'tsx/esm/api'

const defaults = {
  codex: { title: 'Codex', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-sol' },
  neon: {
    title: 'Neon / Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-pro',
  },
  ds: { title: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  local: { title: '本地模型', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen4:35b' },
  'openai-compat': { title: 'OpenAI 兼容模型', baseUrl: 'http://127.0.0.1:11434/v1', model: '' },
  apple: { title: 'Apple 本机模型', mode: 'device', model: 'Apple' },
}
const object = (v) => v && typeof v === 'object' && !Array.isArray(v)
const identifier = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(v)
const text = (v, max = 256) => typeof v === 'string' && v.length <= max && !/[\x00-\x1f\x7f]/.test(v)
function url(value) {
  let u
  try {
    u = new URL(value)
  } catch {
    throw Error('请输入有效的 API 地址')
  }
  if (
    (u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error('API 地址必须为 HTTPS 或本机 HTTP，且不能含凭据或查询参数')
  u.pathname = u.pathname.replace(/\/+$/, '')
  return u.href.replace(/\/$/, '')
}
async function executable(command) {
  if (!text(command, 1024) || !command) return undefined
  const paths = command.includes('/')
    ? [command]
    : (process.env.PATH || '')
        .split(delimiter)
        .filter(Boolean)
        .map((p) => join(p, command))
  for (const p of paths) {
    try {
      await access(p, constants.X_OK)
      return p
    } catch {}
  }
}
async function configuration() {
  let data = {}
  try {
    data = JSON.parse(await readFile(join(homedir(), '.forma/models.json'), 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw Error('无法读取 ~/.forma/models.json：请检查文件格式')
  }
  if (!object(data) || (data.providers !== undefined && !object(data.providers)))
    throw Error('模型配置格式无效')
  const configs = data.providers || {}
  const ids = new Set([...Object.keys(defaults), ...Object.keys(configs).filter(identifier)])
  const codex = (await executable(join(homedir(), '.local/bin/codex'))) || (await executable('codex'))
  const providers = await Promise.all(
    [...ids].map(async (id) => {
      const d = Object.hasOwn(defaults, id) ? defaults[id] : { title: id, baseUrl: '', model: '' }
      const c = object(configs[id]) ? configs[id] : {}
      const prefix = `FORMA_${id.toUpperCase().replaceAll('-', '_')}_`
      const env = (key) => process.env[prefix + key]
      const officialKey =
        (id === 'codex'
          ? process.env.OPENAI_API_KEY
          : id === 'neon'
            ? process.env.GEMINI_API_KEY || process.env.GEMINI_TOKEN
            : id === 'ds'
              ? process.env.DEEPSEEK_API_KEY
              : '') || ''
      const secrets = [env('API_KEY'), c.apiKey, officialKey].filter(
        (v) => typeof v === 'string' && v.length > 0,
      )
      const clean = (v, fallback = '') =>
        text(v, 2048) && !secrets.some((s) => v.includes(s)) ? v : fallback
      const cli =
        object(c.cli) &&
        text(c.cli.command, 1024) &&
        Array.isArray(c.cli.args) &&
        c.cli.args.every((a) => text(a, 2048))
          ? c.cli
          : undefined
      const command = id === 'codex' ? codex : await executable(cli?.command)
      let baseUrl = clean(env('BASE_URL') || c.baseUrl || d.baseUrl)
      try {
        if (baseUrl) baseUrl = url(baseUrl)
      } catch {
        baseUrl = ''
      }
      const normalized = (value) => {
        try {
          return url(value)
        } catch {
          return ''
        }
      }
      const key =
        env('API_KEY') ||
        (baseUrl && baseUrl === normalized(c.baseUrl || d.baseUrl) ? c.apiKey : '') ||
        (baseUrl && baseUrl === normalized(d.baseUrl) ? officialKey : '') ||
        ''
      const explicitMode = env('MODE') || c.mode
      const mode =
        id === 'apple'
          ? 'device'
          : ['http', 'cli'].includes(explicitMode)
            ? explicitMode
            : id === 'codex' && command && !key && !env('BASE_URL') && !c.baseUrl
              ? 'cli'
              : 'http'
      return {
        id,
        title: clean(c.title, d.title),
        mode,
        baseUrl,
        model: clean(env('MODEL') || c.model || d.model),
        key: typeof key === 'string' ? key : '',
        secrets,
        cli,
        command,
      }
    }),
  )
  const secrets = [...new Set(providers.flatMap((provider) => provider.secrets))]
  const contains = (value) => secrets.some((secret) => value.includes(secret))
  return providers
    .filter((provider) => !contains(provider.id))
    .map((provider) => {
      let decoded = provider.baseUrl
      try {
        decoded = decodeURIComponent(decoded)
      } catch {}
      return {
        ...provider,
        secrets,
        title: contains(provider.title) ? provider.id : provider.title,
        model: contains(provider.model) ? '' : provider.model,
        baseUrl: contains(decoded) ? '' : provider.baseUrl,
      }
    })
}
export async function listProviders() {
  return (await configuration()).map(({ id, title, mode, baseUrl, model, key, command }) => ({
    id,
    title,
    mode,
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    hasKey: !!key,
    cliAvailable: !!command,
  }))
}
function timeoutValue(value) {
  const n = value === undefined || value === '' ? 300000 : Number(value)
  if (!Number.isInteger(n) || n < 100 || n > 600000) throw Error('超时必须为 100 至 600000 毫秒')
  return n
}
function safeResult(value, secrets) {
  const contains = (v) =>
    typeof v === 'string'
      ? secrets.some((s) => s && v.includes(s))
      : v && typeof v === 'object'
        ? Object.entries(v).some(([k, x]) => contains(k) || contains(x))
        : false
  if (contains(value)) throw Error('模型响应包含密钥，已拒绝')
  return value
}
function parseCliJson(raw) {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1))
    throw Error('invalid')
  }
}
async function cliPlan(provider, prompt, options, timeout, omitModel = false) {
  const cwd = await mkdtemp(join(tmpdir(), 'forma-model-'))
  const {
    signal = new AbortController().signal,
    instruction = 'Return one JSON object only.',
    maxTokens,
  } = options
  const combined = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  try {
    combined.throwIfAborted()
    const cliModel =
      provider.id === 'codex' && /^gpt-/i.test(provider.model)
        ? provider.model.toLowerCase()
        : provider.model
    const modelFlag =
      provider.id === 'codex' && !omitModel && !['auto', 'default'].includes(cliModel.toLowerCase())
        ? ['-m', cliModel]
        : []
    const args =
      provider.id === 'codex'
        ? [
            'exec',
            '--ephemeral',
            '--ignore-user-config',
            '--skip-git-repo-check',
            '--sandbox',
            'read-only',
            '--disable',
            'shell_tool',
            '--disable',
            'unified_exec',
            '--disable',
            'apps',
            '--disable',
            'browser_use',
            '--disable',
            'computer_use',
            '-c',
            'model_reasoning_effort="low"',
            ...modelFlag,
            '-',
          ]
        : provider.cli.args
    const outcome = await new Promise((resolve, reject) => {
      const child = spawn(provider.command, args, {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, FORMA_MODEL: cliModel },
        signal: combined,
        killSignal: 'SIGKILL',
      })
      let stdout = '',
        stderr = '',
        size = 0,
        done = false
      const finish = (error, value) => {
        if (done) return
        done = true
        error ? reject(error) : resolve(value)
      }
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        size += Buffer.byteLength(chunk)
        if (size > 1_000_000) {
          child.kill('SIGKILL')
          finish(Error('模型响应过大'))
        } else stdout += chunk
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 4096) stderr += chunk.slice(0, 4096 - stderr.length)
      })
      child.stdin.on('error', () => {})
      child.once('error', () => {
        if (!combined.aborted) finish(Error('无法启动模型命令'))
      })
      child.once('close', (code) => {
        if (combined.aborted) return finish(Error('模型请求已取消或超时'))
        if (code !== 0) {
          if (
            provider.id === 'codex' &&
            !omitModel &&
            modelFlag.length &&
            /not supported/i.test(stderr)
          )
            return finish(null, { retryWithoutModel: true })
          const detail = stderr
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-2)
            .join(' | ')
            .slice(0, 240)
          const safeDetail =
            detail && !provider.secrets.some((s) => s && detail.includes(s)) ? `：${detail}` : ''
          return finish(Error(`模型命令退出 (${code ?? '中止'})${safeDetail}`))
        }
        try {
          const parsed = parseCliJson(stdout)
          if (!object(parsed)) throw Error('invalid')
          finish(null, { value: safeResult(parsed, provider.secrets) })
        } catch {
          finish(Error('模型响应无效或包含密钥'))
        }
      })
      child.stdin.end(
        `${instruction}\n只返回 JSON，不调用工具。${maxTokens ? `输出预算 ${maxTokens} tokens。` : ''}\n\n${prompt}`,
      )
    })
    if (outcome.retryWithoutModel) return cliPlan(provider, prompt, options, timeout, true)
    return outcome.value
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
let planModule
export async function resolveProvider(id, settings = {}) {
  if (
    !identifier(id) ||
    !object(settings) ||
    Object.keys(settings).some((k) => !['baseUrl', 'model', 'mode', 'apiKey', 'timeoutMs'].includes(k))
  )
    throw Error('模型配置无效')
  const source = (await configuration()).find((p) => p.id === id)
  if (!source) throw Error('未知模型提供方')
  const mode = settings.mode ?? source.mode
  if (
    !['http', 'cli', 'device'].includes(mode) ||
    (id === 'apple' ? mode !== 'device' : mode === 'device')
  )
    throw Error('模型运行方式无效')
  const suppliedKey = settings.apiKey === undefined ? '' : settings.apiKey
  if (!text(suppliedKey, 4096) || (suppliedKey && id.includes(suppliedKey))) throw Error('模型密钥无效')
  const secrets = [...source.secrets, suppliedKey].filter(Boolean)
  const model = settings.model ?? source.model
  if (!text(model, 256) || !model.trim() || secrets.some((s) => model.includes(s)))
    throw Error('模型名称无效')
  const timeout = timeoutValue(settings.timeoutMs)
  const baseUrl = mode === 'http' ? url(settings.baseUrl ?? source.baseUrl) : ''
  let decodedUrl = baseUrl
  try {
    decodedUrl = decodeURIComponent(baseUrl)
  } catch {}
  if (secrets.some((s) => s && decodedUrl.includes(s))) throw Error('API 地址无效')
  const key = suppliedKey || (baseUrl === source.baseUrl ? source.key : '')
  if (mode === 'cli' && !source.command) throw Error('模型 CLI 不可用，请检查本机配置')
  const provider = { ...source, model: model.trim(), secrets, cli: source.cli }
  return {
    id,
    title: secrets.some((s) => s && source.title.includes(s)) ? id : source.title,
    mode,
    model: provider.model,
    async plan(prompt, options = {}) {
      if (
        typeof prompt !== 'string' ||
        !object(options) ||
        (options.instruction !== undefined && typeof options.instruction !== 'string') ||
        (options.maxTokens !== undefined &&
          (!Number.isSafeInteger(options.maxTokens) ||
            options.maxTokens < 1 ||
            options.maxTokens > 100000))
      )
        throw Error('模型请求无效')
      if (secrets.some((s) => prompt.includes(s))) throw Error('请从需求和蓝图中移除密钥')
      if (mode === 'device')
        throw Error('Apple 本机模型目前只支持既有造物和规则，不支持通用 World 草案')
      if (mode === 'cli') return cliPlan(provider, prompt, options, timeout)
      planModule ??= tsImport('../src/plugins/plan.ts', import.meta.url)
      const { planWithModel } = await planModule
      try {
        const result = await planWithModel(
          'openai-compat',
          prompt,
          options.signal || new AbortController().signal,
          {
            settings: { baseUrl, model: provider.model, apiKey: key, timeoutMs: String(timeout) },
            output: {
              instruction: options.instruction || 'Return one JSON object only.',
              maxTokens: options.maxTokens || 8192,
            },
            usage: options.usage,
            servedModel: options.servedModel,
          },
        )
        return safeResult(result, secrets)
      } catch (e) {
        const message = e instanceof Error ? e.message : '模型请求失败'
        throw Error(secrets.some((s) => s && message.includes(s)) ? '模型请求失败' : message)
      }
    },
  }
}
