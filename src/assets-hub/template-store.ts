import { z } from 'zod'
import { assetIdentity, assetUri } from './uri'
import { assertPlainData } from '../modeling/plain-data'
import {
  templateAcquisition,
  templateDigest,
  templateListing,
  templateSource,
  type TemplateAcquisition,
} from '../composer/template-info'
import { verifyTemplatePackage, type TemplatePackage } from '../world-ir/design-template'

const descriptor = templateListing.safeExtend({ sha256: templateDigest })
export type TemplateDescriptor = z.infer<typeof descriptor>
const criteria = z.strictObject({
  q: z.string().max(120).optional(),
  category: z.string().max(40).optional(),
  style: z.string().max(40).optional(),
  source: templateSource.optional(),
})
export type TemplateFilter = z.infer<typeof criteria>
export type InstalledTemplate = { pkg: TemplatePackage; via: TemplateAcquisition }
export interface TemplateStore {
  search(filter: TemplateFilter, signal?: AbortSignal): Promise<TemplateDescriptor[]>
  fetch(item: TemplateDescriptor, signal?: AbortSignal): Promise<InstalledTemplate>
  register?(item: InstalledTemplate, signal?: AbortSignal): Promise<void>
  remove?(item: TemplateDescriptor): void
}

export function describeTemplate({ template, sha256 }: TemplatePackage): TemplateDescriptor {
  const { format: _format, slots: _slots, assembly: _assembly, ...listing } = template
  return descriptor.parse({ ...listing, sha256 })
}

function includes(text: string, query?: string) {
  return !query || text.toLowerCase().includes(query.trim().toLowerCase())
}
function filterCatalog(raw: unknown, filter: TemplateFilter) {
  assertPlainData(raw)
  const entries = z.array(descriptor).max(4096).parse(raw)
  const keys = new Set<string>()
  return entries.filter((e) => {
    if (keys.has(e.uri)) throw Error('模板目录存在重复版本 ' + e.uri)
    keys.add(e.uri)
    const text = [e.uri, e.title, e.attribution, e.category, e.style, ...e.tags].join(' ')
    return (
      (!filter.source || e.source === filter.source) &&
      includes(e.style, filter.style) &&
      includes(e.category, filter.category) &&
      (filter.q ?? '').split(/\s+/).every((q) => includes(text, q))
    )
  })
}
async function checked(raw: unknown, selected: TemplateDescriptor, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { pkg } = await verifyTemplatePackage(raw)
  if (JSON.stringify(describeTemplate(pkg)) !== JSON.stringify(descriptor.parse(selected)))
    throw Error('模板与目录中的版本、署名或摘要不符')
  signal?.throwIfAborted()
  return pkg
}

type ReadCatalog = (filter: TemplateFilter, signal?: AbortSignal) => Promise<unknown>
type ReadPackage = (uri: string, signal?: AbortSignal) => Promise<unknown>
export function templateStore(search: ReadCatalog, read: ReadPackage): TemplateStore {
  return {
    async search(query, signal) {
      signal?.throwIfAborted()
      const filter = criteria.parse(query)
      const raw = await search(filter, signal)
      signal?.throwIfAborted()
      return filterCatalog(raw, filter)
    },
    async fetch(selected, signal) {
      const pin = descriptor.parse(selected)
      signal?.throwIfAborted()
      const pkg = await checked(await read(pin.uri, signal), pin, signal)
      return { pkg, via: 'store_imported' }
    },
  }
}

export function publicTemplatePath(uri: string) {
  const { namespace, name, version } = assetIdentity(uri)
  return '/assets/hub/templates/' + namespace + '/' + name + '@' + version + '.json'
}
const prefix = 'forma.templates.v1/'
const saved = z.strictObject({
  via: templateAcquisition,
  pkg: z.strictObject({ sha256: templateDigest, template: z.unknown() }),
})

export function localTemplates(storage: () => Storage): Required<TemplateStore> {
  const key = (uri: string) => prefix + assetUri.parse(uri)
  const read = (uri: string) => {
    const text = storage().getItem(key(uri))
    if (!text) throw Error('本机未安装这个模板版本')
    return saved.parse(JSON.parse(text))
  }
  return {
    async search(q, signal) {
      const entries: TemplateDescriptor[] = []
      const db = storage()
      for (let i = 0; i < db.length; i++) {
        signal?.throwIfAborted()
        const k = db.key(i)
        if (!k?.startsWith(prefix)) continue
        const uri = k.slice(prefix.length)
        const { pkg } = read(uri)
        // A descriptor is not authority. Reopen the full declaration by digest
        // before any preview, even when its source was the user's own browser.
        const entry = describeTemplate(pkg as TemplatePackage)
        if (uri !== entry.uri) throw Error('本地模板身份不匹配')
        entries.push(entry)
      }
      return filterCatalog(entries, q)
    },
    async fetch(selected, signal) {
      const pin = descriptor.parse(selected)
      const { pkg, via } = read(pin.uri)
      const verified = await checked(pkg, pin, signal)
      // A removal during asynchronous digest verification invalidates the read.
      if (read(pin.uri).pkg.sha256 !== pin.sha256) throw Error('模板已变更，请重新选择')
      return { pkg: verified, via }
    },
    async register(item, signal) {
      signal?.throwIfAborted()
      const via = templateAcquisition.parse(item.via)
      const { pkg } = await verifyTemplatePackage(item.pkg)
      if (via !== 'store_imported' && via !== 'file_imported' && via !== pkg.template.source)
        throw Error('模板原始来源不符')
      const target = key(pkg.template.uri)
      const db = storage()
      signal?.throwIfAborted()
      const existing = db.getItem(target)
      if (existing) {
        if (saved.parse(JSON.parse(existing)).pkg.sha256 !== pkg.sha256)
          throw Error('该标识和版本已有不同内容，请另存新版本')
        return
      }
      db.setItem(target, JSON.stringify({ via, pkg }))
    },
    remove(selected) {
      const pin = descriptor.parse(selected)
      if (read(pin.uri).pkg.sha256 !== pin.sha256) throw Error('本地版本已变化，请重新选择')
      storage().removeItem(key(pin.uri))
    },
  }
}
