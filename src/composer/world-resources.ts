import { pendingActor } from '../plugins/activation'
import { decodeBase64, decodeResource, resourceLimit } from './resource-decoding'
import { siteResource } from '../site-url'
import { plugins } from '../plugins/runtime'
import { habitatLights, worldFurnishingPlan } from '../habitat/stage-resources'
export { habitatLights } from '../habitat/stage-resources'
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
  '/habitat/desk-preview.webp',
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
// Optional stock packs contribute size metadata, without being eagerly
// downloaded by old players that still embed the whole shared dictionary.
export function selectedActorAssets(actor?: string) {
  return plugins.actors
    .list()
    .flatMap((a) => (a.selectionOnly && a.id !== actor ? (a.resources ?? []) : []))
    .filter((path) => !habitatPaths.some((x) => x === path))
}
export function habitatResourcePaths(omitActor?: string, actor?: string): readonly string[] {
  const unused = omitActor && plugins.actors.get(omitActor)?.file?.resource
  const deferred = new Set(selectedActorAssets(actor))
  return [...new Set([...habitatPaths, ...plugins.resources()])].filter(
    (path) =>
      !deferred.has(path) && path !== unused && (actor === 'anime-code' || !isPilotResource(path)),
  )
}
/** Assets required by one declared world and its selected actors and widgets.
 * Omitted feature resources remain unavailable in portable players. The
 * corresponding control must check this before replacing the current world. */
export type HabitatResourceSelection = {
  skin: string
  actor?: string
  widgets: readonly string[]
}
const legacyFigure = ['/habitat/lin.fgp', '/habitat/lin.webp', '/habitat/wardrobe.webp'] as const
export function scopedHabitatResources(selection: HabitatResourceSelection, omitActor?: string) {
  const result = new Set<string>()
  const features = plugins.list().flatMap(({ extensions }) => extensions)
  const add = (port: string, id: string) => {
    const feature = features.find((item) => item.port === port && item.id === id)
    for (const path of feature?.resources ?? []) result.add(path)
  }
  const world = plugins.worlds.get(selection.skin)
  // Use the same metadata and planner as the renderer. Room-based portable
  // worlds preserve the existing two builtin lightmap skin switch.
  const plan = worldFurnishingPlan(world)
  for (const path of plan.paths) result.add(path)
  for (const path of Object.values(habitatRecordings)) result.add(path)
  if (plan.kind === 'room' && plan.lights.length) {
    result.add('/habitat/basis.wasm.gzip')
    for (const path of Object.values(habitatLights)) result.add(path)
  }
  add('worlds', selection.skin)
  if (world?.seats)
    for (const a of plugins.affordances.list())
      if (a.world === 'ai-tools' && a.id.startsWith('motion-')) add('affordances', a.id)
  // Matsynth is a host-wide material service. Its source archive accompanies its WASM.
  add('widgets', 'matsynth-swatch')
  for (const id of selection.widgets) add('widgets', id)
  for (const path of actorResourcePaths(selection.actor ?? 'lin', omitActor)) result.add(path)
  return [...result]
}

/** A fallback is another declared actor, never a scene-specific path. */
export function actorResourcePaths(actor: string, omitActor?: string) {
  const result = new Set<string>()
  const visited = new Set<string>()
  const features = plugins.list().flatMap(({ extensions }) => extensions)
  const visit = (id: string) => {
    if (visited.has(id) || id === omitActor) return
    visited.add(id)
    const deferred = pendingActor(id)
    const feature = features.find((item) => item.port === 'actors' && item.id === id) ?? deferred
    if (!feature) throw Error('未知角色资源：' + id)
    for (const path of feature.resources ?? []) result.add(path)
    const entry = plugins.actors.get(id) ?? deferred
    if (!entry || entry.legacyAssets !== false) for (const path of legacyFigure) result.add(path)
    // Disabled plugin metadata predating fallback declarations is not
    // sufficient to identify a transitive fallback. Preserve every installed
    // actor resource conservatively rather than export an incomplete archive.
    if (!entry)
      for (const candidate of features) {
        if (candidate.port === 'actors' && candidate.id !== omitActor)
          for (const path of candidate.resources ?? []) result.add(path)
      }
    for (const fallback of entry?.fallback ?? []) visit(fallback)
  }
  visit(actor)
  return [...result]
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
export function supportsFurnishing(skin: string) {
  const style = plugins.worlds.get(skin)
  if (!style) return false
  if (!usesEmbeddedFiles()) return true
  const paths = [...worldFurnishingPlan(style).paths, ...(style.resources ?? [])]
  return paths.every(supportsWorldResource)
}
/** Read a key from this document only. No URL is constructed for embedded assets. */
export function readEmbeddedModel(key: string, bytes: number) {
  if (
    !/^asset:\/\/(?:nvidia-simready\/[a-z0-9][a-z0-9_-]{0,79}|local\/gpu-[a-f0-9]{64})@1#[a-f0-9]{64}$/.test(
      key,
    ) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > 256 * 1024 * 1024
  )
    throw Error('无效的内嵌模型标识或大小')
  return decodeBase64(embeddedValue(key), key, bytes)
}
function embeddedValue(path: string) {
  const data = embeddedFiles()
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, path))
    throw Error('离线应用缺少资源：' + path)
  return (data as Record<string, unknown>)[path]
}

/** Development uses only same-origin paths; a file player reads only its embedded data. */
export async function readWorldResource(path: string): Promise<Uint8Array> {
  assertWorldResource(path)
  if (typeof location === 'undefined') throw Error('当前环境无法读取本机资源：' + path)
  if (usesEmbeddedFiles()) {
    const localActor = plugins.actors.list().some((a) => a.file?.resource === path)
    return decodeResource(embeddedValue(path), path, localActor ? Infinity : resourceLimit)
  }
  if (location.protocol !== 'http:' && location.protocol !== 'https:')
    throw Error('当前环境无法读取本机资源：' + path)
  // The static site may group co-requested bytes, but cannot extend the
  // allowlist above or replace a file in a disconnected player.
  const delivery = (
    globalThis as { __formaResource?: (key: string) => Promise<Uint8Array> | undefined }
  ).__formaResource
  const group = delivery?.(path)
  if (group) return group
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

/** An interior URI can only name a bundled record. It is never a URL to fetch. */
export function embeddedInterior(uri: string) {
  if (
    !/^depth-interior:\/\/[a-z][a-z0-9-]{0,55}$/.test(uri) ||
    typeof document === 'undefined' ||
    !usesEmbeddedFiles()
  )
    return
  const data = embeddedFiles()
  if (!data || !Object.hasOwn(data, uri)) return
  return decodeResource(embeddedValue(uri), uri, 12 * 1024 * 1024)
}
