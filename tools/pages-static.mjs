import { createServer } from 'node:http'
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
export async function servePages() {
  const root = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)))
  const prefix = '/forma/'
  const errors = [],
    requests = new Set()
  const server = createServer(async (req, res) => {
    try {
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
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    errors,
    requests,
    close: () => new Promise((done) => server.close(done)),
  }
}
