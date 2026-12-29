import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { readFile, realpath } from 'node:fs/promises'
import { extname, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.opus': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}

/** No dev middleware, routing fallback, API, COOP/COEP or root aliases. */
export async function servePages({ host = '127.0.0.1', prefix = '/forma/', allow, tls } = {}) {
  const root = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)))
  const errors = [],
    requests = new Set()
  const serve = async (req, res) => {
    try {
      if (allow && !allow(req.socket.remoteAddress)) return res.writeHead(403).end()
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      if (!path.startsWith(prefix) || !['GET', 'HEAD'].includes(req.method)) throw Error('not static')
      const file = await realpath(resolve(root, path.slice(prefix.length) || 'index.html'))
      if (relative(root, file).startsWith('..')) throw Error('outside dist')
      const data = await readFile(file)
      requests.add(path)
      res.writeHead(200, {
        'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
        'Content-Length': data.length,
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : data)
    } catch {
      errors.push(req.method + ' ' + req.url)
      res.writeHead(404).end('Not found')
    }
  }
  const server = tls ? createSecureServer(tls, serve) : createServer(serve)
  await new Promise((ok, fail) => server.once('error', fail).listen(0, host, ok))
  return {
    url: (tls ? 'https://' : 'http://') + host + ':' + server.address().port + prefix,
    errors,
    requests,
    close: () => new Promise((done) => server.close(done)),
  }
}
