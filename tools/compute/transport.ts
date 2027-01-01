import { lookup } from 'node:dns/promises'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { isIP, BlockList } from 'node:net'
import { z } from 'zod'

// Only the local service can see endpoint URLs. Never follow a redirect with credentials.
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]'])
const deny = new BlockList()
for (const row of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [ip, prefix] = row.split('/')
  deny.addSubnet(ip, Number(prefix))
}
function publicIP(ip: string) {
  if (isIP(ip) === 4) return !deny.check(ip, 'ipv4')
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !/^200[12]:/i.test(ip)
}
export function endpoint(raw: string, localOnly = false) {
  const url = new URL(raw)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^[a-zA-Z0-9_./~-]*$/.test(url.pathname)
  )
    throw Error('请填写不带凭证与查询参数的 Base URL。')
  const local = loopback.has(url.hostname)
  const name = url.hostname.replace(/^\[|\]$/g, '')
  if (
    (!local && (localOnly || url.protocol !== 'https:' || (isIP(name) && !publicIP(name)))) ||
    !/^https?:$/.test(url.protocol)
  )
    throw Error('本机服务只允许回环地址，远端须使用公开 HTTPS。')
  return url.toString().replace(/\/+$/, '')
}
type Options = {
  method?: 'POST' | 'GET' | 'DELETE'
  headers?: Record<string, string>
  body?: unknown
  max?: number
  timeout?: number
  signal?: AbortSignal
}
export async function exchange(
  base: string,
  path: string,
  { method = 'GET', headers, body, max = 1_048_576, timeout = 12_000, signal }: Options = {},
) {
  const url = new URL(endpoint(base) + path)
  const local = loopback.has(url.hostname)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const ip = local ? (host === 'localhost' ? '127.0.0.1' : host) : (await lookup(host)).address
  if (!local && !publicIP(ip)) throw Error('端点解析到了不可访问的地址。')
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  const limit = AbortSignal.timeout(timeout)
  const lifetime = signal ? AbortSignal.any([signal, limit]) : limit
  lifetime.throwIfAborted()
  // Pin one validated address, with the original DNS name for TLS verification.
  return new Promise<Buffer>((accept, reject) => {
    const fail = () => reject(Error('服务未响应或拒绝请求，请核对地址和授权。'))
    const send = url.protocol === 'https:' ? https : http
    const r = send(
      {
        hostname: ip,
        port: url.port || undefined,
        servername: isIP(host) ? undefined : host,
        path: url.pathname,
        method,
        signal: lifetime,
        agent: false,
        headers: {
          host: url.host,
          ...headers,
          ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}),
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy()
          return fail()
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', fail)
        res.on('data', (b: Buffer) => {
          size += b.length
          if (size > max) {
            res.destroy()
            fail()
          } else chunks.push(b)
        })
        res.on('end', () => {
          if (res.complete && size <= max) accept(Buffer.concat(chunks))
          else fail()
        })
      },
    )
    r.on('error', fail)
    r.end(data)
  })
}
export async function json<T>(base: string, path: string, schema: z.ZodType<T>, options: Options = {}) {
  const buf = await exchange(base, path, options)
  try {
    return schema.parse(JSON.parse(buf.toString()))
  } catch {
    throw Error('返回格式与约定不符。')
  }
}
export const secret = z.string().regex(/^[\x21-\x7e]{8,2048}$/)
export function validateFile(input: { base64: string; mime: string }, max = 8 * 1024 * 1024) {
  const b = Buffer.from(input.base64, 'base64')
  const sig = b.subarray(0, 12).toString('hex')
  const mime = sig.startsWith('89504e470d0a1a0a')
    ? 'image/png'
    : sig.startsWith('ffd8ff')
      ? 'image/jpeg'
      : /^52494646.{8}57454250/.test(sig)
        ? 'image/webp'
        : sig.startsWith('676c5446')
          ? 'model/gltf-binary'
          : ''
  if (b.toString('base64') !== input.base64 || b.length > max || input.mime !== mime)
    throw Error('文件大小或格式不符合要求。')
  return b
}
