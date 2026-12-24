export const daylightPaths = Object.freeze({
  oak: '/places/wood.jpg',
  view: '/places/grove.jpg',
  art: '/lab/wheat.jpg',
} as const)
/** All resources accessible to a portable world are explicitly named here. */
export const worldResourcePaths = Object.freeze([
  ...Object.values(daylightPaths),
  '/objects/forma-sofa-pbr.glb',
  '/objects/forma-console-v1.glb',
  '/objects/forma-console-v2.glb',
  '/guide/lin.fgm',
  '/guide/lin.png',
  '/guide/wardrobe.png',
] as const)

export function assertWorldResource(path: string): void {
  if (typeof path !== 'string' || !worldResourcePaths.some((entry) => entry === path))
    throw Error('不支持的本机资源：' + String(path))
}

const embedded = new WeakMap<Element, unknown>()
/** Development uses only same-origin paths; a file player reads only its embedded data. */
export async function readWorldResource(path: string): Promise<Uint8Array> {
  assertWorldResource(path)
  if (typeof location === 'undefined') throw Error('当前环境无法读取本机资源：' + path)
  if (location.protocol === 'file:') {
    const node = document.getElementById('forma-world-resources')
    let data: unknown
    try {
      if (node && embedded.has(node)) data = embedded.get(node)
      else {
        data = JSON.parse(node?.textContent ?? 'null')
        if (node) embedded.set(node, data)
      }
    } catch {
      throw Error('内嵌资源数据无效')
    }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, path))
      throw Error('离线应用缺少资源：' + path)
    const encoded = (data as Record<string, unknown>)[path]
    if (
      typeof encoded !== 'string' ||
      encoded.length > 24_000_000 ||
      encoded.length % 4 !== 0 ||
      /[^A-Za-z0-9+/=]/.test(encoded) ||
      encoded.slice(0, -2).includes('=')
    )
      throw Error('内嵌资源数据无效：' + path)
    if (!encoded.length) throw Error('内嵌资源为空：' + path)
    try {
      // Avoid recursing through a regexp for multi-megabyte panoramas.
      const native = Uint8Array as typeof Uint8Array & { fromBase64?: (s: string) => Uint8Array }
      if (native.fromBase64) return native.fromBase64(encoded)
      const binary = atob(encoded)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return bytes
    } catch {
      throw Error('内嵌资源数据无效：' + path)
    }
  }
  if (location.protocol !== 'http:' && location.protocol !== 'https:')
    throw Error('当前环境无法读取本机资源：' + path)
  const response = await fetch(path, { redirect: 'error', credentials: 'same-origin' })
  if (
    !response.ok ||
    response.redirected ||
    new URL(response.url, location.href).origin !== location.origin
  )
    throw Error('本机资源读取失败：' + path)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!bytes.length) throw Error('本机资源为空：' + path)
  return bytes
}
