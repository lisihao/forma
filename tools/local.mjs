import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const defaultPlanner = fileURLToPath(new URL('../.local/forma-planner', import.meta.url))
const MAX_BODY = 8192
const MAX_OUTPUT = 65536
const clean = (s, max) =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[\x00-\x1f\x7f]/.test(s)
const validUsage = (u) =>
  u && ['input', 'output', 'cached'].every((k) => Number.isSafeInteger(u[k]) && u[k] >= 0)
const validResult = (result, input) => {
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    typeof result.available !== 'boolean'
  )
    return false
  if (result.error !== undefined) return typeof result.error === 'string' && result.error.length > 0
  if (input.mode === 'status') return true
  if (!result.available || !validUsage(result.usage) || !Number.isFinite(result.ms) || result.ms < 0)
    return false
  if (input.mode === 'rule') {
    const d = result.draft
    return (
      !!d &&
      ['left', 'right'].includes(d.side) &&
      clean(d.label, 32) &&
      Number.isFinite(d.percent) &&
      d.percent >= 0 &&
      d.percent <= 100 &&
      Number.isInteger(d.limit) &&
      d.limit >= 0 &&
      d.limit <= 16 &&
      Number.isFinite(d.extra) &&
      d.extra >= 0 &&
      d.extra <= 1000000
    )
  }
  const w = result.world
  return (
    !!w &&
    clean(w.title, 48) &&
    ['coast', 'studio', 'sunset'].includes(w.setting) &&
    ['arc', 'line', 'steps', 'islands'].includes(w.layout) &&
    ['wood', 'linen', 'stone'].includes(w.material) &&
    Array.isArray(w.items) &&
    w.items.length > 0 &&
    w.items.length <= input.items.length &&
    new Set(w.items).size === w.items.length &&
    w.items.every((item) => input.items.includes(item))
  )
}
const loopback = (s) => s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1'

// A factory permits isolated tests; the production handler always uses the fixed local executable.
export function createLocal({ plannerPath = defaultPlanner, timeoutMs = 90000 } = {}) {
  let active = false
  return function local(req, res, next) {
    const path = (req.url || '').split('?')[0]
    if (path !== '/api/forma/status' && path !== '/api/forma/plan') return next()
    let done = false,
      child,
      timer
    const finish = (status, result) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (child && child.exitCode === null && child.signalCode === null) child.kill()
      if (!res.destroyed && !res.writableEnded) {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(JSON.stringify(result))
      }
    }
    const fail = (status, error) => finish(status, { available: false, error })
    const host = req.headers.host
    let origin
    try {
      if (typeof host !== 'string' || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host))
        throw Error()
      origin = new URL(`http://${host}`).origin
      if (!loopback(req.socket.remoteAddress)) throw Error()
      if (req.headers.origin && req.headers.origin !== origin) throw Error()
      if (path.endsWith('/plan') && req.headers.origin !== origin) throw Error()
    } catch {
      fail(403, '仅允许本机同源请求')
      return
    }
    const method = path.endsWith('/status') ? 'GET' : 'POST'
    if (req.method !== method) {
      fail(405, '请求方法无效')
      return
    }
    if (active) {
      fail(429, '本机模型正在处理其他请求')
      return
    }
    const run = (input) => {
      if (done) return
      if (active) {
        fail(429, '本机模型正在处理其他请求')
        return
      }
      active = true
      try {
        child = spawn(plannerPath, [], { stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        active = false
        fail(503, `启动本机模型失败: ${error.message}`)
        return
      }
      let stdout = '',
        stderr = ''
      clearTimeout(timer)
      timer = setTimeout(() => fail(504, '本机模型请求超时'), timeoutMs)
      res.once('close', () => {
        if (!res.writableEnded) {
          done = true
          clearTimeout(timer)
          child.kill()
        }
      })
      child.once('error', (error) => fail(503, `启动本机模型失败: ${error.message}`))
      child.stdin.on('error', (error) => {
        if (error.code !== 'EPIPE') fail(502, `写入模型失败: ${error.message}`)
      })
      child.stdout.on('data', (chunk) => {
        stdout += chunk
        if (Buffer.byteLength(stdout) > MAX_OUTPUT) fail(502, '模型输出过长')
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk
        if (Buffer.byteLength(stderr) > MAX_OUTPUT) fail(502, '模型错误输出过长')
      })
      child.once('close', (code) => {
        active = false
        if (done) return
        if (code !== 0) {
          fail(502, `模型进程退出 (${code}): ${stderr.slice(0, 512)}`)
          return
        }
        try {
          const result = JSON.parse(stdout)
          if (!validResult(result, input)) {
            const receipt = { available: false, error: '模型返回了无效回执' }
            if (result && typeof result === 'object') {
              if ('draft' in result) receipt.draft = result.draft
              else if ('world' in result) receipt.draft = result.world
              if ('usage' in result) receipt.usage = result.usage
            }
            finish(502, receipt)
            return
          }
          finish(200, result)
        } catch {
          fail(502, '模型返回了无效回执')
        }
      })
      child.stdin.end(JSON.stringify(input))
    }
    if (method === 'GET') {
      run({ mode: 'status' })
      return
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      fail(415, '请求必须为 JSON')
      return
    }
    timer = setTimeout(() => fail(408, '读取请求超时'), timeoutMs)
    let body = '',
      bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY) {
        fail(413, '请求过长')
        req.resume()
      } else body += chunk
    })
    req.once('error', (error) => fail(400, `读取请求失败: ${error.message}`))
    req.once('aborted', () => {
      done = true
      clearTimeout(timer)
    })
    req.once('end', () => {
      if (done) return
      let data
      try {
        data = JSON.parse(body)
      } catch {
        fail(400, '请求 JSON 无效')
        return
      }
      if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        !['world', 'rule'].includes(data.mode) ||
        !clean(data.prompt, 500) ||
        !Array.isArray(data.items) ||
        data.items.length < 1 ||
        data.items.length > 16 ||
        !data.items.every((item) => clean(item, 24)) ||
        new Set(data.items).size !== data.items.length ||
        Object.keys(data).some((key) => !['mode', 'prompt', 'items'].includes(key))
      ) {
        fail(400, '请求或物件列表无效')
        return
      }
      run(data)
    })
  }
}
export const local = createLocal()
