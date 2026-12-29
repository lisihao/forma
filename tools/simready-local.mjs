/** Read-only, loopback-only access to verified CLI conversion receipts. */
import { constants } from 'node:fs'
import { open, realpath, lstat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { checkGlb } from './simready-fetch.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const defaultCache = path.join(project, '.local/simready-cache')
const maxGlb = 256 * 1024 * 1024
let modules
function loadModules() {
  return (modules ??= Promise.all([
    tsImport(path.join(project, 'src/assets-hub/simready.ts'), import.meta.url),
    tsImport(path.join(project, 'src/assets-hub/store.ts'), import.meta.url),
  ]))
}
const loopback = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
function sameOrigin(req) {
  try {
    if (!loopback(req.socket.remoteAddress) || !loopback(req.socket.localAddress)) return false
    const protocol = req.socket.encrypted ? 'https:' : 'http:'
    const host = new URL(protocol + '//' + req.headers.host)
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname) ||
      Number(host.port || (protocol === 'https:' ? 443 : 80)) !== req.socket.localPort ||
      host.username ||
      host.password ||
      host.pathname !== '/'
    )
      return false
    if (req.headers.origin && req.headers.origin !== host.origin) return false
    if (
      req.headers['sec-fetch-site'] &&
      !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])
    )
      return false
    return true
  } catch {
    return false
  }
}
async function directory(file) {
  const stat = await lstat(file)
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(file)) !== file)
    throw Error('unsafe directory')
}
async function readSafe(file, max) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > max || stat.size < 1) throw Error('invalid file size')
    const data = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
      if (!bytesRead) throw Error('file changed')
      offset += bytesRead
    }
    const extra = Buffer.allocUnsafe(1)
    if ((await handle.read(extra, 0, 1, offset)).bytesRead) throw Error('file changed')
    return data
  } finally {
    await handle.close()
  }
}
function positiveInt(value) {
  return Number.isSafeInteger(value) && value > 0
}

export function simreadyLocal({ cache = defaultCache } = {}) {
  return (req, res, next) => {
    const raw = (req.url || '').split('?')[0]
    // Also stop malformed API URLs from falling through to Vite's SPA handler.
    if (!raw.startsWith('/api/simready')) return next()
    const fail = (status, message) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(message)
    }
    if (!sameOrigin(req)) return fail(403, 'Forbidden')
    if (req.method !== 'GET') return fail(405, 'Method not allowed')
    const match = /^\/api\/simready\/([a-z0-9][a-z0-9_-]{0,79})\/model\.glb$/.exec(raw)
    if (!match) return fail(404, 'Not found')
    readSimreadyCache(match[1], cache)
      .then((result) => {
        if (!result) return fail(404, 'Not found')
        res.setHeader('Content-Type', 'model/gltf-binary')
        res.setHeader('Content-Length', result.bytes.length)
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Forma-SHA256', result.sha256)
        if (result.size) res.setHeader('X-Forma-Size', JSON.stringify(result.size))
        res.end(result.bytes)
      })
      .catch(() => fail(422, 'Invalid SimReady cache'))
  }
}

/** Return verified bytes for a known slug; a missing cache is not an error. */
export async function readSimreadyCache(slug, cache = defaultCache) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(slug)) return undefined
  const [{ simreadyStore }, { assetPackage }] = await loadModules()
  const uri = 'asset://nvidia-simready/' + slug + '@1'
  const indexed = await simreadyStore().resolve(uri)
  if (!indexed?.simready) return undefined
  try {
    // Canonicalize only the configured parent, never the cache or asset itself.
    const parent = await realpath(path.dirname(cache))
    if (parent !== path.resolve(path.dirname(cache))) throw Error('unsafe cache parent')
    const root = path.join(parent, path.basename(cache))
    const dir = path.join(root, slug)
    await directory(root)
    await directory(dir)
    const metadata = JSON.parse(
      (await readSafe(path.join(dir, 'metadata.json'), 4_000_000)).toString('utf8'),
    )
    const asset = assetPackage.parse(
      JSON.parse((await readSafe(path.join(dir, 'asset.json'), 4_000_000)).toString('utf8')),
    )
    const entry = asset.entry
    const conv = metadata?.conversion
    if (conv?.status === 'unavailable' || conv?.status === 'failed') return undefined
    if (
      entry.uri !== uri ||
      !entry.simready?.packageId ||
      !entry.simready.rootUsd ||
      entry.simready?.id !== indexed.simready.id ||
      entry.simready.pageUrl !== indexed.simready.pageUrl ||
      entry.simready.resolveBase !== indexed.simready.resolveBase ||
      metadata.source !== indexed.simready.pageUrl ||
      metadata.packaging?.package_id !== entry.simready.packageId ||
      metadata.packaging?.license !== entry.license ||
      !Array.isArray(metadata.roots) ||
      metadata.roots[0]?.path !== entry.simready.rootUsd ||
      !positiveInt(metadata.files) ||
      !positiveInt(metadata.bytes) ||
      !positiveInt(metadata.verified?.files) ||
      metadata.verified.files !== metadata.files ||
      !positiveInt(metadata.verified?.metadata) ||
      !positiveInt(metadata.verified?.bom) ||
      !['converted', 'cached'].includes(conv?.status) ||
      !positiveInt(conv.bytes) ||
      conv.bytes > maxGlb ||
      !positiveInt(conv.meshes) ||
      !/^[a-f0-9]{64}$/.test(conv.sha256)
    )
      throw Error('invalid receipt')
    const bytes = await readSafe(path.join(dir, 'model.glb'), maxGlb)
    const info = checkGlb(bytes)
    if (info.bytes !== conv.bytes || info.sha256 !== conv.sha256 || info.meshes !== conv.meshes)
      throw Error('GLB mismatch')
    return { bytes, sha256: info.sha256, ...(entry.size ? { size: entry.size } : {}) }
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
}

/** Keep static and /@fs/ aliases, including symlinks, away from local cache bytes. */
export function protectSimreadyCache({ root, publicDir, cache = defaultCache }) {
  return (req, res, next) => {
    let pathname
    try {
      pathname = decodeURIComponent((req.url || '').split('?')[0])
    } catch {
      res.statusCode = 400
      return res.end('Bad request')
    }
    if (pathname.startsWith('/api/simready')) return next()
    const candidates = pathname.startsWith('/@fs/')
      ? [path.resolve('/', pathname.slice(5))]
      : [
          path.resolve(root, '.' + pathname),
          ...(publicDir ? [path.resolve(publicDir, '.' + pathname)] : []),
        ]
    ;(async () => {
      let canonicalCache
      try {
        canonicalCache = await realpath(cache)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return next()
      }
      for (const candidate of candidates) {
        let actual
        try {
          actual = await realpath(candidate)
        } catch (error) {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue
          throw error
        }
        const relative = path.relative(canonicalCache, actual)
        if (
          !relative ||
          (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
        ) {
          res.statusCode = 403
          return res.end('Forbidden')
        }
      }
      next()
    })().catch(() => {
      res.statusCode = 403
      res.end('Forbidden')
    })
  }
}
