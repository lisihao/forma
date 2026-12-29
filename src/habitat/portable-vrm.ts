import { baseResourceBytes } from '../composer/portable'
import {
  decodeResource,
  encodeResource,
  inlineJson,
  resourceStorageBytes,
  supportsResourceGzip,
} from '../composer/resource-encoding'

/** A local VRM replaces the built-in resource in a portable player. Keep the
 * built-in bytes separately so re-export after a character switch cannot
 * accidentally share the earlier user's model. */
const id = 'forma-stock-vrm'
const prefix = '<script type="application/json" id="' + id + '">"'
const suffix = '"</script>'
const limit = 128_000_000

function checkStock(original: Uint8Array) {
  if (!(original instanceof Uint8Array) || !original.length || original.length > limit)
    throw Error('内置 VRM 大小无效。')
}

/** Count the replacement and its separately recoverable stock copy with
 * exactly the same encoding as the target template. */
export function vrmExportSizes(runtime: string, original: Uint8Array, selected: Uint8Array) {
  checkStock(original)
  const gzip = supportsResourceGzip(runtime)
  const stock = resourceStorageBytes(original, gzip)
  return {
    stock: prefix.length + stock + suffix.length,
    delta: resourceStorageBytes(selected, gzip) - stock,
  }
}

/** Call only while packaging an active local VRM. */
export function withStockVrm(runtime: string, original: Uint8Array) {
  checkStock(original)
  if (
    typeof runtime !== 'string' ||
    runtime.split('</head>').length !== 2 ||
    /\bid\s*=\s*['"]forma-stock-vrm['"]/i.test(runtime)
  )
    throw Error('播放器无法保存内置 VRM。')
  const encoded = encodeResource(original, supportsResourceGzip(runtime))
  return runtime.replace('</head>', () => prefix + encoded + suffix + '</head>')
}

/** Restore the built-in asset before the trusted player template and the
 * resource dictionary are captured. The returned user file still requires the
 * normal VRM validator before it is selected or exported. */
export async function recoverPortableVrm(doc: Document, resource: string): Promise<File | undefined> {
  const slots = doc.querySelectorAll('[id="' + id + '"]')
  if (!slots.length) return undefined
  const resources = doc.querySelectorAll('[id="forma-world-resources"]')
  const meters = doc.querySelectorAll('meta[name="forma-resource-bytes"]')
  if (
    slots.length !== 1 ||
    resources.length !== 1 ||
    meters.length !== 1 ||
    slots[0].tagName !== 'SCRIPT' ||
    slots[0].getAttribute('type') !== 'application/json' ||
    resources[0].tagName !== 'SCRIPT' ||
    resources[0].getAttribute('type') !== 'application/json' ||
    !resource ||
    resource.length > 1024
  )
    throw Error('离线 VRM 资源声明无效。')
  let stock: unknown, files: unknown
  try {
    stock = JSON.parse(slots[0].textContent ?? '')
    files = JSON.parse(resources[0].textContent ?? '')
  } catch {
    throw Error('离线 VRM 资源声明无效。')
  }
  if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.hasOwn(files, resource))
    throw Error('离线 VRM 资源缺失。')
  const dictionary = files as Record<string, unknown>
  if (typeof stock !== 'string') throw Error('离线 VRM 资源无效。')
  await decodeResource(stock, id, limit)
  const selected = await decodeResource(dictionary[resource], resource, Infinity)
  // Use the canonical form proven above. Escape HTML-sensitive characters in
  // keys just as the portable resource writer does.
  dictionary[resource] = stock
  const size = baseResourceBytes(dictionary)
  const payload = inlineJson(dictionary)
  const selectedFile = new File([selected], 'companion.vrm', { type: 'application/octet-stream' })
  resources[0].textContent = payload
  meters[0].setAttribute('content', String(size))
  slots[0].remove()
  return selectedFile
}
