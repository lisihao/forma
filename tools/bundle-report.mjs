#!/usr/bin/env node
// Reports the physical UTF-8 representation of a Forma standalone player.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

const size = (s) => Buffer.byteLength(s, 'utf8')
function decode64(value, label) {
  if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value))
    throw Error(`Invalid base64: ${label}`)
  const result = Buffer.from(value, 'base64')
  if (result.toString('base64') !== value) throw Error(`Non-canonical base64: ${label}`)
  return result
}
const MAX_RESOURCE_BYTES = 18_000_000
export function decodeResource(value, name) {
  if (typeof value !== 'string') throw Error(`Invalid resource value: ${name}`)
  if (!value.startsWith('gzip:')) return decode64(value, name)
  const match = /^gzip:([1-9][0-9]{0,7}):/.exec(value)
  if (!match) throw Error(`Invalid gzip resource marker: ${name}`)
  const declared = Number(match[1])
  if (declared > MAX_RESOURCE_BYTES || value.length - match[0].length > 4 * Math.ceil(declared / 3))
    throw Error(`Invalid gzip resource length: ${name}`)
  const compressed = decode64(value.slice(match[0].length), name)
  let decoded
  try {
    decoded = gunzipSync(compressed, { maxOutputLength: declared })
  } catch (cause) {
    throw Error(`Invalid or oversized gzip resource: ${name}`, { cause })
  }
  if (decoded.length !== declared) throw Error(`Gzip resource length mismatch: ${name}`)
  return decoded
}
function kind(name) {
  const n = name.toLowerCase().replace(/\.gzip$/, '')
  if (/\.(glb|vrm|fgp)$/.test(n)) return 'models'
  if (/\.(png|jpe?g|webp|ktx2|avif|gif|svg)$/.test(n)) return 'textures'
  if (/\.(opus|mp3|wav|ogg|m4a)$/.test(n)) return 'audio'
  if (/\.wasm$/.test(n)) return 'wasm'
  if (/\.(js|mjs)$/.test(n)) return 'javascript'
  return 'other-resources'
}
function glbImages(bytes, label) {
  if (
    bytes.length < 20 ||
    bytes.toString('ascii', 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length
  )
    throw Error(`Invalid GLB: ${label}`)
  let offset = 12,
    doc,
    binary
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw Error(`Invalid GLB chunk: ${label}`)
    const length = bytes.readUInt32LE(offset),
      type = bytes.readUInt32LE(offset + 4)
    offset += 8
    if (offset + length > bytes.length || length % 4) throw Error(`Invalid GLB chunk length: ${label}`)
    const chunk = bytes.subarray(offset, offset + length)
    if (type === 0x4e4f534a) {
      if (doc) throw Error(`Duplicate GLB JSON: ${label}`)
      doc = JSON.parse(chunk.toString('utf8').trim())
    } else if (type === 0x004e4942) {
      if (binary) throw Error(`Duplicate GLB BIN: ${label}`)
      binary = chunk
    }
    offset += length
  }
  if (!doc) throw Error(`Missing GLB JSON: ${label}`)
  return (doc.images ?? []).map((image, i) => {
    if (Number.isInteger(image.bufferView)) {
      const view = doc.bufferViews?.[image.bufferView]
      const start = view?.byteOffset ?? 0,
        length = view?.byteLength
      if (
        !view ||
        view.buffer !== 0 ||
        !binary ||
        !Number.isSafeInteger(start) ||
        start < 0 ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        start + length > binary.length
      )
        throw Error(`Invalid GLB image bufferView: ${label} image ${i}`)
      return {
        index: i,
        name: image.name ?? null,
        mimeType: image.mimeType ?? null,
        decodedBytes: length,
        location: 'bufferView',
      }
    }
    if (typeof image.uri === 'string' && image.uri.startsWith('data:')) {
      const match = /^data:([^;,]+);base64,(.*)$/.exec(image.uri)
      if (!match) throw Error(`Unsupported GLB image URI: ${label} image ${i}`)
      return {
        index: i,
        name: image.name ?? null,
        mimeType: match[1],
        decodedBytes: decode64(match[2], `${label} image ${i}`).length,
        location: 'data-uri',
      }
    }
    return {
      index: i,
      name: image.name ?? null,
      uri: image.uri ?? null,
      location: 'external-or-unknown',
      decodedBytes: null,
    }
  })
}
function nestedJson(bytes, label) {
  let root
  try {
    root = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw Error(`Invalid JSON resource: ${label}`)
  }
  const found = [],
    pending = [{ value: root, path: '$' }]
  while (pending.length) {
    const { value, path } = pending.pop()
    if (typeof value === 'string') {
      const uri = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(value)
      const design = /^v1\.([A-Za-z0-9+/=]+)$/.exec(value)
      if (value.startsWith('data:') && !uri)
        throw Error(`Unsupported nested data URI: ${label} ${path}`)
      if (uri) {
        found.push({
          path,
          encoding: 'data-uri/base64',
          mimeType: uri[1],
          encodedBytesInDecodedParent: uri[2].length,
          decodedBytes: decode64(uri[2], `${label} ${path}`).length,
        })
      } else if (design && design[1].startsWith('H4sI')) {
        const compressed = decode64(design[1], `${label} ${path}`)
        let inflated
        try {
          inflated = gunzipSync(compressed, { maxOutputLength: 256 * 1024 * 1024 })
        } catch {
          throw Error(`Invalid nested gzip: ${label} ${path}`)
        }
        found.push({
          path,
          encoding: 'v1/base64/gzip',
          encodedBytesInDecodedParent: design[1].length,
          decodedBytes: compressed.length,
          inflatedBytes: inflated.length,
        })
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value))
        pending.push({ value: child, path: `${path}[${JSON.stringify(key)}]` })
    }
  }
  return found
}
export function report(buffer, { gzipTrial = false } = {}) {
  if (!Buffer.isBuffer(buffer)) throw Error('Input must be a Buffer')
  const html = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  if (
    !/^<!doctype html>/i.test(html) ||
    !html.includes('name="forma-runtime" content="1"') ||
    !html.includes('name="forma-habitat" content="1"')
  )
    throw Error('Not a supported Forma Habitat standalone player')
  const ranges = [],
    resources = [],
    modules = [],
    jsonBlocks = [],
    inline = []
  function add(start, end, category, name, extra = {}) {
    ranges.push({ start, end, category, name, ...extra })
  }
  let resourceCount = 0
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const body = m[2],
      start = m.index + m[0].indexOf('>') + 1,
      attrs = m[1]
    if (/\bid="forma-world-resources"/.test(attrs)) {
      resourceCount++
      const parsed = JSON.parse(body)
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object')
        throw Error('Invalid resource dictionary')
      // The packer writes a compact JSON object with canonical unescaped Base64 values.
      const seen = new Set()
      let cursor = 1
      if (body[0] !== '{' || body.at(-1) !== '}')
        throw Error('Unsupported resource dictionary encoding')
      while (cursor < body.length - 1) {
        if (seen.size && body[cursor++] !== ',') throw Error('Unsupported resource separator')
        if (body[cursor] !== '"') throw Error('Unsupported resource key')
        const keyStart = cursor++
        while (cursor < body.length) {
          if (body[cursor] === '\\') {
            cursor += 2
            continue
          }
          if (body[cursor++] === '"') break
        }
        const name = JSON.parse(body.slice(keyStart, cursor))
        if (body.slice(cursor, cursor + 2) !== ':"') throw Error('Unsupported resource value')
        cursor += 2
        const valueStart = cursor,
          end = body.indexOf('"', cursor)
        if (end < 0) throw Error('Unterminated resource value')
        const encoded = body.slice(cursor, end)
        cursor = end + 1
        if (seen.has(name) || parsed[name] !== encoded)
          throw Error('Duplicate or invalid resource entry')
        seen.add(name)
        const bytes = decodeResource(encoded, name),
          category = kind(name),
          markerBytes = encoded.startsWith('gzip:') ? encoded.indexOf(':', 5) + 1 : 0,
          storedBytes = encoded.length - markerBytes
        const item = {
          name,
          category,
          encoding: markerBytes ? 'gzip/base64' : 'base64',
          storedBytes,
          markerBytes,
          decodedBytes: bytes.length,
        }
        if (gzipTrial) {
          const compressed = gzipSync(bytes, { level: 9 })
          if (!gunzipSync(compressed).equals(bytes)) throw Error('Gzip round trip failed: ' + name)
          const storedBytes = 4 * Math.ceil(compressed.length / 3)
          const trialMarkerBytes = `gzip:${bytes.length}:`.length
          const baselineBytes = 4 * Math.ceil(bytes.length / 3)
          item.gzipTrial = {
            gzipBytes: compressed.length,
            storedBytes,
            markerBytes: trialMarkerBytes,
            baselineBytes,
            deltaBytes: storedBytes - baselineBytes,
            totalDeltaBytes: storedBytes + trialMarkerBytes - baselineBytes,
          }
        }
        if (name.endsWith('.gzip')) {
          try {
            item.inflatedBytes = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 }).length
          } catch {
            throw Error(`Invalid gzip: ${name}`)
          }
        }
        if (/\.(glb|vrm)$/i.test(name)) item.embeddedImages = glbImages(bytes, name)
        if (/\.json$/i.test(name)) item.nested = nestedJson(bytes, name)
        resources.push(item)
        add(start + valueStart + markerBytes, start + end, category, name)
      }
      if (seen.size !== Object.keys(parsed).length)
        throw Error('Unsupported resource dictionary encoding')
      add(start, start + body.length, 'resource-dictionary-overhead', 'resource dictionary', {
        container: true,
      })
    } else if (!/\btype="application\/json"/.test(attrs)) {
      // Legacy players inline atob(JS). Current players unpack compressed
      // CSS and JS together. Account for the stylesheet separately, and
      // still require an actual gzip JavaScript payload.
      const styleAt = body.indexOf("Promise.all([unpack('")
      for (const chunk of body.matchAll(/(?:atob|unpack)\('([A-Za-z0-9+/=]+)'\)/g)) {
        const bytes = decode64(chunk[1], 'player module')
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) continue
        let expanded
        try {
          expanded = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 })
        } catch {
          throw Error('Invalid gzip player module')
        }
        const pos = start + chunk.index + chunk[0].indexOf("'") + 1
        if (styleAt >= 0 && chunk.index === styleAt + 'Promise.all(['.length) {
          add(pos, pos + chunk[1].length, 'styles', 'gzip stylesheet')
          continue
        }
        modules.push({
          name: `gzip-module-${modules.length + 1}`,
          storedBytes: chunk[1].length,
          gzipBytes: bytes.length,
          decodedBytes: expanded.length,
          decodedSha256: createHash('sha256').update(expanded).digest('hex'),
        })
        add(pos, pos + chunk[1].length, 'javascript', modules.at(-1).name)
      }
      add(start, start + body.length, 'javascript', 'inline script', { container: true })
    } else {
      const id = attrs.match(/\bid="([^"]+)"/)?.[1]
      jsonBlocks.push({ id, bodyBytes: size(body) })
      add(start, start + body.length, 'embedded-json', id, { container: true })
    }
  }
  if (resourceCount !== 1 || !modules.length)
    throw Error('Expected one resource dictionary and at least one gzip player module')
  for (const m of html.matchAll(
    /data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})/g,
  )) {
    // Ignore data literals inside already decoded or separately classified resource payloads.
    if (ranges.some((r) => !r.container && m.index >= r.start && m.index < r.end)) continue
    const bytes = decode64(m[2], 'inline data URI'),
      p = m.index + m[0].length - m[2].length
    const category = m[1].startsWith('image/')
      ? 'textures'
      : m[1].startsWith('audio/')
        ? 'audio'
        : m[1] === 'application/wasm'
          ? 'wasm'
          : 'inline-data'
    inline.push({ mimeType: m[1], category, storedBytes: m[2].length, decodedBytes: bytes.length })
    add(p, p + m[2].length, category, `inline ${m[1]}`)
  }
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const start = m.index + m[0].indexOf('>') + 1
    add(start, start + m[1].length, 'styles', 'style', { container: true })
  }
  // Subtract nested ranges from their containing blocks; all remaining bytes are HTML shell.
  const cuts = new Set([0, html.length])
  for (const r of ranges) {
    cuts.add(r.start)
    cuts.add(r.end)
  }
  const points = [...cuts].sort((a, b) => a - b),
    totals = {}
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i],
      b = points[i + 1]
    const covering = ranges
      .filter((r) => r.start <= a && r.end >= b)
      .sort((x, y) => Number(x.container) - Number(y.container) || x.end - x.start - (y.end - y.start))
    if (covering.length > 1 && !covering[0].container && !covering[1].container)
      throw Error('Overlapping payloads')
    const category = covering[0]?.category ?? 'html-shell'
    totals[category] = (totals[category] ?? 0) + size(html.slice(a, b))
  }
  const accountedBytes = Object.values(totals).reduce((a, b) => a + b, 0)
  if (accountedBytes !== buffer.length) throw Error('Byte reconciliation failed')
  const moduleBytes = modules.reduce((sum, m) => sum + m.storedBytes, 0)
  return {
    format: 'forma-bundle-report/1',
    sha256: createHash('sha256').update(buffer).digest('hex'),
    totalBytes: buffer.length,
    accountedBytes,
    categories: totals,
    resources,
    modules,
    otherScriptBytes: totals.javascript - moduleBytes,
    jsonBlocks,
    inline,
    notes: [
      'Stored bytes count Base64 characters; gzip resource markers and JSON syntax belong to resource dictionary overhead.',
      'Gzip trial deltas compare against the uncompressed canonical Base64 baseline; total delta includes the marker.',
      'GLB images and nested JSON payloads are decoded subdivisions of their parent, not additional stored bytes.',
      'Gzip module decoded size covers the bundled JavaScript as a whole; original source chunks cannot be recovered from this format.',
    ],
  }
}
function summary(r) {
  return [
    `Total: ${r.totalBytes} bytes (accounted: ${r.accountedBytes}; difference: ${r.totalBytes - r.accountedBytes} bytes)`,
    'SHA-256: ' + r.sha256,
    ...Object.entries(r.categories)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `  ${k}: ${v} bytes`),
    `Resources: ${r.resources.length}; gzip modules: ${r.modules.length}; inline data: ${r.inline.length}`,
    ...r.resources
      .slice()
      .sort((a, b) => b.storedBytes - a.storedBytes)
      .map(
        (x) =>
          `  ${x.name}: ${x.encoding}, stored ${x.storedBytes}, marker ${x.markerBytes}, decoded ${x.decodedBytes}${x.inflatedBytes === undefined ? '' : `, inflated ${x.inflatedBytes}`}${x.embeddedImages ? `, embedded images ${x.embeddedImages.length} (${x.embeddedImages.reduce((n, i) => n + (i.decodedBytes ?? 0), 0)} decoded bytes)` : ''}`,
      ),
    ...r.resources.flatMap((x) =>
      (x.nested ?? []).map(
        (n) =>
          `  ${x.name} ${n.path}: ${n.encoding}, nested encoded ${n.encodedBytesInDecodedParent}, decoded ${n.decodedBytes}${n.inflatedBytes === undefined ? '' : `, inflated ${n.inflatedBytes}`}`,
      ),
    ),
    ...r.modules.map(
      (m) => `  ${m.name}: stored ${m.storedBytes}, gzip ${m.gzipBytes}, decoded ${m.decodedBytes}`,
    ),
    ...(r.resources.some((x) => x.gzipTrial)
      ? [
          'Gzip level 9 trial against uncompressed Base64 baseline (negative = smaller):',
          ...r.resources
            .slice()
            .sort((a, b) => a.gzipTrial.deltaBytes - b.gzipTrial.deltaBytes)
            .map(
              (x) =>
                `  ${x.name}: ${x.gzipTrial.storedBytes} Base64 bytes, payload delta ${x.gzipTrial.deltaBytes}, total delta with marker ${x.gzipTrial.totalDeltaBytes}`,
            ),
        ]
      : []),
    '  Other inline script bytes: ' + r.otherScriptBytes,
    ...r.jsonBlocks.map((m) => `  JSON #${m.id}: ${m.bodyBytes} bytes including nested data`),
    ...r.notes.map((n) => `Note: ${n}`),
  ].join('\n')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2)
    const files = args.filter((arg) => !['--json', '--gzip-trial'].includes(arg))
    if (files.length !== 1 || files[0].startsWith('--') || new Set(args).size !== args.length)
      throw Error('Usage: node tools/bundle-report.mjs [--json] [--gzip-trial] <Forma-Habitat.html>')
    const result = report(await readFile(files[0]), { gzipTrial: args.includes('--gzip-trial') })
    console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : summary(result))
  } catch (e) {
    console.error(`bundle-report: ${e.message}`)
    process.exitCode = 1
  }
}
