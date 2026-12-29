import { siteResource } from '../site-url'
import { plugins } from '../plugins/runtime'
/** Only these developer-registered meshes can be loaded into a portable app.
 * Keep earlier revisions available to saved projects. */
export const meshes = Object.freeze({
  lamp: '/objects/forma-studio-lamp.glb',
  sofa: '/objects/forma-sofa-pbr.glb',
  console: '/objects/forma-console-v2.glb',
} as const)
export const registeredMeshPaths = Object.freeze([
  meshes.lamp,
  meshes.sofa,
  '/objects/forma-console-v1.glb',
  meshes.console,
] as const)
export const daylightPaths = Object.freeze({
  oak: '/room-textures/oak.webp',
  view: '/room-textures/view.webp',
  art: '/room-textures/art.webp',
} as const)
export const habitatRecordings = Object.freeze({
  rain: '/habitat/audio/rain.opus',
  birds: '/habitat/audio/birds.opus',
  wind: '/habitat/audio/wind.opus',
} as const)
export const habitatLights = Object.freeze({
  'jiangnan-study': '/habitat/jiangnan-study.ktx2',
  'modern-studio': '/habitat/modern-studio.ktx2',
} as const)
export const habitatPaths = Object.freeze([
  '/habitat/basis.wasm.gzip',
  ...Object.values(habitatLights),
  ...Object.values(habitatRecordings),
  '/habitat/courtyard.webp',
  '/habitat/studio-court.webp',
  '/habitat/court-finish.webp',
  '/habitat/walnut.webp',
  '/habitat/bark.webp',
  '/habitat/linen.webp',
  '/habitat/polish.webp',
  '/habitat/polish-normal.webp',
  '/habitat/oak.webp',
  '/habitat/art.webp',
  '/habitat/lin.fgp',
  '/habitat/lin.webp',
  '/habitat/wardrobe.webp',
  '/habitat/vase.fgp',
  '/objects/vase.jpg',
  '/objects/vase-normal.jpg',
] as const)
/** All resources accessible to a portable world are explicitly named here. */
export const worldResourcePaths = Object.freeze([
  ...Object.values(daylightPaths),
  ...registeredMeshPaths,
  '/guide/lin.fgm',
  '/guide/lin.png',
  '/guide/wardrobe.png',
  '/objects/vase.mesh',
  ...habitatPaths,
] as const)

const pilotPrefix = '/plugins/actor-anime-code/'
export function isPilotResource(path: string): boolean {
  return path.startsWith(pilotPrefix)
}
export function habitatResourcePaths(omitActor?: string, actor?: string): readonly string[] {
  const unused = omitActor && plugins.actors.get(omitActor)?.file?.resource
  return [...new Set([...habitatPaths, ...plugins.resources()])].filter(
    (path) => path !== unused && (actor === 'anime-code' || !isPilotResource(path)),
  )
}
export function assertWorldResource(path: string): void {
  if (
    typeof path !== 'string' ||
    (!worldResourcePaths.some((entry) => entry === path) && !plugins.resources().includes(path))
  )
    throw Error('不支持的本机资源：' + String(path))
}

const embedded = new WeakMap<Element, unknown>()
function embeddedFiles() {
  const node = document.getElementById('forma-world-resources')
  try {
    if (node && embedded.has(node)) return embedded.get(node)
    const data: unknown = JSON.parse(node?.textContent ?? 'null')
    if (node) embedded.set(node, data)
    return data
  } catch {
    throw Error('内嵌资源数据无效')
  }
}
// A portable player keeps its deny-by-default CSP even when served on loopback.
// Never fall back to network requests for missing or malformed embedded files.
function usesEmbeddedFiles() {
  return (
    location.protocol === 'file:' ||
    (typeof document !== 'undefined' && !!document.getElementById('forma-world-resources'))
  )
}
export function supportsWorldResource(path: string) {
  assertWorldResource(path)
  if (typeof location === 'undefined') return false
  if (!usesEmbeddedFiles()) return ['http:', 'https:'].includes(location.protocol)
  const data = embeddedFiles()
  return !!data && typeof data === 'object' && !Array.isArray(data) && Object.hasOwn(data, path)
}
/** Read a key from this document only. No URL is constructed for embedded assets. */
export function readEmbeddedModel(key: string, bytes: number) {
  if (
    !/^asset:\/\/nvidia-simready\/[a-z0-9][a-z0-9_-]{0,79}@1#[a-f0-9]{64}$/.test(key) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > 256 * 1024 * 1024
  )
    throw Error('无效的内嵌模型标识或大小')
  return readEmbeddedBytes(key, 4 * Math.ceil(bytes / 3))
}
function readEmbeddedBytes(path: string, limit: number): Uint8Array {
  const data = embeddedFiles()
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, path))
    throw Error('离线应用缺少资源：' + path)
  const encoded = (data as Record<string, unknown>)[path]
  if (
    typeof encoded !== 'string' ||
    encoded.length > limit ||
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

/** Development uses only same-origin paths; a file player reads only its embedded data. */
export async function readWorldResource(path: string): Promise<Uint8Array> {
  assertWorldResource(path)
  if (typeof location === 'undefined') throw Error('当前环境无法读取本机资源：' + path)
  if (usesEmbeddedFiles()) {
    const localActor = plugins.actors.list().some((a) => a.file?.resource === path)
    return readEmbeddedBytes(path, localActor ? Infinity : 24_000_000)
  }
  if (location.protocol !== 'http:' && location.protocol !== 'https:')
    throw Error('当前环境无法读取本机资源：' + path)
  const response = await fetch(siteResource(path), { redirect: 'error', credentials: 'same-origin' })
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
