#!/usr/bin/env node
// Local MIT editor build. No patch to the hosted editor or the user's checkout.
// Only the configured Forma origin can frame the private workbench.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, mkdtemp, stat } from 'node:fs/promises'
import { resolve, join, extname, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { privateHome } from './setup-private.mjs'
import { nativeMcp } from './native-mcp.mjs'

process.umask(0o077)
const origin = process.argv[2] || 'http://127.0.0.1:5173'
if (
  !/^http:\/\/(localhost|127\.0\.0\.1):[1-9]\d{2,4}$/.test(origin) ||
  new URL(origin).origin !== origin
)
  throw Error('Specify one exact loopback origin')
const here = dirname(fileURLToPath(import.meta.url))
const home = await privateHome(
  process.env.HUMANOIT_PREVIEW_HOME || join(homedir(), 'Forma-Private-Assets/Humanoit'),
)
const root = await realpath(
  process.env.HUMANOIT_EDITOR_ROOT ||
    join(homedir(), 'Forma-Private-Assets/Forma-Studio-Phase1/humanoit'),
)
if (root === home || home.startsWith(root + '/') || root.startsWith(resolve(here, '../..') + '/'))
  throw Error('Use separate, private folders for the editor and assets')
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (version.name !== 'humanoit-editor' || version.version !== '1.7.0' || version.license !== 'MIT')
  throw Error('This adapter requires the reviewed Humanoit 1.7.0 MIT checkout')
const base = 'http://127.0.0.1:5872'
const scratch = await mkdtemp(join(dirname(home), 'workbench-'))
const out = join(scratch, 'web')
const token = randomBytes(32).toString('hex')
const inside = await readFile(join(here, 'editor-port.js'), 'utf8')
const load = (id) => import(pathToFileURL(resolve(root, id)).href)
process.chdir(root)
process.env.HUMANOIT_EDITOR_ORIGIN = ''
const { build } = await load('node_modules/vite/dist/node/index.js')
const { localModelOnly } = await load('scripts/character-runtime/isolated.mjs')
const { character } = (await localModelOnly(home, true)).api
const library = (await load('services/library-preview.mjs')).localObjects(home)
const { webAssets } = await load('services/web-assets.mjs')
const config = await (await load('vite.config.js')).default({ mode: 'web', command: 'build' })
config.plugins = config.plugins.map((p) => (p.name === 'humanoit-web-assets' ? webAssets(false) : p))
let connected = false
config.plugins.unshift({
  name: 'forma-local-editor',
  enforce: 'pre',
  resolveId(id) {
    if (id === 'virtual:forma-wardrobe') return '\0' + id
  },
  load(id) {
    if (id === '\0virtual:forma-wardrobe') return inside
  },
  transform(code, id) {
    if (id !== join(root, 'src/app/editor.js')) return
    const marker = "document.documentElement.dataset.ready='true'"
    if (!code.includes(marker)) throw Error('Unsupported Humanoit start contract')
    connected = true
    return (
      "import {attachEditor as mountWardrobe} from 'virtual:forma-wardrobe'\n" +
      code.replace(
        marker,
        marker + ';mountWardrobe(ctx,' + JSON.stringify(origin) + ',' + JSON.stringify(token) + ')',
      )
    )
  },
})
await build({
  ...config,
  root,
  mode: 'web',
  configFile: false,
  logLevel: 'error',
  build: { ...config.build, outDir: out, copyPublicDir: false },
})
if (!connected) throw Error('Missing editor entry')
const mcp = nativeMcp(root, base, scratch)
const serverInfo = await mcp.ready
const list = async () =>
  (await mcp.discover()).map(({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    annotations,
  }))
// No wizard, writes to projects, external inference, or other filesystem operations.
const permitted = new Set(
  [
    'inspect',
    'get_preview',
    'set_preview',
    'open_panel',
    'set_hair_color',
    'inspect_garment_material',
    'set_garment_color',
    'set_pose',
    'measurements',
    'list_controls',
    'set_controls',
    'list_outfit',
    'set_outfit_visibility',
    'list_hairstyles',
    'apply_hairstyle',
    'adjust_garment',
    'smooth_face',
    'capture',
    'export',
  ].map((n) => 'humanoit_' + n),
)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
}
const server = createServer(async (req, res) => {
  const json = (status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(obj))
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  // Browsers do not consider distinct loopback IP origins same-site for CORP.
  // Permit only the editor frame, constrained by the exact frame-ancestors CSP.
  res.setHeader('Cross-Origin-Resource-Policy', req.url === '/editor' ? 'cross-origin' : 'same-origin')
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    if (req.headers.host !== '127.0.0.1:5872') return json(403, { error: 'Invalid host' })
    const path = new URL(req.url, base).pathname
    if (path === '/forma-status' && req.method === 'GET') return json(200, { parentOrigin: origin })
    if (path.startsWith('/forma/')) {
      if (
        req.method !== 'POST' ||
        req.headers.origin !== base ||
        req.headers['x-forma-session'] !== token ||
        req.headers['content-type'] !== 'application/json'
      )
        return json(403, { error: 'Access denied' })
      let str = ''
      for await (const data of req) {
        str += data
        if (str.length > 32768) throw Error('命令过长')
      }
      const body = JSON.parse(str)
      if (path === '/forma/tools')
        return json(200, { serverInfo, tools: await list(), permitted: [...permitted] })
      if (path === '/forma/pair') {
        if (!/^[a-f0-9-]{36}$/.test(body.code) || body.port !== 15867)
          throw Error('请输入本次授权提供的配对码')
        const r = await mcp.call('humanoit_pair', { code: body.code, port: body.port })
        return json(200, { connected: r.structuredContent?.connected === true })
      }
      if (path === '/forma/invoke' && permitted.has(body.name)) {
        const r = await mcp.call(body.name, body.input)
        return json(200, {
          data: r.structuredContent,
          photo: r.content?.find((v) => v.type === 'image'),
        })
      }
      return json(403, { error: '工具未获授权' })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (path.startsWith('/character/')) return await character(req, res, () => res.writeHead(404).end())
    if (path.startsWith('/library/')) {
      const item = library(path.slice(1), req.method)
      const data = await item?.response?.catch(() => null)
      if (!data?.ok) return res.writeHead(404).end()
      res.writeHead(200, {
        'Content-Length': item.bytes,
        'Content-Type': 'application/octet-stream',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await data.arrayBuffer()))
      return
    }
    const key = path === '/editor' || path === '/' ? 'editor.html' : decodeURIComponent(path.slice(1))
    const file = resolve(out, key)
    if (
      !file.startsWith(out + '/') ||
      key.split('/').some((p) => p.startsWith('.')) ||
      (await realpath(file)) !== file
    )
      return res.writeHead(404).end()
    const meta = await stat(file)
    if (!meta.isFile()) return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': types[extname(key)] || 'application/octet-stream',
      'Content-Length': meta.size,
      'Content-Security-Policy':
        'frame-ancestors ' +
        origin +
        "; default-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self' data: blob: ws://127.0.0.1:15867",
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  } catch (e) {
    if (!res.headersSent)
      json(e.code === 'ENOENT' ? 404 : 400, {
        error: e.code === 'ENOENT' ? '资源不存在' : String(e.message).slice(0, 260),
      })
  }
})
server.on('close', () => mcp.close())
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close()
    server.closeAllConnections()
  })
server.listen(5872, '127.0.0.1', () =>
  console.log('Humanoit', serverInfo.version, 'ready at', base, 'for', origin),
)
