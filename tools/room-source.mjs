import https from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const MAX_BODY = 8192,
  MAX_HTML = 4_000_000,
  TIMEOUT = 15000,
  MAX_ACTIVE = 4
let active = 0
class SourceError extends Error {}
function allowed(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new SourceError('网址无效')
  let u
  try {
    u = new URL(value)
  } catch {
    throw new SourceError('网址无效')
  }
  if (
    u.protocol !== 'https:' ||
    !['www.ikea.cn', 'ikea.cn'].includes(u.hostname) ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    !/^\/cn\/zh\/(?:p|cat)\/[a-z0-9-]+\/?$/i.test(u.pathname)
  )
    throw new SourceError('仅支持宜家中国公开商品和分类页面；其他网站请粘贴 HTML 导入')
  u.hash = ''
  return u
}
function publicAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number)
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113)
    )
  }
  // Accept only ordinary global IPv6 unicast; mapped IPv4 and special-use ranges are rejected.
  return isIP(ip) === 6 && /^[23][0-9a-f]{0,3}:/i.test(ip) && !/^2001:(?:db8|0|2|10|20):/i.test(ip)
}
async function getPage(url, signal, redirects = 0) {
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, verbatim: true }),
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new SourceError('读取超时')), { once: true }),
    ),
  ])
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw new SourceError('网站地址不可用')
  const address = addresses[0]
  const response = await new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        signal,
        headers: { accept: 'text/html,application/xhtml+xml', 'accept-encoding': 'identity' },
        lookup: (_host, options, cb) =>
          options.all ? cb(null, [address]) : cb(null, address.address, address.family),
      },
      resolve,
    )
    request.on('error', reject)
    request.end()
  })
  const status = response.statusCode || 0
  if ([301, 302, 303, 307, 308].includes(status)) {
    response.destroy()
    if (redirects >= 3 || !response.headers.location) throw new SourceError('重定向无效或次数过多')
    return getPage(allowed(new URL(response.headers.location, url).href), signal, redirects + 1)
  }
  if (status < 200 || status >= 300) {
    response.destroy()
    throw new SourceError(`网站返回 HTTP ${status}`)
  }
  if (
    !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(
      response.headers['content-type'] || '',
    ) ||
    (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')
  ) {
    response.destroy()
    throw new SourceError('网站没有返回支持的 HTML')
  }
  if (Number(response.headers['content-length']) > MAX_HTML) {
    response.destroy()
    throw new SourceError('网页过大')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response) {
    bytes += chunk.length
    if (bytes > MAX_HTML) {
      response.destroy()
      throw new SourceError('网页过大')
    }
    chunks.push(chunk)
  }
  return { url: url.href, html: Buffer.concat(chunks).toString('utf8') }
}
export async function roomSource(req, res, next) {
  if (req.url?.split('?')[0] !== '/api/home/read') return next()
  const reply = (status, body) => {
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(JSON.stringify(body))
    }
  }
  if (req.method !== 'POST') return reply(405, { error: '仅支持 POST' })
  const host = req.headers.host || '',
    remote = req.socket.remoteAddress || '',
    scheme = req.socket.encrypted ? 'https' : 'http'
  if (
    !/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(host) ||
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) ||
    req.headers.origin !== `${scheme}://${host}` ||
    (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
  )
    return reply(403, { error: '只接受同源的本机页面请求' })
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
    return reply(400, { error: '请提交 JSON' })
  if (active >= MAX_ACTIVE) return reply(503, { error: '读取任务过多，请稍后重试' })
  active++
  const controller = new AbortController(),
    timer = setTimeout(() => {
      controller.abort()
      if (!req.complete) {
        reply(408, { error: '请求超时' })
        req.destroy()
      }
    }, TIMEOUT)
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) return reply(413, { error: '请求内容过大' })
      chunks.push(chunk)
    }
    let input
    try {
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return reply(400, { error: 'JSON 格式不正确' })
    }
    const url = allowed(input?.url)
    return reply(200, await getPage(url, controller.signal))
  } catch (error) {
    return reply(controller.signal.aborted ? 504 : error instanceof SourceError ? 400 : 502, {
      error: controller.signal.aborted
        ? '读取超时'
        : error instanceof SourceError
          ? error.message
          : '连接或读取网站失败',
    })
  } finally {
    clearTimeout(timer)
    active--
  }
}
