/** SDK server: plain Node, no installed packages required. Serves only dist,
 * never source, credentials or arbitrary paths from the working directory. */
import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { resolve, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { local } from './local.mjs'
import { planner } from './planner.mjs'
import { modelPlanner } from './model-planner.mjs'
import { roomSource } from './room-source.mjs'
const port = Number(process.env.FORMA_PORT || 5350)
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('需要 1024 到 65535 之间的端口号')
const root = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)))
const ai = !process.argv.includes('--offline')
const mimes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.mesh': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.fgm': 'application/octet-stream',
  '.fgp': 'application/octet-stream',
  '.gzip': 'application/octet-stream',
  '.zip': 'application/zip',
  '.ktx2': 'image/ktx2',
  '.opus': 'audio/ogg; codecs=opus',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
}
const server = createServer({ maxHeaderSize: 12000, requestTimeout: 600000 }, async (req, res) => {
  const fail = (code, t) => {
    if (!res.writableEnded && !res.headersSent) {
      res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(t)
    }
  }
  const host = req.headers.host
  if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return fail(403, '仅限本机')
  // Only the online Habitat document can request SimReady previews.
  const habitat = req.url?.split('?')[0] === '/habitat.html'
  const metadata = ai && habitat ? ' https://huggingface.co' : ''
  const thumbnails = metadata ? metadata + ' https://*.cdn.hf.co' : ''
  res.setHeader(
    'content-security-policy',
    `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' blob: data:${metadata}; img-src 'self' data: blob:${thumbnails}; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  )
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('cross-origin-opener-policy', 'same-origin')
  res.setHeader('cross-origin-embedder-policy', 'require-corp')
  res.setHeader('referrer-policy', 'no-referrer')
  try {
    const u = new URL(req.url, 'http://' + host)
    if (u.pathname.startsWith('/api/forma/world/')) {
      const world = ai && await import('./world.mjs').catch((error) => {
        if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
        return null
      })
      if (world) return world.worldMiddleware(req, res, () => fail(404, '未知接口'))
      res.writeHead(503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: '离线模式可运行已打包的世界，请在完整的 Forma 项目中编译。' }))
    }
    if (u.pathname === '/api/forma/sculta/generate' && ai) {
      const forge = await import('./sculta-ai.mjs').catch((error) => {
        if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
        return null
      })
      if (forge) return forge.aiForgeMiddleware(req, res, () => fail(404, '未知接口'))
      res.writeHead(503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: '请在完整的 Forma 项目中启用本机造物。' }))
    }
    if (u.pathname === '/__forma/sculta') {
      // Keep the pre-built player usable without source dependencies. A bare
      // SDK or --offline never launches a process just to display an object.
      const forge = ai && await import('./sculta-forge.mjs').catch((error) => {
        if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
        return null
      })
      if (forge) return forge.scultaMiddleware(req, res, () => fail(404, '未知接口'))
      res.writeHead(req.method === 'GET' ? 200 : 503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({status: 'missing', version: null, error: '请在完整的 Forma 项目中启用本机造物。'}))
    }
    if (u.pathname === '/api/home/read') {
      if (ai) return await roomSource(req, res, () => fail(404, '未知接口'))
      res.writeHead(503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({error:'离线模式支持粘贴商品页 HTML'}))
    }
    if (u.pathname.startsWith('/api/models/')) {
      if (ai) return await modelPlanner(req, res, () => fail(404, '未知接口'))
      res.writeHead(u.pathname.endsWith('/status') ? 200 : 503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ available: false, error: '离线模式未启用本机模型' }))
    }
    if (u.pathname.startsWith('/api/forma/')) {
      if (ai) return await local(req, res, () => fail(404, '未知接口'))
      const status = u.pathname === '/api/forma/status'
      res.writeHead(status ? 200 : 503, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify(
          status ? { available: false } : { available: false, error: '离线模式未启用本机模型' },
        ),
      )
    }
    if (['/api/places/engine', '/api/places/plan'].includes(u.pathname)) {
      if (ai) return await planner(req, res, () => fail(404, '接口不可用'))
      res.writeHead(u.pathname.endsWith('engine') ? 200 : 503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ local: false }))
    }
    if (!['HEAD', 'GET'].includes(req.method)) return fail(405, '只支持读取')
    const name = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname)
    if (name.includes('\0')) return fail(400, '无效的路径')
    const path = resolve(root, '.' + name)
    if (relative(root, path).startsWith('..')) return fail(404, '文件不存在')
    const file = await realpath(path)
    const type = mimes[extname(file)]
    if (!type || relative(root, file).startsWith('..')) return fail(404, '文件不存在')
    let data = await readFile(file)
    if (!ai && habitat)
      data = Buffer.from(data.toString('utf8').replace('<head>', '<head><meta id="forma-no-remote-assets">'))
    res.writeHead(200, {
      'content-type': type,
      'content-length': data.length,
      'cache-control': 'no-cache',
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch (e) {
    fail(e.code === 'ENOENT' ? 404 : 400, '无法打开资源')
  }
})
server.on('error', (e) => {
  console.error(e.message)
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + port + '/'
  console.log('Studio  ' + url + 'studio.html\nObjects ' + url + 'objects.html\nForma   ' + url + '\nHome    ' + url + 'home.html\nLab     ' + url + 'lab.html\nPlaces  ' + url + 'places.html')
  if (process.platform === 'darwin' && process.argv.includes('--open')) execFile('/usr/bin/open', [url])
})
