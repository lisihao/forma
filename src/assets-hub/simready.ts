import initialIndex from './simready-initial'
import { z } from 'zod'
import { readBounded } from '../../plugins/forge-sculta/artifact'
import {
  parseSimreadyIndex,
  PAGE_BASE,
  RESOLVE_BASE,
  SIMREADY_ATTRIBUTION,
  SIMREADY_LICENSE,
  type SimreadyRow,
} from './simready-index'
import type { AssetEntry, AssetStoreProvider } from './store'

export const SIMREADY_ID = 'nvidia-simready'
const rootPath = z
  .string()
  .max(256)
  .regex(/^simready_usd\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.usd[ac]?$/)
const rootManifest = 'com.nvidia.simready.root_usds.json'
const thumbnail = (resolveBase: string, root: string) =>
  resolveBase + 'simready_usd/.thumbs/256x256/' + root.split('/')[1] + '.png'

// Descriptors can cross the .asset boundary. Never accept arbitrary image or link URLs.
export const simreadyDescriptor = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
    category: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    categoryZh: z.string().min(1).max(80),
    pageUrl: z.string(),
    resolveBase: z.string(),
    packageId: z.string().min(1).max(280).optional(),
    rootUsd: rootPath.optional(),
    thumbnailUrl: z.string().optional(),
  })
  .refine(
    (s) =>
      s.pageUrl === PAGE_BASE + s.id &&
      s.resolveBase === RESOLVE_BASE + s.id + '/' &&
      (s.rootUsd
        ? !!s.packageId?.startsWith('simready.hf.nvidia.simready-assets.' + s.id + '.') &&
          s.thumbnailUrl === thumbnail(s.resolveBase, s.rootUsd)
        : !s.packageId && s.thumbnailUrl === undefined),
    'SimReady 来源或预览地址不匹配',
  )

export function offlinePlayer() {
  return (
    (typeof location !== 'undefined' && location.protocol === 'file:') ||
    (typeof document !== 'undefined' && !!document.getElementById('portable'))
  )
}
export function canPreviewSimready() {
  return (
    !offlinePlayer() &&
    (typeof document === 'undefined' || !document.getElementById('forma-no-remote-assets')) &&
    (typeof navigator === 'undefined' || navigator.onLine !== false)
  )
}

const packagingSchema = z.object({
  package_id: z.string().max(280),
  license: z.literal(SIMREADY_LICENSE),
  metadata: z
    .array(
      z.object({
        name: z.string().min(1).max(256),
        hash: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
      }),
    )
    .min(1)
    .max(256),
})
const rootsSchema = z.object({ entries: z.array(rootPath).min(1).max(256) })

/** The CLI also uses this after checking its on-disk package and BOM. */
export function withSimreadyMetadata(
  entry: AssetEntry,
  packaging: unknown,
  roots: unknown,
): AssetEntry {
  if (!entry.simready) throw Error('需要 SimReady 目录条目')
  const { package_id: packageId } = packagingSchema.parse(packaging)
  const [rootUsd] = rootsSchema.parse(roots).entries
  const thumbnailUrl = thumbnail(entry.simready.resolveBase, rootUsd)
  return {
    ...entry,
    simready: simreadyDescriptor.parse({ ...entry.simready, packageId, rootUsd, thumbnailUrl }),
  }
}

type Category = { category: string; categoryZh: string; count: number }
// Node consumers retain synchronous catalog operations after module import.
// A browser only requests the catalog when an indexed asset or the Asset Hub
// is actually opened. Portable esbuild bundles the dynamic import in one file.
let index: unknown = initialIndex
let loading: Promise<void> | undefined
export function simreadyIndexReady(): boolean {
  return index !== undefined
}
export async function preloadSimreadyIndex(): Promise<void> {
  if (index !== undefined) return
  loading ??= import('../../public/assets/hub/simready-index.json')
    .then((module) => {
      // Refuse an invalid source before exposing it to synchronous readers.
      parseSimreadyIndex(module.default)
      index = module.default
    })
    .catch((error: unknown) => {
      loading = undefined
      throw error
    })
  await loading
}
function inventory() {
  if (index === undefined) throw Error('SimReady 目录尚未载入')
  const categories = new Map<string, Category>()
  const rows = parseSimreadyIndex(index).map((row) => {
    const { category, categoryZh, slug, tags, title } = row
    const group = categories.get(category) ?? { category, categoryZh, count: 0 }
    group.count++
    categories.set(category, group)
    const uri = 'asset://' + SIMREADY_ID + '/' + slug + '@1'
    const text = [uri, title.zh, title.en, category, categoryZh, ...tags].join(' ').toLowerCase()
    return { uri, row, text }
  })
  return { rows, byUri: new Map(rows.map((r) => [r.uri, r])), categories: [...categories.values()] }
}

function describe({ uri, row }: { uri: string; row: SimreadyRow }): AssetEntry {
  const { id, title, tags, category, categoryZh, pageUrl, resolveBase } = row
  return {
    uri,
    type: 'object',
    title: { ...title },
    description: {
      zh: '外部 OpenUSD 资产，使用命令行按需下载单个模型包。',
      en: 'External OpenUSD package. Fetch this asset with the CLI.',
    },
    tags: [...tags],
    license: SIMREADY_LICENSE,
    attribution: SIMREADY_ATTRIBUTION,
    capabilities: { states: [], actions: [], click: 'none' },
    simready: { id, category, categoryZh, pageUrl, resolveBase },
  }
}

// The bundled index is shared, but returned entries never expose mutable cached data.
let cached: ReturnType<typeof inventory> | undefined
const catalog = () => (cached ??= inventory())
function matches(query: string, category?: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return catalog().rows.filter(
    ({ row, text }) =>
      (!category || category === row.category) && words.every((word) => text.includes(word)),
  )
}

export function simreadyEntry(uri: string) {
  const found = catalog().byUri.get(uri)
  return found && describe(found)
}

export function simreadyStore(request: typeof fetch = (...args) => fetch(...args)) {
  async function read(url: string, signal: AbortSignal) {
    if (!canPreviewSimready()) throw Error('离线模式只能检索 SimReady 索引')
    signal.throwIfAborted()
    const response = await request(url, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    })
    if (!response.ok) throw Error('读取 SimReady 元数据失败，HTTP ' + response.status)
    const bytes = await readBounded(response.body, 256_000)
    return {
      bytes,
      data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown,
    }
  }
  return {
    id: SIMREADY_ID,
    title: 'NVIDIA SimReady',
    categories: () => catalog().categories.map((group) => ({ ...group })),
    page(
      query: string,
      { category, offset = 0, limit = 24 }: { category?: string; offset?: number; limit?: number } = {},
    ) {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 0)
        throw Error('无效的 SimReady 分页')
      const found = matches(query, category)
      return {
        entries: found.slice(offset, offset + Math.min(limit, 100)).map(describe),
        total: found.length,
      }
    },
    async search(query: string) {
      await preloadSimreadyIndex()
      return matches(query).map(describe)
    },
    async resolve(uri: string) {
      await preloadSimreadyIndex()
      return simreadyEntry(uri)
    },
    async fetch(uri: string, signal?: AbortSignal) {
      if (!canPreviewSimready()) throw Error('离线模式只能检索 SimReady 索引')
      await preloadSimreadyIndex()
      const entry = simreadyEntry(uri)
      if (!entry?.simready) throw Error('SimReady 未收录 ' + uri)
      const { resolveBase } = entry.simready
      const timeout = AbortSignal.timeout(20_000)
      const run = signal ? AbortSignal.any([timeout, signal]) : timeout
      const [pack, roots] = await Promise.all([
        read(resolveBase + 'com.nvidia.simready.packaging.json', run),
        read(resolveBase + '.metadata/' + rootManifest, run),
      ])
      const packaging = packagingSchema.parse(pack.data)
      // Older packages list the BOM alone. Verify the root manifest when its digest is declared.
      const digest = packaging.metadata.find((m) => m.name === rootManifest)?.hash.sha256
      if (digest) {
        if (!globalThis.crypto?.subtle) throw Error('请使用 HTTPS 或 localhost 核对 SimReady 元数据')
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', roots.bytes))
        if (Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') !== digest)
          throw Error('SimReady 根文件清单校验失败')
      }
      return withSimreadyMetadata(entry, packaging, roots.data)
    },
  } satisfies AssetStoreProvider & {
    categories(): Category[]
    page(
      query: string,
      options?: { category?: string; offset?: number; limit?: number },
    ): { entries: AssetEntry[]; total: number }
  }
}

export const simready = simreadyStore()
