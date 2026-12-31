import {
  assetLoader,
  assetWidget,
  inspectAsset,
  placeAsset,
  type LoadedAsset,
} from '../assets-hub/objects'
import {
  assets,
  embeddedAssets,
  matchesAsset,
  type AssetEntry,
  type AssetHub,
} from '../assets-hub/store'
import { offlinePlayer, preloadSimreadyIndex, simreadyEntry } from '../assets-hub/simready'
import {
  glbReceipt,
  MissingSimreadyModel,
  readSimreadyModel,
  SIMREADY_WIDGET,
} from '../assets-hub/simready-glb'
import { parseHabitat, type HabitatSpec } from '../composer/habitat'
import { liveWorldIR } from '../world-ir/source'
import { plugins } from '../plugins/catalog'
import { parseWorldIR, type WorldIR } from '../world-ir/ir'

export type AssetCandidate = { uri: string; title: string; source: 'local' | 'public' | 'simready' }
class MissingAsset extends Error {}

async function load(
  uri: string,
  source: AssetCandidate['source'],
  hub: AssetHub,
): Promise<LoadedAsset> {
  if (source === 'simready') await preloadSimreadyIndex()
  if (source === 'simready' && typeof document !== 'undefined') {
    const node = document.getElementById('forma-world-resources')
    if (node?.textContent) {
      const files: unknown = JSON.parse(node.textContent)
      if (files && typeof files === 'object' && !Array.isArray(files)) {
        const entries = Object.entries(files).filter(([key]) => key.startsWith(uri + '#'))
        if (entries.length > 1) throw Error('内嵌模型版本不唯一')
        if (entries.length === 1) {
          const [key, value] = entries[0]
          if (
            typeof value !== 'string' ||
            value.length % 4 ||
            value.length > 4 * Math.ceil((256 * 1024 * 1024) / 3)
          )
            throw Error('内嵌模型无效')
          const length =
            (value.length / 4) * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0)
          const pin = glbReceipt.parse({
            source: uri,
            sha256: key.slice(uri.length + 1),
            bytes: length,
          })
          const entry = simreadyEntry(uri)
          if (!entry || !plugins.widgets.get(SIMREADY_WIDGET)) throw Error('SimReady 不可用')
          const model = await readSimreadyModel(uri, pin)
          return { entry: { ...entry, size: model.size }, glb: model.receipt }
        }
      }
      // A portable player always reads a pinned resource from its own archive;
      // its widget cannot fall back to IndexedDB or an injected reader.
      throw new MissingAsset('离线作品未打包此模型')
    }
  }
  if (source === 'public' && offlinePlayer()) {
    const entry = embeddedAssets().find((row) => row.uri === uri)
    if (!entry) throw Error('离线作品未包含此公共资产')
    if (entry.widget?.type === 'forge' && !entry.widget.config?.design)
      throw new MissingAsset('离线作品未打包此造物')
    return inspectAsset(entry)
  }
  return assetLoader(hub)(uri)
}

/** Search only the built-in providers. A catalog row is not evidence that geometry exists. */
export async function findAssets(term: string, hub: AssetHub = assets): Promise<AssetCandidate[]> {
  if (typeof term !== 'string' || !term.trim() || term.length > 280) return []
  const result: AssetCandidate[] = []
  const errors: unknown[] = []
  let broad = false
  for (const [id, source] of [
    ['local', 'local'],
    ['forma', 'public'],
    ['nvidia-simready', 'simready'],
  ] as const) {
    const store = hub.stores.find((s) => s.id === id)
    if (hub === assets && typeof window === 'undefined' && source !== 'simready' && !offlinePlayer())
      continue
    if (source === 'local' && hub === assets && typeof window === 'undefined') continue
    let entries: AssetEntry[]
    try {
      entries =
        source === 'public' && offlinePlayer()
          ? embeddedAssets().filter((entry) => matchesAsset(entry, term))
          : store
            ? await hub.search(term, store)
            : []
    } catch (error) {
      errors.push(error)
      continue
    }
    let checked = 0
    for (const entry of entries) {
      if (entry.type !== 'object' && entry.type !== 'material') continue
      // IndexedDB and local-backend reads can be large. Never infer a unique
      // match if unexamined catalog rows remain after this bounded probe.
      if (source === 'simready' && checked++ >= 8) {
        broad = true
        break
      }
      try {
        const loaded = await load(entry.uri, source, hub)
        if (!loaded.entry.widget && !loaded.glb) continue
        const widget = assetWidget(
          { kind: 'asset', asset: entry.uri, id: 'candidate', position: [0, 0] },
          loaded,
        )
        const codec = plugins.widgetCodec(widget.type)
        if (!codec) throw Error('资产物件未启用 · ' + entry.uri)
        codec.schema.parse(widget.config)
        result.push({ uri: entry.uri, title: entry.title.zh, source })
      } catch (error) {
        if (!(error instanceof MissingAsset) && !(error instanceof MissingSimreadyModel))
          errors.push(error)
      }
      if (source === 'simready' && result.length >= 2) break
    }
  }
  if (broad && result.length < 2) throw Error('匹配范围过宽，请提供更具体的资产名称')
  if (errors.length) throw errors[0]
  return result
}

/** Add a validated asset to a detached draft without recompiling the existing world. */
export async function assembleCandidate(
  spec: HabitatSpec,
  source: WorldIR,
  candidate: AssetCandidate,
  id: string,
  hub: AssetHub = assets,
): Promise<HabitatSpec> {
  if (
    candidate.source === 'simready' ||
    JSON.stringify(spec).includes('asset://nvidia-simready/') ||
    JSON.stringify(source).includes('asset://nvidia-simready/')
  )
    await preloadSimreadyIndex()
  const original = parseHabitat(spec)
  const ir = parseWorldIR(source)
  if (
    ir.objects.some((o) => o.id === id) ||
    original.widgets?.some((w) => w.id === id) ||
    original.ecs?.some((e) => e.id === id || e.id.startsWith(id + '/'))
  )
    throw Error('物件 id 已存在 · ' + id)
  // Validate the supplied ID and reference with the same World IR codec.
  parseWorldIR({
    ...ir,
    objects: [...ir.objects, { kind: 'asset', asset: candidate.uri, id, position: [0, 0] }],
  })
  const namespace = candidate.uri.split('/')[2]
  if (
    !['local', 'public', 'simready'].includes(candidate.source) ||
    (candidate.source === 'local' && namespace !== 'local') ||
    (candidate.source === 'public' && namespace !== 'forma') ||
    (candidate.source === 'simready' && namespace !== 'nvidia-simready')
  )
    throw Error('资产来源不匹配')
  const loaded = await load(candidate.uri, candidate.source, hub)
  if (loaded.entry.type !== 'object' && loaded.entry.type !== 'material') throw Error('需要桌面资产')
  const draft = structuredClone(original)
  const ref = placeAsset(draft, loaded, undefined, id)
  if (!ref) throw Error('需要桌面资产')
  parseWorldIR(liveWorldIR(ir, draft, draft.meta.skin))
  return parseHabitat(draft)
}
