import { inflateAsset } from '../spatial/inflate-asset.ts'

export const resourceLimit = 18_000_000 // the original 24,000,000 Base64 character budget
export const base64Size = (bytes: number) => 4 * Math.ceil(bytes / 3)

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
