/** Compact, offline inventory of the public NVIDIA SimReady Assets dataset. */
export const SIMREADY_LICENSE = 'CC-BY-4.0'
export const SIMREADY_ATTRIBUTION = 'NVIDIA SimReady Assets (CC BY 4.0)'

export type SimreadyRow = {
  id: string
  slug: string
  category: string
  categoryZh: string
  title: { en: string; zh: string }
  tags: string[]
  pageUrl: string
  resolveBase: string
}

export const PAGE_BASE = 'https://huggingface.co/datasets/nvidia/simready-assets/tree/main/'
export const RESOLVE_BASE = 'https://huggingface.co/datasets/nvidia/simready-assets/resolve/main/'
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

/** Reject malformed or unsafe indexes instead of exposing partial results. */
export function parseSimreadyIndex(value: unknown): SimreadyRow[] {
  if (
    !record(value) ||
    value.version !== 1 ||
    value.license !== SIMREADY_LICENSE ||
    value.attribution !== SIMREADY_ATTRIBUTION ||
    value.pageBase !== PAGE_BASE ||
    value.resolveBase !== RESOLVE_BASE ||
    !record(value.translations) ||
    !Array.isArray(value.categories) ||
    !Array.isArray(value.assets) ||
    value.categories.length === 0 ||
    value.categories.length > 100 ||
    !value.assets.length ||
    value.assets.length > 100_000
  )
    throw Error('Invalid SimReady index')
  const translations: Record<string, string> = Object.create(null)
  for (const [key, translation] of Object.entries(value.translations)) {
    if (
      !/^[a-z]{1,40}$/.test(key) ||
      typeof translation !== 'string' ||
      !translation.trim() ||
      translation.length > 80
    )
      throw Error('Invalid SimReady translation')
    translations[key] = translation
  }
  const categories: [string, string][] = []
  const names = new Set<string>()
  for (const item of value.categories) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      typeof item[0] !== 'string' ||
      !/^[a-z][a-z0-9-]{0,39}$/.test(item[0]) ||
      typeof item[1] !== 'string' ||
      !item[1].trim() ||
      item[1].length > 80 ||
      names.has(item[0])
    )
      throw Error('Invalid SimReady category')
    names.add(item[0])
    categories.push([item[0], item[1]])
  }
  const rows: SimreadyRow[] = [],
    slugs = new Set<string>()
  let previous = ''
  for (const item of value.assets) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      !Number.isInteger(item[0]) ||
      item[0] < 0 ||
      item[0] >= categories.length ||
      typeof item[1] !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(item[1])
    )
      throw Error('Invalid SimReady asset')
    const id: string = item[1],
      slug = id.toLowerCase()
    if (slugs.has(slug) || (previous && id <= previous))
      throw Error('Duplicate or unsorted SimReady asset')
    previous = id
    slugs.add(slug)
    const [category, categoryZh] = categories[item[0]]
    const words = id
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[_-]+|\s+/)
      .filter(Boolean)
    const searchable = words.map((word) => word.toLowerCase())
    const chinese = searchable.map((word) => translations[word]).filter(Boolean)
    const isElectricKettle = searchable.includes('electric') && searchable.includes('kettle')
    const titleEn = words.join(' ')
    const isCoffeeCup =
      searchable.includes('coffee') && (searchable.includes('cup') || searchable.includes('mug'))
    const isTeaPot = searchable.includes('tea') && searchable.includes('pot')
    const compounds = [
      ...(isElectricKettle ? ['电水壶', 'electric kettle'] : []),
      ...(isCoffeeCup ? ['咖啡杯', 'coffee cup'] : []),
      ...(isTeaPot ? ['茶壶', 'tea pot'] : []),
    ]
    // Word order in IDs is a taxonomy, not a Chinese sentence. Keep the
    // specific noun and translated keywords, and retain the full English disambiguator.
    const label = compounds[0] ?? chinese[0] ?? categoryZh
    const titleZh = `${label} (${titleEn})`
    const tags = [...new Set([category, categoryZh, ...searchable, ...chinese, ...compounds])]
    const encoded = encodeURIComponent(id)
    rows.push({
      id,
      slug,
      category,
      categoryZh,
      title: { en: titleEn, zh: titleZh },
      tags,
      pageUrl: `${PAGE_BASE}${encoded}`,
      resolveBase: `${RESOLVE_BASE}${encoded}/`,
    })
  }
  return rows
}
