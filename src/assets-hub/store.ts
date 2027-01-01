import { z } from 'zod'
import { readBounded } from '../../plugins/forge-sculta/artifact'
import { forgeProposal } from '../../plugins/forge-sculta/proposal'
import { interactionDeclaration } from '../composer/interaction'
import { assertPlainData } from '../modeling/plain-data'
import { extensionId } from '../plugins/registry'
import { siteResource } from '../site-url'
import { assetArticulation } from '../physics/schema'
import { assetUri, assetIdentity } from './uri'
import { localTemplates, publicTemplatePath, templateStore, type TemplateStore } from './template-store'
import type { ReadSimready } from './simready-glb'
import { canPreviewSimready, offlinePlayer, simready, simreadyDescriptor } from './simready'
import { SIMREADY_ATTRIBUTION, SIMREADY_LICENSE } from './simready-index'
export { simreadyStore } from './simready'

const text = z.string().trim().min(1).max(280)
const localized = z.strictObject({ zh: text, en: text })
const labels = z.array(text).max(48)
const side = z.number().positive()
export const assetEntry = z
  .strictObject({
    uri: assetUri,
    type: z.enum(['object', 'world', 'actor', 'material']),
    title: localized,
    description: localized,
    tags: labels,
    size: z.tuple([side, side, side]).optional(),
    license: text,
    attribution: text,
    simready: simreadyDescriptor.optional(),
    interior: z
      .strictObject({
        packUri: z.string().regex(/^depth-interior:\/\/[a-z][a-z0-9-]{0,55}$/),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        sourceWorldIrDigest: z.string().regex(/^[0-9a-f]{64}$/),
        windowAspect: z.number().positive(),
        quality: z.enum(['fast', 'lumen-pt']),
      })
      .optional(),
    preview: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .optional(),
    capabilities: z.strictObject({
      states: labels,
      actions: labels,
      click: text,
      rule: forgeProposal.shape.rule.optional(),
    }),
    widget: z
      .strictObject({ type: extensionId, config: z.record(z.string(), z.json()).optional() })
      .optional(),
    ecs: interactionDeclaration.optional(),
    articulation: assetArticulation.optional(),
    materials: forgeProposal.shape.materials.optional(),
    extension: extensionId.optional(),
  })
  .refine(
    (e) =>
      e.interior
        ? e.type === 'material' && !e.widget && !e.simready && e.extension === 'material-depth-interior'
        : e.simready
          ? e.type === 'object' &&
            !e.widget &&
            !e.extension &&
            e.uri === 'asset://nvidia-simready/' + e.simready.id.toLowerCase() + '@1' &&
            e.license === SIMREADY_LICENSE &&
            e.attribution === SIMREADY_ATTRIBUTION
          : e.type === 'world' || e.type === 'actor'
            ? !!e.extension && !e.widget
            : !!e.widget && !e.extension,
    '资产类型、来源或 S0 扩展不匹配',
  )
export type AssetEntry = z.infer<typeof assetEntry>
export const assetPackage = z.strictObject({ version: z.literal('forma.asset.v1'), entry: assetEntry })

/** search and resolve describe assets. fetch may add geometry or validated external metadata. */
export interface AssetStoreProvider {
  id: string
  title: string
  search(query: string): Promise<AssetEntry[]>
  resolve(uri: string): Promise<AssetEntry | undefined>
  fetch(uri: string, signal?: AbortSignal): Promise<AssetEntry>
  templates?: TemplateStore
  readSimready?: ReadSimready
  register?(entry: AssetEntry): Promise<void>
}

export function matchesAsset(entry: AssetEntry, query: string) {
  const fields = [
    entry.uri,
    ...Object.values(entry.title),
    ...Object.values(entry.description),
    ...entry.tags,
    ...entry.capabilities.actions,
    ...entry.capabilities.states,
  ]
  const content = fields.join(' ').toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => content.includes(word))
}

export type ReadCatalog = (path: string) => Promise<unknown>
async function readJSON(url: string, signal?: AbortSignal) {
  if (offlinePlayer()) throw Error('离线作品只能使用已打包的资源和本地库')
  const response = await fetch(url, {
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
  })
  if (!response.ok) throw Error('读取资产失败，HTTP ' + response.status)
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(response.body, 4_000_000)),
  )
}

// Only this adapter knows how the repository stores the reviewed examples.
const catalogRow = assetEntry.safeExtend({
  model: z
    .strictObject({
      file: z.enum(['cafe-models', 'tea-models', 'mechanics-models']),
      index: z.int().nonnegative(),
    })
    .optional(),
})
/** Metadata embedded in portable players; geometry remains in the world. */
export function embeddedAsset(uri: string): AssetEntry | undefined {
  return embeddedAssets().find((entry) => entry.uri === assetUri.parse(uri))
}
/** Enumerate only the catalog carried by this portable player. */
export function embeddedAssets(): AssetEntry[] {
  if (typeof document === 'undefined') return []
  const source = document.getElementById('forma-asset-catalog')?.textContent
  if (!source) return []
  const rows = z.array(catalogRow).parse(JSON.parse(source))
  return rows.map(({ model: _model, ...entry }) => assetEntry.parse(entry))
}
export function githubStore(
  read: ReadCatalog = (path) => readJSON(siteResource(path)),
): AssetStoreProvider {
  const files = new Map<string, Promise<unknown>>()
  function file(path: string) {
    if (!files.has(path)) {
      const loaded = read(path)
      files.set(path, loaded)
      void loaded.catch(() => files.delete(path))
    }
    return files.get(path)!
  }
  const catalog = async () => z.array(catalogRow).parse(await file('/assets/hub/catalog.json'))
  const row = async (uri: string) => (await catalog()).find((r) => r.uri === uri)
  const describe = ({ model: _model, ...entry }: z.infer<typeof catalogRow>) => entry
  return {
    id: 'forma',
    title: 'Forma 公共库',
    templates: templateStore(
      () => file('/assets/hub/templates/catalog.json'),
      (uri) => file(publicTemplatePath(uri)),
    ),
    async search(query) {
      return (await catalog()).filter((e) => matchesAsset(e, query)).map(describe)
    },
    async resolve(uri) {
      const e = await row(uri)
      return e && describe(e)
    },
    async fetch(uri) {
      const e = await row(uri)
      if (!e) throw Error('公共库未收录 ' + uri)
      if (e.model) {
        const path =
          e.model.file === 'tea-models'
            ? '/habitat/tea-models.json'
            : '/assets/hub/' + e.model.file + '.json'
        const designs = z.array(z.string().startsWith('v1.').max(1_500_000)).parse(await file(path))
        const design = designs[e.model.index]
        if (!design || e.widget?.type !== 'forge') throw Error('缺少预制模型 ' + uri)
        e.widget.config = { ...e.widget.config, design }
      }
      return describe(e)
    },
  }
}

const localKey = 'forma.asset.v1/'
export function localStore(
  storage: () => Storage = () => window.localStorage,
): AssetStoreProvider & Required<Pick<AssetStoreProvider, 'register'>> {
  async function resolve(uri: string) {
    const value = storage().getItem(localKey + assetUri.parse(uri))
    if (value === null) return
    const { entry } = assetPackage.parse(JSON.parse(value))
    if (entry.uri !== uri) throw Error('本地资产标识不匹配')
    return entry
  }
  return {
    id: 'local',
    title: '我的本地库',
    templates: localTemplates(storage),
    resolve,
    async search(query) {
      const db = storage()
      const entries: AssetEntry[] = []
      for (let i = 0; i < db.length; i++) {
        const key = db.key(i)
        if (!key?.startsWith(localKey)) continue
        const entry = await resolve(key.slice(localKey.length))
        if (entry && matchesAsset(entry, query)) entries.push(entry)
      }
      return entries
    },
    async fetch(uri) {
      const entry = await resolve(uri)
      if (!entry) throw Error('此浏览器未注册 ' + uri)
      return entry
    },
    async register(entry) {
      assertPlainData(entry)
      const payload = assetPackage.parse({ version: 'forma.asset.v1', entry })
      if (!entry.uri.startsWith('asset://local/')) throw Error('请使用本地资产标识')
      storage().setItem(localKey + entry.uri, JSON.stringify(payload))
    },
  }
}

export function httpStore(id: string, title: string, endpoint: string): AssetStoreProvider {
  const root = new URL(endpoint.endsWith('/') ? endpoint : endpoint + '/')
  const loopback =
    root.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(root.hostname)
  if (
    (root.protocol !== 'https:' && !loopback) ||
    root.username ||
    root.password ||
    root.search ||
    root.hash
  )
    throw Error('资产服务需使用 HTTPS 或本机回环地址，且不能包含凭据和查询参数')
  function request(method: string, params: Record<string, string>, signal?: AbortSignal) {
    const url = new URL(method, root)
    url.search = new URLSearchParams(params).toString()
    return readJSON(url.href, signal)
  }
  return {
    id,
    title,
    templates: templateStore(
      (query, signal) =>
        request(
          'templates/search',
          Object.fromEntries(Object.entries(query).filter(([, s]) => !!s)),
          signal,
        ),
      (uri, signal) => request('templates/fetch', { uri }, signal),
    ),
    async search(q) {
      return z.array(assetEntry).parse(await request('search', { q }))
    },
    async resolve(uri) {
      return assetEntry.nullable().parse(await request('resolve', { uri })) ?? undefined
    },
    async fetch(uri) {
      return assetEntry.parse(await request('fetch', { uri }))
    },
  }
}

export class AssetHub {
  private readonly routes = new Map<string, AssetStoreProvider>()
  constructor(providers: AssetStoreProvider[] = [githubStore(), simready, localStore()]) {
    for (const provider of providers) this.use(provider)
  }
  use(provider: AssetStoreProvider, namespace = provider.id) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(namespace)) throw Error('无效的资产命名空间')
    this.routes.set(namespace, provider)
    return this
  }
  get stores() {
    return [...new Set(this.routes.values())]
  }
  provider(uri: string) {
    const { namespace } = assetIdentity(uri)
    const store = this.routes.get(namespace)
    if (!store) throw Error('未接入资产源 ' + namespace)
    return store
  }
  async search(query: string, store?: AssetStoreProvider) {
    const results = await Promise.all(
      (store ? [store] : this.stores).map(async (source) => {
        const entries = await source.search(query)
        assertPlainData(entries)
        return z
          .array(assetEntry)
          .parse(entries)
          .filter((e) => this.provider(e.uri) === source)
      }),
    )
    return results.flat()
  }
  async resolve(uri: string) {
    const entry = await this.provider(uri).resolve(uri)
    if (entry === undefined) return
    return this.checked(uri, entry)
  }
  async fetch(uri: string, signal?: AbortSignal) {
    return this.checked(uri, await this.provider(uri).fetch(uri, signal))
  }
  private checked(uri: string, value: unknown) {
    assertPlainData(value)
    const entry = assetEntry.parse(value)
    if (entry.uri !== uri) throw Error('资产来源返回了不同的 URI')
    return entry
  }
}
export const assets = new AssetHub()
// A portable player never asks another origin for thumbnails.
export function previewImage(entry: AssetEntry) {
  if (entry.simready) return canPreviewSimready() ? entry.simready.thumbnailUrl : undefined
  return entry.preview && !offlinePlayer()
    ? siteResource('/assets/hub/thumbs/' + entry.preview + '.webp')
    : undefined
}
