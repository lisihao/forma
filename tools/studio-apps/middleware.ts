import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { center } from '../compute/center'
import { studioDevices } from './devices'
const run = promisify(execFile)
const sentence = z.string().trim().min(1).max(620)
export const planning = z.strictObject({
  request: sentence,
  instructions: z.string().max(7000),
  fields: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/),
        guide: sentence,
        choices: z.array(z.string().trim().min(1).max(140)).min(1).max(64).optional(),
      }),
    )
    .min(1)
    .max(24),
})
export async function localSelection(raw: unknown, signal: AbortSignal) {
  const input = planning.parse(raw)
  const payload = JSON.stringify(input)
  if (Buffer.byteLength(payload) > 24576) throw Error('规划上下文过大。')
  const t = performance.now()
  const job = run(resolve('.local/studio-tool-planner'), [], {
    signal,
    timeout: 48000,
    maxBuffer: 32000,
    encoding: 'utf8',
  })
  job.child.stdin!.end(payload)
  const { stdout } = await job
  const reply = JSON.parse(stdout)
  if (reply.error) throw Error(reply.error)
  for (const f of input.fields) {
    const v = reply.result?.[f.key]
    if (typeof v !== 'string' || (f.choices && !f.choices.includes(v)))
      throw Error('本机模型未选择提供的工具。')
  }
  return { ...reply, elapsedMs: Math.round(performance.now() - t) }
}
export function permittedOrigin(req: IncomingMessage) {
  const { host, origin } = req.headers
  return (
    req.method === 'POST' &&
    !!host &&
    /^(?:localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{2,4}$/.test(host) &&
    origin === 'http://' + host &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    req.headers['content-type'] === 'application/json' &&
    req.headers['x-forma-studio'] === '1' &&
    (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
  )
}
export function studioMiddleware() {
  const devices = studioDevices()
  let modelBusy = false
  const handle = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/api/studio-apps/')) return next()
    const reply = (data: unknown, code = 200) => {
      if (res.writableEnded || res.destroyed) return
      res.writeHead(code, {
        'Content-Type': 'application/json;charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      res.end(JSON.stringify(data))
    }
    if (!permittedOrigin(req)) return reply({ error: '仅限本机同源工作台' }, 403)
    const abort = new AbortController()
    res.on('close', () => {
      if (!res.writableEnded) abort.abort()
    })
    try {
      const buffers: Buffer[] = []
      let size = 0
      for await (const b of req) {
        size += b.length
        if (size > 32768) throw Error('请求过长')
        buffers.push(b)
      }
      const args: unknown = JSON.parse(Buffer.concat(buffers).toString('utf-8'))
      const op = req.url.slice('/api/studio-apps/'.length)
      if (op === 'select') {
        if (modelBusy) return reply({ error: '本机模型正在忙，请稍后重试。' }, 409)
        modelBusy = true
        try {
          await center().initialize(req.headers.origin!)
          if (center().state().routes.planning !== 'apple') throw Error('请通过当前规划路由调用。')
          return reply(
            await center().run('planning', 'apple', abort.signal, (s) => localSelection(args, s)),
          )
        } finally {
          modelBusy = false
        }
      }
      if (op === 'mirror') {
        if (!center().state().tools.humanoit.enabled) throw Error('更衣镜已在算力配置中停用。')
        const r = await fetch('http://127.0.0.1:5872/forma-status', {
          signal: AbortSignal.timeout(1600),
          redirect: 'error',
        })
        const data = await r.json()
        if (!r.ok || data.parentOrigin !== req.headers.origin)
          throw Error('工作台尚未授权当前本机地址。')
        return reply({ available: true })
      }
      if (op === 'session') return reply({ id: randomUUID() })
      return reply(await devices.handle(op, args, req.headers.origin!, abort.signal))
    } catch (e) {
      reply({ error: e instanceof Error ? e.message : '本机服务不可用' }, 400)
    }
  }
  return { handle, close: devices.close }
}
