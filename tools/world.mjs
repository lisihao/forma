import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { tsImport } from 'tsx/esm/api'
import { listProviders } from './ai-providers.mjs'
import { allowedRequest } from './sculta-forge.mjs'

let compiler
function runtime() {
  return (compiler ??= tsImport('./world-compiler.ts', import.meta.url).then((api) =>
    api.createWorldCompiler(),
  ))
}
const reject = (status, message) => Object.assign(Error(message), { status })
async function readJson(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? ''))
    throw reject(415, 'Expected application/json')
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    if ((bytes += chunk.length) > 256 * 1024) throw reject(413, '世界蓝图超过 256 KiB')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw reject(400, '请检查 JSON 格式')
  }
}

let busy = false
export function worldMiddleware(req, res, next) {
  const route = /^\/api\/forma\/world\/(providers|generate|compile)$/.exec(req.url?.split('?')[0])?.[1]
  if (!route) return next()
  function send(status, value) {
    if (res.destroyed || res.writableEnded) return
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(JSON.stringify(value))
  }
  void (async () => {
    if (!allowedRequest(req)) throw reject(403, 'Forbidden')
    if (req.method !== (route === 'providers' ? 'GET' : 'POST')) throw reject(405, 'Method not allowed')
    if (route === 'providers') return send(200, await listProviders())
    const body = await readJson(req)
    if (busy) throw reject(429, '已有世界正在编译')
    busy = true
    const owner = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) owner.abort()
    })
    try {
      const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(420000)])
      const service = await runtime()
      send(200, await service[route](body, { signal }))
    } finally {
      busy = false
    }
  })().catch((e) => send(e.status ?? 422, { error: e.message?.slice(0, 1600) ?? '编译失败', ai: e.ai }))
}

async function main() {
  const {
    positionals: [action, file, extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: 'string' },
      model: { type: 'string' },
      mode: { type: 'string' },
      baseUrl: { type: 'string' },
      timeoutMs: { type: 'string' },
      'apiKey-stdin': { type: 'boolean' },
      prompt: { type: 'string' },
      out: { type: 'string' },
    },
  })
  const { provider = 'codex', prompt, out, 'apiKey-stdin': key, ...settings } = values
  if (action === 'providers') return console.log(JSON.stringify(await listProviders(), null, 2))
  if (extra || !['compile', 'generate'].includes(action) || (action === 'compile' ? !file : !prompt))
    throw Error(
      '用法：world providers | compile 蓝图.json [--out 应用.json] | generate [蓝图.json] --provider codex --prompt "需求" [--out 蓝图.json]',
    )
  const current = file ? JSON.parse(await readFile(file, 'utf8')) : undefined
  if (key) {
    if (process.stdin.isTTY || action !== 'generate') throw Error('请通过管道为 generate 提供密钥')
    let secret = ''
    for await (const chunk of process.stdin) {
      secret += chunk
      if (secret.length > 4098) throw Error('密钥过长')
    }
    settings.apiKey = secret.trim()
  }
  const service = await runtime()
  const result =
    action === 'compile'
      ? await service.compile(current)
      : await service.generate({ provider, settings, prompt, current })
  if (out) {
    await writeFile(out, JSON.stringify(action === 'compile' ? result.spec : result.ir, null, 2) + '\n')
    console.log(JSON.stringify({ out, assets: result.assets, receipt: result.receipt }, null, 2))
  } else console.log(JSON.stringify(result, null, 2))
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message)
    if (e.ai) console.error(JSON.stringify(e.ai))
    process.exitCode = 1
  })
}
