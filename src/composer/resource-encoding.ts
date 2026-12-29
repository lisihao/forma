import { gzipSync } from 'three/addons/libs/fflate.module.js'
import { inflateAsset } from '../spatial/inflate-asset.ts'

export const inlineJson = (value: unknown) =>
  JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')

// Older players expect every string to be plain Base64. Only opt in when the
// target template advertises a decoder. The ':' cannot occur in plain Base64.
export const resourceEncodingTag = '<meta name="forma-resource-encoding" content="gzip">'
export function supportsResourceGzip(runtime: string) {
  // Studio inlines its JS, including this very literal, after </head>.
  const end = runtime.indexOf('</head>')
  return end >= 0 && runtime.slice(0, end).includes(resourceEncodingTag)
}

export const resourceLimit = 18_000_000 // the original 24,000,000 Base64 character budget
const base64Size = (bytes: number) => 4 * Math.ceil(bytes / 3)

function storage(raw: Uint8Array, gzip: boolean) {
  const size = base64Size(raw.length)
  if (gzip && raw.length <= resourceLimit) {
    // Use the same deterministic encoder in the build, CLI and browser. Native
    // compression levels differ between engines and would break byte estimates.
    const bytes = gzipSync(raw, { level: 6, mtime: 0 })
    const prefix = 'gzip:' + raw.length + ':'
    const length = prefix.length + base64Size(bytes.length)
    if (length < size) return { bytes, prefix, length }
  }
  return { bytes: raw, prefix: '', length: size }
}

export function resourceStorageBytes(raw: Uint8Array, gzip: boolean) {
  return storage(raw, gzip).length
}

export function encodeResource(raw: Uint8Array, gzip: boolean) {
  const { bytes, prefix } = storage(raw, gzip)
  const native = bytes as Uint8Array & { toBase64?: () => string }
  if (native.toBase64) return prefix + native.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return prefix + btoa(binary)
}

export function decodeBase64(value: unknown, path: string, limit: number): Uint8Array<ArrayBuffer> {
  if (
    typeof value !== 'string' ||
    value.length > base64Size(limit) ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value) ||
    value.slice(0, -2).includes('=')
  )
    throw Error('内嵌资源数据无效：' + path)
  if (!value.length) throw Error('内嵌资源为空：' + path)
  try {
    const native = Uint8Array as typeof Uint8Array & {
      fromBase64?: (s: string, options: { lastChunkHandling: 'strict' }) => Uint8Array<ArrayBuffer>
    }
    if (native.fromBase64) {
      const bytes = native.fromBase64(value, { lastChunkHandling: 'strict' })
      if (bytes.length > limit) throw Error('资源过长')
      return bytes
    }
    const binary = atob(value)
    if (binary.length > limit || btoa(atob(value.slice(-4))) !== value.slice(-4))
      throw Error('Base64 长度或填充无效')
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch (cause) {
    throw Error('内嵌资源数据无效：' + path, { cause })
  }
}

/** Inflate only the requested resource. Even local actors with unbounded
 * legacy Base64 input cannot raise the gzip output budget. */
export async function decodeResource(value: unknown, path: string, limit = resourceLimit) {
  if (typeof value !== 'string' || !value.startsWith('gzip:')) return decodeBase64(value, path, limit)
  const marker = /^gzip:([1-9]\d{0,7}):/.exec(value)
  const length = Number(marker?.[1])
  if (!marker || length > Math.min(limit, resourceLimit)) throw Error('内嵌资源长度无效：' + path)
  const bytes = decodeBase64(value.slice(marker[0].length), path, length)
  const raw = await inflateAsset(bytes, length, path)
  if (raw.length !== length) throw Error('内嵌资源长度不符：' + path)
  return raw
}
