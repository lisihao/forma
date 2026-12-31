/** Read-only inventory of tracked files and a Forma portable player. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decodeResource } from './bundle-report.mjs'

const allowed = new Map(
  Object.entries({
    '2e213399fd37f8dc893484c2fa9b374805f7746139f32a4be6feca5c7b714384': 'Forma renderer WASM',
    '3e5f8a0b726bd769deefb48b6139353c8863a1b804dc93a79df7d4b59eba4b00': 'Basis renderer gzip',
    eb48282eef2f229a73cf70abcb7d4ac6398704b850f71758913b3074247ac9f4: 'Matsynth WASM',
    // Pin the audited offline rebuild, independent of any file supplied by the player.
    '0b25c234195c910294a4da66be4a893508ae2c55bcc0b613cebdea2768eb323d': 'Matsynth architecture WASM',
    '0b5e2ae4e1759aea5977c094224bfb672129484671fed6862ba7b8ac945894b1': 'Matsynth source archive',
    a1684de62dd4877257df709bc072ff10ea75afac5f6bfc9cb368176b03fe7271: 'Matsynth source archive (legacy)',
  }),
)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const invocationDirectory = process.cwd()
const report = {
  ok: false,
  html: null,
  tracked: { count: 0, suspiciousPaths: [], binaries: [] },
  resources: [],
  compressed: [],
  findings: [],
  limitations: [
    'Inventories tracked working-tree files and this HTML only; untracked files and Git history are outside scope.',
    'Known container forms, binary signatures and selected source indicators are checked; this cannot prove absence of renamed, transformed or unknown implementation code.',
    'Approved binary digests identify specific bytes, not their complete provenance; user-authored Sculta design text and assets are permitted.',
  ],
}
const fail = (where, reason) => report.findings.push({ where, reason })
const native = (b) =>
  b.length >= 4 &&
  (b.subarray(0, 4).equals(Buffer.from('7f454c46', 'hex')) ||
    ['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'].includes(
      b.subarray(0, 4).toString('hex'),
    ) ||
    (b[0] === 0x4d && b[1] === 0x5a))
const wasm = (b) => b.length >= 4 && b.subarray(0, 4).equals(Buffer.from('0061736d', 'hex'))
const zip = (b) =>
  b.length >= 4 && ['504b0304', '504b0506', '504b0708'].includes(b.subarray(0, 4).toString('hex'))
const tar = (b) => b.length >= 262 && b.subarray(257, 262).toString('ascii') === 'ustar'
const gzip = (b) => b.length >= 3 && b[0] === 0x1f && b[1] === 0x8b && b[2] === 8
const markers = /sculta-(?:macos|linux|windows)[\w.-]*\.(?:tar\.gz|zip)|sculta\.wasm|sculta-mcp/gi
const binary = (b, where, inventory) => {
  const kind = wasm(b) ? 'wasm' : native(b) ? 'native' : zip(b) ? 'zip' : tar(b) ? 'tar' : null
  if (!kind) return false
  const digest = sha(b),
    approval = allowed.get(digest) || null
  inventory.push({ where, kind, bytes: b.length, sha256: digest, approval })
  if (!approval) fail(where, 'Unrecognized ' + kind + ' payload')
  return true
}
const tracked = (name) => {
  const b = readFileSync(name),
    lower = name.toLowerCase()
  if (
    /(?:^|\/)(?:third[_-]?party|vendor|external|deps)\/sculta(?:\/|$)|(?:^|\/)sculta(?:\.wasm|\.(?:a|so|dylib|dll|exe)|-(?:macos|linux|windows)[^/]*)$/i.test(
      name,
    )
  ) {
    report.tracked.suspiciousPaths.push(name)
    fail(name, 'Possible Sculta implementation or distribution path')
  }
  binary(b, name, report.tracked.binaries)
  if (
    /(?:^|\/)(?:Cargo\.toml|package\.json)$/i.test(name) &&
    /(?:name\s*=\s*["']sculta["']|["']name["']\s*:\s*["']sculta["'])/i.test(b.toString('utf8'))
  ) {
    report.tracked.suspiciousPaths.push(name)
    fail(name, 'Manifest identifies a Sculta package')
  }
  if (gzip(b) && /\.(?:gz|gzip)$/i.test(lower)) {
    const digest = sha(b)
    if (allowed.has(digest))
      report.tracked.binaries.push({
        where: name,
        kind: 'gzip',
        bytes: b.length,
        sha256: digest,
        approval: allowed.get(digest),
      })
    else {
      const expanded = gunzipSync(b, { maxOutputLength: 64 * 1024 * 1024 })
      binary(expanded, name + ':gunzip', report.tracked.binaries)
    }
  }
}
function scanText(text, where, depth = 0) {
  for (const match of text.matchAll(markers))
    fail(where, 'Implementation distribution marker: ' + match[0])
  if (depth >= 3) return
  // Match base64 literals and data URLs, then inspect their decoded content.
  for (const match of text.matchAll(/[A-Za-z0-9+/]{8,}={0,2}/g)) {
    const encoded = match[0]
    if (encoded.length % 4 !== 0) continue
    const b = Buffer.from(encoded, 'base64')
    if (b.toString('base64') !== encoded) continue
    if (gzip(b) || wasm(b) || native(b) || zip(b) || tar(b))
      inspect(b, where + ':base64@' + match.index, depth + 1)
  }
}
function inspect(b, where, depth = 0) {
  if (binary(b, where, report.compressed)) return
  if (gzip(b)) {
    const digest = sha(b)
    const entry = {
      where,
      kind: 'gzip',
      bytes: b.length,
      sha256: digest,
      approval: allowed.get(digest) || null,
    }
    report.compressed.push(entry)
    let expanded
    try {
      expanded = gunzipSync(b, { maxOutputLength: 64 * 1024 * 1024 })
    } catch (error) {
      fail(where, 'Cannot inspect gzip: ' + error.message)
      return
    }
    entry.expandedBytes = expanded.length
    entry.expandedSha256 = sha(expanded)
    if (entry.approval) return
    inspect(expanded, where + ':gunzip', depth + 1)
  } else if (depth < 4 && !b.includes(0)) scanText(b.toString('utf8'), where, depth)
}
try {
  if (process.argv.length !== 3) throw Error('Usage: node tools/ai-forge-audit.mjs <path/to/file.html>')
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  process.chdir(root)
  const paths = execFileSync('git', ['ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
  report.tracked.count = paths.length
  for (const path of paths) {
    try {
      tracked(path)
    } catch (error) {
      fail(path, 'Cannot inspect tracked file: ' + error.message)
    }
  }
  const path = resolve(invocationDirectory, process.argv[2])
  const html = readFileSync(path)
  report.html = { path, bytes: html.length, sha256: sha(html) }
  const text = html.toString('utf8')
  const matches = [
    ...text.matchAll(/<script\b[^>]*\bid=["']forma-world-resources["'][^>]*>([\s\S]*?)<\/script\s*>/gi),
  ]
  if (matches.length !== 1) throw Error('Expected exactly one forma-world-resources script')
  const resources = JSON.parse(matches[0][1])
  if (!resources || Array.isArray(resources) || typeof resources !== 'object')
    throw Error('Invalid resource map')
  for (const [name, value] of Object.entries(resources)) {
    let b
    try {
      b = decodeResource(value, name)
    } catch (error) {
      fail(name, error.message)
      continue
    }
    report.resources.push({ path: name, bytes: b.length, sha256: sha(b) })
    if (
      /(?:^|\/)(?:third[_-]?party|vendor|external|deps)\/sculta(?:\/|$)|(?:^|\/)sculta\.(?:wasm|exe|dll|so|dylib)$/i.test(
        name,
      )
    )
      fail(name, 'Possible Sculta implementation path')
    inspect(b, 'resource:' + name)
  }
  // Remove the resource map before looking for inline payloads to avoid double counting.
  scanText(text.replace(matches[0][0], ''), 'html')
} catch (error) {
  fail('audit', error.message)
}
report.ok = report.findings.length === 0
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
if (!report.ok) process.exitCode = 1
