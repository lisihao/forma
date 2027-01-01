import { modelPins, readModel, prefix } from '../compute/models'
import { readSimreadyModel, simreadyResources } from '../assets-hub/simready-glb'
export { simreadyResources } from '../assets-hub/simready-glb'
import { encodeResource, supportsResourceGzip, inlineJson as json } from './resource-encoding'
import { SpatialApplication } from './application'
import {
  actorResourcePaths,
  assertWorldResource,
  daylightPaths,
  habitatResourcePaths,
  isPilotResource,
  readWorldResource,
  scopedHabitatResources,
  type HabitatResourceSelection,
} from './world-resources'
import { compactAssemblyConfigs } from './assembly-archive'
import { openHabitat, saveHabitat } from './habitat-session'
import { readHabitat } from './habitat'
import { assertAuthorExportAllowed, customerSnapshot, viewerRuntime } from './customer-delivery'

const marker = '<script type="application/json" id="portable">null</script>'
const resourceMarker = '<script type="application/json" id="forma-world-resources">null</script>'

/** Resolve exactly the resources declared by the validated application. */
export function requiredWorldResources(value: unknown): readonly string[] {
  const app = SpatialApplication.open(value)
  const paths = new Set<string>()
  if (app.definition.room.enclosure?.finish === 'daylight')
    for (const path of Object.values(daylightPaths)) paths.add(path)
  for (const item of app.script.definition.catalogue) {
    const path = item.appearance?.assetUrl ?? item.appearance?.fitAsset
    if (path) {
      assertWorldResource(path)
      if (!path.endsWith('.glb')) throw Error('物件需要 GLB 资源')
      paths.add(path)
    }
  }
  for (const character of app.script.definition.characters ?? []) {
    if (!character.modelKey) continue
    assertWorldResource(character.modelKey)
    if (character.modelKey !== '/guide/lin.fgm') throw Error('不支持的人物模型：' + character.modelKey)
    paths.add(character.modelKey)
    paths.add('/guide/lin.png')
    paths.add('/guide/wardrobe.png')
  }
  return [...paths].sort()
}

/** The app supplies only validated JSON and allowlisted bytes, never executable source. */
export function packageApplication(
  value: unknown,
  runtimeHtml: string,
  resources: Readonly<Record<string, Uint8Array>> = {},
) {
  assertAuthorExportAllowed(runtimeHtml)
  const archive = SpatialApplication.open(value).save()
  const required = requiredWorldResources(archive)
  return embed(archive, runtimeHtml, required, resources)
}
const bytes = (s: string) => new TextEncoder().encode(s).length
/** Additional encoded entries, including separators, outside the base resource count. */
export function pilotResourceBytes(runtimeHtml: string) {
  const size = Number(
    runtimeHtml.match(/<meta name="forma-pilot-resource-bytes" content="(\d+)">/)?.[1],
  )
  if (!Number.isSafeInteger(size) || size <= 0) throw Error('播放器缺少角色资源大小信息')
  return size
}
/** The two null placeholders in the runtime will be replaced by the resource
 * dictionary and the escaped snapshot. This estimate never allocates Base64. */
export function habitatRuntimeBytes(runtimeHtml: string, resourceDelta = 0) {
  const size = Number(runtimeHtml.match(/<meta name="forma-resource-bytes" content="(\d+)">/)?.[1])
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !runtimeHtml.includes(marker) ||
    !runtimeHtml.includes(resourceMarker)
  )
    throw Error('播放器缺少资源大小信息')
  const next = size + resourceDelta
  if (!Number.isSafeInteger(next) || next <= 0) throw Error('资源大小无效')
  return bytes(runtimeHtml) + next + String(next).length - String(size).length - 8
}
export function estimateHabitatBytes(base: number, snapshot: ReturnType<typeof saveHabitat>) {
  const project = snapshot.app.project
  if (project.kind === 'script' && project.plan.habitat) {
    for (const [key, pin] of modelPins(project.plan.habitat, simreadyResources(project.plan.habitat)))
      base += bytes(json(key)) + 4 + 4 * Math.ceil(pin.bytes / 3)
  }
  return base + bytes(json(snapshot))
}
/** Estimate a scoped export without loading and re-encoding its assets.
 * The build-time index uses the same deterministic encoder as embed(). */
export function estimateScopedHabitatBytes(
  runtime: string,
  snapshot: ReturnType<typeof saveHabitat>,
  replacement?: { path: string; delta: number; stock: number },
) {
  const scope = '<meta name="forma-resource-scope" content="1">'
  if (!runtime.includes(scope)) return undefined
  const encoded = runtime.match(/<meta name="forma-resource-sizes" content="([A-Za-z0-9+/=]+)">/)?.[1]
  const old = Number(runtime.match(/<meta name="forma-resource-bytes" content="(\d+)">/)?.[1])
  if (
    !encoded ||
    !Number.isSafeInteger(old) ||
    old <= 0 ||
    !runtime.includes(marker) ||
    !runtime.includes(resourceMarker)
  )
    throw Error('播放器缺少资源大小信息')
  const index: unknown = JSON.parse(atob(encoded))
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw Error('播放器资源索引无效')
  const { paths, pins, archive } = prepareHabitatPackage(snapshot, runtime)
  let count = 0,
    baseCount = 0,
    total = 2,
    base = 2
  for (const path of paths) {
    const size = pins.has(path) ? 4 * Math.ceil(pins.get(path)!.bytes / 3) : Reflect.get(index, path)
    if (!Number.isSafeInteger(size) || size <= 0) throw Error('播放器缺少资源大小：' + path)
    const add = bytes(json(path)) + 3 + size + (replacement?.path === path ? replacement.delta : 0)
    if (add <= 0) throw Error('播放器资源大小无效：' + path)
    total += add + (count++ ? 1 : 0)
    if (!isPilotResource(path) && !path.startsWith('asset://')) base += add + (baseCount++ ? 1 : 0)
  }
  if (replacement && !paths.includes(replacement.path)) throw Error('本地资源不属于当前作品')
  return (
    bytes(runtime) +
    bytes(json(archive)) +
    total -
    8 +
    String(base).length -
    String(old).length +
    (replacement?.stock ?? 0)
  )
}

// A player built without an optional actor should never request, embed or
// count its placeholder. Older players carry the full public registry.
/** New players declare an explicit scoped resource index. Earlier templates
 * keep their full registry so old exports and caller size contracts remain valid. */
export function habitatPlayerPaths(
  runtime: string,
  actor?: string,
  selection?: HabitatResourceSelection,
) {
  const omitted = runtime.match(/<meta name="forma-omitted-actor" content="([a-z0-9-]+)">/)?.[1]
  if (selection && runtime.includes('<meta name="forma-resource-scope" content="1">')) {
    const paths = scopedHabitatResources({ ...selection, actor }, omitted)
    // Keep the optional stock actor swappable when the author explicitly
    // includes it. A standard export carries only the current actor graph.
    if (runtime.includes('<meta name="forma-include-guide" content="1">'))
      paths.push(...actorResourcePaths('lin', omitted))
    // Selecting the enhanced player explicitly opts into switching to its
    // companion offline, even when the current actor uses another renderer.
    if (!omitted && runtime.includes('<script type="application/json" id="forma-splat-companion">'))
      paths.push(...actorResourcePaths('splat-gnm'))
    return [...new Set(paths)]
  }
  return habitatResourcePaths(omitted, actor)
}
function prepareHabitatPackage(value: unknown, runtimeHtml: string) {
  const { session, skin, worldIR } = openHabitat(value)
  if (!runtimeHtml.includes('name="forma-habitat" content="1"')) throw Error('需要活体应用播放器')
  const { spec } = readHabitat(session.current)
  const interiorPacks = new Set<string>()
  for (const widget of spec.widgets ?? []) {
    if (widget.type !== 'assembly') continue
    const config = widget.config as import('./assembly').AssemblyConfig
    for (const step of config.design.steps)
      for (const p of step.pieces) if (p.interior) interiorPacks.add(p.interior)
  }
  const pins = modelPins(spec, simreadyResources(spec))
  const archive = saveHabitat(session, skin, { worldIR })
  if (runtimeHtml.includes('<meta name="forma-assembly-ref" content="1">'))
    compactAssemblyConfigs(archive.app, archive.worldIR)
  return {
    archive,
    paths: [
      ...habitatPlayerPaths(runtimeHtml, spec.character.actor, {
        skin,
        actor: spec.character.actor,
        widgets: (spec.widgets ?? []).map((item) => item.type),
      }),
      ...pins.keys(),
      ...interiorPacks,
    ],
    pins,
  }
}
/** Resources chosen by the same packaging path, including pinned models.
 * CLI callers can collect bytes before invoking packageHabitat. */
export function requiredHabitatResources(value: unknown, runtime: string) {
  return prepareHabitatPackage(value, runtime).paths
}

export function packageHabitat(
  value: unknown,
  runtimeHtml: string,
  resources: Readonly<Record<string, Uint8Array>>,
) {
  assertAuthorExportAllowed(runtimeHtml)
  const { archive, paths } = prepareHabitatPackage(value, runtimeHtml)
  return embed(archive, runtimeHtml, paths, resources)
}
type ResourceFile = { resource: string; file: Blob; remote?: never; private?: boolean }
async function collectResources(paths: readonly string[], asset?: ResourceFile) {
  if (asset?.private) asset = undefined
  if (asset && !paths.includes(asset.resource)) throw Error('未注册的本地资源')
  const entries = await Promise.all(
    paths.map(
      async (path) =>
        [
          path,
          path === asset?.resource
            ? new Uint8Array(await asset.file.arrayBuffer())
            : path.startsWith('depth-interior://')
              ? await (await import('../../plugins/material-depth-interior/store')).readPack(path)
              : await readWorldResource(path),
        ] as const,
    ),
  )
  return Object.fromEntries(entries)
}
export async function packageHabitatWithResources(
  value: unknown,
  runtimeHtml: string,
  asset?: ResourceFile,
) {
  assertAuthorExportAllowed(runtimeHtml)
  return packageHabitatResources(value, runtimeHtml, asset)
}
/** Caller supplies an already privacy-reviewed public snapshot. */
export async function packageCustomerViewerWithResources(
  value: unknown,
  runtimeHtml: string,
  asset?: ResourceFile,
) {
  if (
    typeof document !== 'undefined' &&
    document.querySelector('meta[name="forma-delivery"][content="viewer/1"]')
  )
    throw Error('客户查看版不能重新导出')
  return packageHabitatResources(customerSnapshot(value), viewerRuntime(runtimeHtml), asset)
}
async function packageHabitatResources(value: unknown, runtimeHtml: string, asset?: ResourceFile) {
  if (asset?.remote) throw Error('远程伴侣不能作为内嵌模型。')
  const { archive, paths, pins } = prepareHabitatPackage(value, runtimeHtml)
  const resources = await collectResources(
    paths.filter((path) => !pins.has(path)),
    asset,
  )
  for (const [key, pin] of pins) {
    const file = pin.source.startsWith(prefix)
      ? await readModel(pin)
      : await readSimreadyModel(pin.source, pin)
    resources[key] = new Uint8Array(file.bytes)
  }
  return embed(archive, runtimeHtml, paths, resources)
}
/** Pilot and pinned models are counted separately from the stock dictionary. */
export function baseResourceBytes(files: Record<string, unknown>) {
  let size = 2,
    count = 0
  for (const [key, value] of Object.entries(files)) {
    if (isPilotResource(key) || key.startsWith('asset://')) continue
    if (typeof value !== 'string') throw Error('内嵌资源数据无效：' + key)
    size += bytes(json(key)) + 3 + value.length + (count++ ? 1 : 0)
  }
  return size
}
function embed(
  archive: unknown,
  runtimeHtml: string,
  required: readonly string[],
  resources: Readonly<Record<string, Uint8Array>>,
) {
  if (
    typeof runtimeHtml !== 'string' ||
    runtimeHtml.split(marker).length !== 2 ||
    !runtimeHtml.split('</head>')[0].includes('<meta name="forma-runtime" content="1">')
  )
    throw Error('找不到兼容的离线播放器，请重新构建开发包')
  const payload = json(archive)
  if (payload.length > 2_000_000) throw Error('应用记录过长，无法打包')
  const files: Record<string, string> = Object.create(null)
  const gzip = supportsResourceGzip(runtimeHtml)
  for (const path of required) {
    const bytes = Object.hasOwn(resources, path) ? resources[path] : undefined
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('离线应用缺少资源：' + path)
    // Pinned SimReady entries have a synchronous reader and an exact raw size contract.
    files[path] = encodeResource(bytes, gzip && !path.startsWith('asset://'))
  }
  const baseSize = baseResourceBytes(files)
  if (required.length && runtimeHtml.split(resourceMarker).length !== 2)
    throw Error('离线播放器不支持内嵌资源，请重新构建开发包')
  const html = runtimeHtml.replace(
    marker,
    () => '<script type="application/json" id="portable">' + payload + '</script>',
  )
  const encoded = json(files)
  // A local replacement can differ in size from the bundled resource. Let
  // re-exported players estimate the bytes of their own resource dictionary.
  return html
    .replace(
      /<meta name="forma-resource-bytes" content="\d+">/,
      '<meta name="forma-resource-bytes" content="' + baseSize + '">',
    )
    .replace(
      resourceMarker,
      () => '<script type="application/json" id="forma-world-resources">' + encoded + '</script>',
    )
}

export async function packageApplicationWithResources(
  value: unknown,
  runtimeHtml: string,
): Promise<string> {
  assertAuthorExportAllowed(runtimeHtml)
  const paths = requiredWorldResources(value)
  return packageApplication(value, runtimeHtml, await collectResources(paths))
}
