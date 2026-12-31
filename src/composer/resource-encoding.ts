import { gzipSync } from 'three/addons/libs/fflate.module.js'
import { resourceLimit, base64Size } from './resource-decoding.ts'
export { decodeBase64, decodeResource, resourceLimit } from './resource-decoding.ts'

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
