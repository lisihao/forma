import { spawn, execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import { performance } from 'node:perf_hooks'
import { probeSculta } from './capabilities.mjs'

const SOURCE_LIMIT = 65536,
  GLB_LIMIT = 16 * 1024 * 1024,
  PNG_LIMIT = 4 * 1024 * 1024
const TIMEOUT = 15000,
  OUTPUT_LIMIT = 1024 * 1024
let busy = false

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status })
}
// Diagnostics are returned to the caller and may be used in a repair prompt.
// Bound them independently of the native process output cap.
function diagnostic(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 4000 ? `${text.slice(0, 4000)}... [truncated]` : text
}
function run(binary, args, source, cwd, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(fail('Cancelled', 499))
    // On POSIX, pass only fixed switches and the verified path as positional
    // arguments to the rlimit wrapper. Scripts go to stdin on every platform.
    const windows = process.platform === 'win32'
    const child = spawn(
      windows ? binary : '/bin/sh',
      windows ? args : ['-c', 'ulimit -t 12; ulimit -f 32768; exec "$@"', 'sculta', binary, ...args],
      {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: windows
          ? { SystemRoot: process.env.SystemRoot, TEMP: cwd, TMP: cwd, USERPROFILE: cwd }
          : { PATH: '/usr/bin:/bin', HOME: cwd, TMPDIR: cwd, LANG: 'C' },
      },
    )
    let out = [],
      err = [],
      size = 0,
      done = false,
      reason
    const stop = (message) => {
      if (!done) {
        reason ||= message
        child.kill('SIGKILL')
      }
    }
    const timeout = setTimeout(() => stop('Sculta timed out'), TIMEOUT)
    // macOS does not support an address-space rlimit. Stop native workers whose
    // observed resident set exceeds 512 MiB. Windows uses the wall-clock and I/O caps.
    const memory = windows
      ? undefined
      : setInterval(() => {
          if (child.pid)
            execFile(
              '/bin/ps',
              ['-o', 'rss=', '-p', String(child.pid)],
              { timeout: 1000 },
              (error, stdout) => {
                if (!error && Number(stdout.trim()) > 512 * 1024) stop('Sculta memory limit exceeded')
              },
            )
        }, 100)
    const abort = () => stop('Cancelled')
    signal?.addEventListener('abort', abort, { once: true })
    const collect = (target) => (chunk) => {
      size += chunk.length
      if (size > OUTPUT_LIMIT) stop('Sculta output too large')
      else target.push(chunk)
    }
    child.stdout.on('data', collect(out))
    child.stderr.on('data', collect(err))
    child.stdin.on('error', () => {})
    child.on('error', (error) => {
      if (!done) {
        done = true
        clearTimeout(timeout)
        clearInterval(memory)
        signal?.removeEventListener('abort', abort)
        reject(fail(`Cannot run Sculta: ${error.message}`, 500))
      }
    })
    child.on('close', (code) => {
      if (done) return
      done = true
      clearTimeout(timeout)
      clearInterval(memory)
      signal?.removeEventListener('abort', abort)
      if (reason) return reject(fail(reason, reason === 'Cancelled' ? 499 : 422))
      if (code !== 0) {
        const stdout = Buffer.concat(out).toString('utf8')
        const stderr = Buffer.concat(err).toString('utf8')
        let result
        try {
          result = JSON.parse(stdout)
        } catch {
          result = stdout.trim()
        }
        return reject(
          fail(
            `Sculta ${args[0]} failed (exit ${code}): ${diagnostic({ stdout: result || undefined, stderr: stderr.trim() || undefined })}`,
            422,
          ),
        )
      }
      resolve(Buffer.concat(out).toString('utf8'))
    })
    child.stdin.end(source)
  })
}
function parseJSON(text, label) {
  try {
    return JSON.parse(text)
  } catch {
    throw fail(`Invalid Sculta ${label} output`, 422)
  }
}
async function readBounded(path, limit) {
  const s = await stat(path)
  if (!s.isFile() || s.size === 0 || s.size > limit)
    throw fail('Invalid or oversized Sculta artifact', 422)
  return readFile(path)
}
function verifyGlb(glb, evidence) {
  if (
    glb.length < 20 ||
    glb.toString('ascii', 0, 4) !== 'glTF' ||
    glb.readUInt32LE(4) !== 2 ||
    glb.readUInt32LE(8) !== glb.length ||
    glb.toString('ascii', 16, 20) !== 'JSON'
  )
    throw fail('Invalid GLB output', 422)
  const length = glb.readUInt32LE(12)
  if (length > glb.length - 20) throw fail('Invalid GLB JSON chunk', 422)
  const binStart = 20 + length
  if (
    length % 4 ||
    binStart + 8 > glb.length ||
    glb.toString('ascii', binStart + 4, binStart + 8) !== 'BIN\0' ||
    glb.readUInt32LE(binStart) !== glb.length - binStart - 8
  )
    throw fail('Invalid GLB BIN chunk', 422)
  const doc = parseJSON(glb.subarray(20, binStart).toString('utf8'), 'GLB')
  const hasUri = (value) =>
    value &&
    typeof value === 'object' &&
    Object.entries(value).some(([key, item]) => key === 'uri' || hasUri(item))
  if (
    hasUri(doc) ||
    !Array.isArray(doc.buffers) ||
    doc.buffers.length !== 1 ||
    !Number.isSafeInteger(doc.buffers[0].byteLength) ||
    doc.buffers[0].byteLength > glb.length - binStart - 8 ||
    !Array.isArray(doc.meshes) ||
    !Array.isArray(doc.accessors) ||
    !Array.isArray(doc.bufferViews)
  )
    throw fail('Invalid GLB embedded data', 422)
  for (const view of doc.bufferViews)
    if (
      view.buffer !== 0 ||
      !Number.isSafeInteger(view.byteLength) ||
      view.byteLength < 0 ||
      !Number.isSafeInteger(view.byteOffset || 0) ||
      (view.byteOffset || 0) < 0 ||
      (view.byteOffset || 0) + view.byteLength > doc.buffers[0].byteLength
    )
      throw fail('Invalid GLB buffer view', 422)
  if (
    doc.asset?.generator !== 'sculta-core 0.5.1' ||
    doc.asset?.extras?.sculta_version !== '0.5.1' ||
    doc.asset?.extras?.boolean_approximate === true ||
    !Array.isArray(doc.nodes)
  )
    throw fail('Invalid GLB provenance', 422)
  const nodes = doc.nodes.filter((n) => n.mesh !== undefined)
  if (nodes.length !== evidence.parts.length) throw fail('GLB part count differs from observation', 422)
  let triangles = 0
  const names = new Set()
  for (const n of nodes) {
    const facts = n.extras?.sculta
    const mesh = Number.isSafeInteger(n.mesh) && doc.meshes[n.mesh]
    if (!mesh || !Array.isArray(mesh.primitives) || !mesh.primitives.length)
      throw fail('Invalid GLB mesh', 422)
    let meshTriangles = 0
    for (const primitive of mesh.primitives) {
      const idx = doc.accessors[primitive.indices],
        pos = doc.accessors[primitive.attributes?.POSITION]
      if (
        (primitive.mode ?? 4) !== 4 ||
        !idx ||
        idx.type !== 'SCALAR' ||
        ![5121, 5123, 5125].includes(idx.componentType) ||
        !Number.isSafeInteger(idx.count) ||
        idx.count <= 0 ||
        idx.count % 3 ||
        !pos ||
        pos.type !== 'VEC3' ||
        pos.componentType !== 5126 ||
        !Number.isSafeInteger(pos.count) ||
        pos.count <= 0 ||
        !doc.bufferViews[idx.bufferView] ||
        !doc.bufferViews[pos.bufferView]
      )
        throw fail('Invalid GLB primitive', 422)
      meshTriangles += idx.count / 3
    }
    if (meshTriangles !== facts?.tris) throw fail('GLB primitive triangle count mismatch', 422)
    if (
      !evidence.parts.includes(n.name) ||
      names.has(n.name) ||
      facts?.watertight !== true ||
      facts.non_manifold_edges !== 0 ||
      !Number.isSafeInteger(facts.tris) ||
      facts.tris <= 0
    )
      throw fail('GLB part evidence mismatch', 422)
    names.add(n.name)
    triangles += facts.tris
  }
  if (triangles !== evidence.triangles) throw fail('GLB triangle count differs from observation', 422)
  const unit = doc.asset.extras.sculta_unit
  if (!['m', 'cm', 'mm', 'um', 'in', 'ft'].includes(unit)) throw fail('Invalid GLB unit', 422)
  return unit
}
function verifyPng(png) {
  if (png.length < 57 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    throw fail('Invalid PNG output', 422)
  let offset = 8,
    seenHeader = false,
    seenData = false,
    ended = false
  while (offset + 12 <= png.length) {
    const len = png.readUInt32BE(offset),
      end = offset + 12 + len
    if (end > png.length) throw fail('Invalid PNG chunk', 422)
    const type = png.toString('ascii', offset + 4, offset + 8)
    if (crc32(png.subarray(offset + 4, end - 4)) !== png.readUInt32BE(end - 4))
      throw fail('Invalid PNG checksum', 422)
    if (!seenHeader) {
      if (type !== 'IHDR' || len !== 13) throw fail('Invalid PNG header', 422)
      const width = png.readUInt32BE(offset + 8),
        height = png.readUInt32BE(offset + 12)
      const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
      if (!depths[png[offset + 17]]?.includes(png[offset + 16]))
        throw fail('Invalid PNG color format', 422)
      if (
        width !== 896 ||
        height !== 896 ||
        png[offset + 18] !== 0 ||
        png[offset + 19] !== 0 ||
        png[offset + 20] > 1
      )
        throw fail('Invalid PNG dimensions', 422)
      seenHeader = true
    } else if (type === 'IHDR') throw fail('Invalid PNG header', 422)
    if (type === 'IDAT' && len) seenData = true
    if (type === 'IEND') {
      if (len !== 0 || end !== png.length) throw fail('Invalid PNG end', 422)
      ended = true
      break
    }
    offset = end
  }
  if (!seenData || !ended) throw fail('Incomplete PNG output', 422)
}
function verifyObservation(obs) {
  if (obs?.boolean_approximate === true)
    throw fail(`Sculta rejected approximate boolean: ${diagnostic(obs)}`, 422)
  if (obs?.ok === false) throw fail(`Sculta evaluation failed: ${diagnostic(obs)}`, 422)
  if (
    !obs ||
    obs.ok !== true ||
    obs.boolean_approximate !== false ||
    !obs.parts ||
    typeof obs.parts !== 'object' ||
    Array.isArray(obs.parts)
  )
    throw fail('Sculta did not certify strict geometry', 422)
  const entries = Object.entries(obs.parts)
  if (!entries.length || entries.length > 220) throw fail('Invalid part count', 422)
  let triangles = 0
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (const [name, p] of entries) {
    if (
      !name ||
      !p ||
      p.watertight !== true ||
      p.consistent_winding !== true ||
      p.non_manifold_edges !== 0 ||
      p.non_manifold_verts !== 0 ||
      p.boundary_edges !== 0 ||
      p.degenerate_faces !== 0 ||
      p.nan_verts !== 0 ||
      !Number.isSafeInteger(p.tris) ||
      p.tris <= 0 ||
      !Number.isFinite(p.volume) ||
      p.volume <= 0
    )
      throw fail(`Part ${diagnostic(name)} failed topology validation: ${diagnostic(p)}`, 422)
    if (
      !Array.isArray(p.bbox_min) ||
      !Array.isArray(p.bbox_max) ||
      p.bbox_min.length !== 3 ||
      p.bbox_max.length !== 3
    )
      throw fail('Invalid bounds', 422)
    for (let i = 0; i < 3; i++) {
      if (
        !Number.isFinite(p.bbox_min[i]) ||
        !Number.isFinite(p.bbox_max[i]) ||
        p.bbox_min[i] > p.bbox_max[i]
      )
        throw fail('Invalid bounds', 422)
      min[i] = Math.min(min[i], p.bbox_min[i])
      max[i] = Math.max(max[i], p.bbox_max[i])
    }
    triangles += p.tris
    if (triangles > 500_000) throw fail('Triangle limit exceeded', 422)
  }
  return { parts: entries.map(([name]) => name), triangles, bounds: { min, max } }
}
export async function forgeSculta(source, options = {}) {
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > SOURCE_LIMIT)
    throw fail('Source must be a non-empty string of at most 64 KiB')
  const timeoutMs = options.timeoutMs ?? TIMEOUT
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIMEOUT)
    throw fail('Invalid timeout')
  if (busy) throw fail('Sculta is busy', 429)
  busy = true
  let dir
  const deadline = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    deadline.abort()
  }, timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal
  try {
    const capability = await probeSculta(signal)
    if (capability.status !== 'available' || !capability.path) throw fail(capability.next, 503)
    dir = await mkdtemp(join(tmpdir(), 'forma-forge-'))
    const start = performance.now()
    const raw = await run(
      capability.path,
      ['eval', '--strict', '--no-fs', '--scene', '--json', '--out', 'scene.glb', '-'],
      source,
      dir,
      signal,
    )
    const compileMs = performance.now() - start
    const evidence = verifyObservation(parseJSON(raw, 'observation'))
    const glb = await readBounded(join(dir, 'scene.glb'), GLB_LIMIT)
    const unit = verifyGlb(glb, evidence)
    const lint = parseJSON(
      await run(
        capability.path,
        ['lint', '--strict', '--no-fs', '--scene', '--profile', 'visual', '--json', '-'],
        source,
        dir,
        signal,
      ),
      'lint',
    )
    if (lint?.boolean_approximate === true)
      throw fail(`Sculta lint rejected approximate boolean: ${diagnostic(lint)}`, 422)
    if (
      !lint ||
      lint.boolean_approximate !== false ||
      typeof lint.clean !== 'boolean' ||
      !Array.isArray(lint.findings) ||
      !Array.isArray(lint.contacts) ||
      !Array.isArray(lint.warnings)
    )
      throw fail('Invalid Sculta lint evidence', 422)
    const blocking = lint.findings.filter((f) => {
      if (!f) return false
      if (f.severity === 'error') return true
      if (f.severity === 'warn')
        return !(options.allowIntersectionWarn && f.code === 'PART_INTERSECTION')
      return false
    })
    if ((!options.allowIntersectionWarn && !lint.clean) || blocking.length > 0)
      throw fail(
        `Sculta geometry lint failed: ${diagnostic({ findings: lint.findings, contacts: lint.contacts, warnings: lint.warnings })}`,
        422,
      )
    await run(
      capability.path,
      [
        'render',
        '--strict',
        '--no-fs',
        '--scene',
        '--view',
        'quad',
        '--size',
        '896',
        '--aa',
        '--out',
        'quad.png',
        '-',
      ],
      source,
      dir,
      signal,
    )
    const png = await readBounded(join(dir, 'quad.png'), PNG_LIMIT)
    verifyPng(png)
    if (signal.aborted) throw fail(timedOut ? 'Sculta timed out' : 'Cancelled', timedOut ? 422 : 499)
    return {
      version: capability.version,
      glb: glb.toString('base64'),
      quad: png.toString('base64'),
      compileMs,
      ...evidence,
      unit,
      watertight: true,
      lint: options.allowIntersectionWarn ? { ...lint, clean: true } : lint,
    }
  } catch (error) {
    if (timedOut) throw fail('Sculta timed out', 422)
    if (signal.aborted) throw fail('Cancelled', 499)
    throw error
  } finally {
    clearTimeout(timer)
    try {
      if (dir) await rm(dir, { recursive: true, force: true })
    } finally {
      busy = false
    }
  }
}
export function allowedRequest(req) {
  const remote = req.socket.remoteAddress
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) return false
  const host = req.headers.host
  if (typeof host !== 'string' || !/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/i.test(host)) return false
  const port = Number(host.slice(host.lastIndexOf(':') + 1))
  if (port !== req.socket.localPort) return false
  const site = req.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (origin !== undefined && origin !== `http://${host}`) return false
  return req.method !== 'POST' || origin === `http://${host}`
}
function respond(res, status, body) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}
export function scultaMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== '/__forma/sculta') return next()
  void (async () => {
    if (!allowedRequest(req)) throw fail('Forbidden', 403)
    if (req.method === 'GET') {
      const { status, version, next } = await probeSculta()
      return respond(res, 200, { status, version, next })
    }
    if (req.method !== 'POST') throw fail('Method not allowed', 405)
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || ''))
      throw fail('Expected application/json', 415)
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > SOURCE_LIMIT * 2 + 1024) throw fail('Request too large', 413)
      chunks.push(chunk)
    }
    let body
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    } catch {
      throw fail('Invalid JSON')
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      typeof body.source !== 'string'
    )
      throw fail('Expected {source}')
    const controller = new AbortController()
    res.on('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    respond(res, 200, await forgeSculta(body.source, { signal: controller.signal }))
  })().catch((error) =>
    respond(res, Number.isInteger(error.status) ? error.status : 500, {
      error: error.message || 'Sculta failed',
    }),
  )
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [input, output] = process.argv.slice(2)
  if (!input || !output || !input.endsWith('.sculta')) {
    console.error('Usage: node tools/sculta-forge.mjs input.sculta output.glb')
    process.exitCode = 2
  } else {
    try {
      const result = await forgeSculta(await readFile(input, 'utf8'))
      await writeFile(output, Buffer.from(result.glb, 'base64'))
      await writeFile(`${output}.png`, Buffer.from(result.quad, 'base64'))
      const { glb, quad, ...evidence } = result
      console.log(JSON.stringify(evidence, null, 2))
    } catch (e) {
      console.error(e.message)
      process.exitCode = 1
    }
  }
}
