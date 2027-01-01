import { center } from '../compute/center'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { lumenEndpoint } from '../render/lumen-middleware'
import { createGmailSource, type GmailRunner } from './gmail'
import { analyzePhoto, availability } from './inference'
import { analyzeBrief, reviseBrief } from './brief'
import { generateStrongTemplate, proposeRevision } from './strong-template'
import { generateTemplateDesign } from './template-planner'
import { captureTemplate, packTemplate } from '../../src/world-ir/design-template'

const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status') }),
  z.strictObject({ op: z.literal('search'), query: z.string().trim().min(1).max(500) }),
  z.strictObject({ op: z.literal('images'), message: z.string().max(300) }),
  z.strictObject({
    op: z.literal('attachment'),
    message: z.string().max(300),
    image: z.string().max(300),
    approved: z.literal(true),
  }),
  z.strictObject({ op: z.literal('forget') }),
  z.strictObject({ op: z.literal('design'), input: z.unknown() }),
  z.strictObject({ op: z.literal('brief'), input: z.unknown() }),
  z.strictObject({
    op: z.literal('template'),
    input: z.unknown(),
    style: z.string().trim().min(1).max(40),
    attribution: z.string().trim().min(1).max(160),
  }),
  z.strictObject({
    op: z.literal('create-template'),
    ticket: z.string().uuid(),
    input: z.unknown(),
    attribution: z.string().trim().min(1).max(160),
  }),
  z.strictObject({ op: z.literal('change-template'), ticket: z.string().uuid(), input: z.unknown() }),
  z.strictObject({ op: z.literal('revise-brief'), input: z.unknown() }),
])
type Lease = { source: ReturnType<typeof createGmailSource>; expires: number; abort: AbortController }
type Dependencies = { mail?: GmailRunner; analyze?: typeof analyzePhoto }
const lifetime = 5 * 60_000

function local(req: IncomingMessage, binary: boolean) {
  const host = req.headers.host
  return (
    !!host &&
    /^(localhost|127\.0\.0\.1|\[::1\]):[0-9]+$/i.test(host) &&
    Number(host.slice(host.lastIndexOf(':') + 1)) === req.socket.localPort &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    req.method === 'POST' &&
    req.headers.origin === 'http://' + host &&
    (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin') &&
    (binary
      ? req.headers['content-type'] === 'model/gltf-binary'
      : /^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? ''))
  )
}
async function read(req: IncomingMessage) {
  const buffers: Buffer[] = []
  let bytes = 0
  for await (const data of req) {
    bytes += data.length
    if (bytes <= 11_200_000) buffers.push(data)
  }
  if (bytes > 11_200_000) throw Error('图片过大，请选择 8 MiB 以内的照片。')
  try {
    return command.parse(JSON.parse(Buffer.concat(buffers).toString('utf8')))
  } catch {
    throw Error('请确认选择的邮件、附件与读取范围。')
  }
}

// A volatile, per-picker grant. No account, message, file name or input is
// available to a second tab via a shared "current attachment".
export function designMiddleware(options: Dependencies = {}) {
  const leases = new Map<string, Lease>()
  const lumen = lumenEndpoint()
  let active = 0
  function forget(id: string) {
    const lease = leases.get(id)
    leases.delete(id)
    lease?.abort.abort()
  }
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const picture = req.url === '/api/design/lumen'
    if (!picture && req.url !== '/api/design') return next()
    const reply = (value: unknown, status = 200) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      res.end(JSON.stringify(value))
    }
    const id = req.headers['x-forma-selection']
    if (!local(req, picture) || typeof id !== 'string' || !z.uuid().safeParse(id).success)
      return reply({ error: '仅允许本机工作台发起请求。' }, 403)
    const controller = new AbortController()
    const signal = controller.signal
    res.once('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    if (picture) {
      void lumen(req, res, signal).catch(() => reply({ error: '无法连接本机 Lumen。' }, 500))
      return
    }
    void (async () => {
      const body = await read(req)
      signal.throwIfAborted()
      if (body.op === 'status') return reply({ ...availability(), sample: !!options.mail })
      if (body.op === 'forget') {
        forget(id)
        return reply({ ok: true })
      }
      if (body.op === 'revise-brief') return reply(reviseBrief(body.input))
      if (
        body.op === 'design' ||
        body.op === 'brief' ||
        body.op === 'template' ||
        body.op === 'create-template' ||
        body.op === 'change-template'
      ) {
        if (active >= 2) return reply({ error: '设计模型正忙，请稍后再试。' }, 429)
        active++
        try {
          if (body.op === 'create-template' || body.op === 'change-template')
            center().consume('design', body.ticket, body.input)
          if (body.op === 'create-template')
            return reply(await generateStrongTemplate(body.input, body.attribution, signal))
          if (body.op === 'change-template') return reply(await proposeRevision(body.input, signal))
          if (body.op === 'template') {
            await center().initialize(req.headers.origin!)
            const { config, title, category, tags, evidence } = await center().run(
              'design',
              'apple',
              signal,
              async (s) => {
                const data = await generateTemplateDesign(body.input, s)
                return { ...data, usage: data.evidence.usage }
              },
            )
            signal.throwIfAborted()
            const template = captureTemplate(
              {
                uri: 'asset://local/design-' + crypto.randomUUID() + '@1',
                source: 'ai_generated',
                title,
                category,
                tags,
                style: body.style,
                attribution: body.attribution,
                license: '未指定授权',
                generation: evidence,
                slots: config.design.parameters.map(({ key }) => ({
                  kind: 'number',
                  key,
                  parameter: key,
                })),
              },
              config,
            )
            return reply(await packTemplate(template))
          }
          return reply(
            await (body.op === 'brief' ? analyzeBrief : (options.analyze ?? analyzePhoto))(
              body.input,
              signal,
            ),
          )
        } finally {
          active--
        }
      }
      if (body.op === 'search') {
        forget(id)
        if (leases.size >= 12) return reply({ error: '请先关闭多余的邮件选择器。' }, 429)
        const lease = {
          source: createGmailSource({ run: options.mail }),
          abort: new AbortController(),
          expires: Date.now() + lifetime,
        }
        leases.set(id, lease)
        setTimeout(() => {
          if (leases.get(id) === lease) forget(id)
        }, lifetime).unref()
        try {
          return reply(
            await lease.source.search(body.query, AbortSignal.any([signal, lease.abort.signal])),
          )
        } catch (e) {
          if (leases.get(id) === lease) forget(id)
          throw e
        }
      }
      const lease = leases.get(id)
      if (!lease || lease.expires <= Date.now())
        return reply({ error: '邮件选择已过期，请重新搜索。' }, 409)
      const abort = AbortSignal.any([signal, lease.abort.signal])
      if (body.op === 'images') return reply(await lease.source.images(body.message, abort))
      const result = await lease.source.read(body.message, body.image, abort)
      if (leases.get(id) === lease) forget(id)
      reply(result)
    })().catch((e) =>
      reply({ error: e instanceof Error ? e.message : '本机服务未完成此次请求。' }, 400),
    )
  }
}
