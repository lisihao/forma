/** A local VRM replaces the built-in resource in a portable player. Keep the
 * built-in bytes separately so re-export after a character switch cannot
 * accidentally share the earlier user's model. */
const id = 'forma-stock-vrm'
const prefix = '<script type="application/json" id="' + id + '">"'
const suffix = '"</script>'
const limit = 128_000_000

function encode(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function decode(encoded: unknown, maxBytes = Number.MAX_SAFE_INTEGER) {
  if (
    typeof encoded !== 'string' ||
    !encoded.length ||
    encoded.length > 4 * Math.ceil(maxBytes / 3) ||
    encoded.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(encoded) ||
    encoded.slice(0, -2).includes('=')
  )
    throw Error('离线 VRM 资源无效。')
  let binary: string
  try {
    binary = atob(encoded)
  } catch {
    throw Error('离线 VRM 资源无效。')
  }
  if (!binary.length || binary.length > maxBytes || btoa(binary) !== encoded)
    throw Error('离线 VRM 资源无效。')
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

/** Exact UTF-8 size increase of a stock slot, excluding the replaced VRM. */
export function stockVrmBytes(originalLength: number) {
  if (!Number.isSafeInteger(originalLength) || originalLength <= 0 || originalLength > limit)
    throw Error('内置 VRM 大小无效。')
  return prefix.length + 4 * Math.ceil(originalLength / 3) + suffix.length
}

/** Call only while packaging an active local VRM. */
export function withStockVrm(runtime: string, original: Uint8Array) {
  if (!(original instanceof Uint8Array)) throw Error('内置 VRM 数据无效。')
  stockVrmBytes(original.length)
  if (
    typeof runtime !== 'string' ||
    runtime.split('</head>').length !== 2 ||
    /\bid\s*=\s*['"]forma-stock-vrm['"]/i.test(runtime)
  )
    throw Error('播放器无法保存内置 VRM。')
  return runtime.replace('</head>', () => prefix + encode(original) + suffix + '</head>')
}

/** Restore the built-in asset before the trusted player template and the
 * resource dictionary are captured. The returned user file still requires the
 * normal VRM validator before it is selected or exported. */
export function recoverPortableVrm(doc: Document, resource: string): File | undefined {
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
  const original = decode(stock, limit)
  const selected = decode(dictionary[resource])
  // Use the canonical form proven above. Escape HTML-sensitive characters in
  // keys just as the portable resource writer does.
  dictionary[resource] = encode(original)
  const payload = JSON.stringify(dictionary)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  const selectedFile = new File([selected], 'companion.vrm', { type: 'application/octet-stream' })
  resources[0].textContent = payload
  meters[0].setAttribute('content', String(new TextEncoder().encode(payload).length))
  slots[0].remove()
  return selectedFile
}
