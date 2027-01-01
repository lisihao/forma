import type { ToolAsset } from '../../src/plugins/ai-manifest'
export const protocol = 'depth-interior://'
export const publicRooms: ToolAsset[] = [
  {
    uri: protocol + 'warm-tea-room',
    title: '暖光日式茶室',
    tags: ['茶寮', '榻榻米', '障子', '暖光', 'Japanese tea room'],
  },
  {
    uri: protocol + 'seaside-living',
    title: '现代海景客厅',
    tags: ['会客', '海岸', '浅色', 'living room'],
  },
]
const cache = new Map<string, ToolAsset>()
export const knownRooms = () => [...publicRooms, ...cache.values()]
export function rememberRoom(item: ToolAsset) {
  if (!publicRooms.some((r) => item.uri === r.uri)) cache.set(item.uri, { ...item, private: true })
}
export function searchRooms(q: { style?: string; mood?: string; roomType?: string }) {
  const terms = Object.values(q)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
  return knownRooms().filter((r) =>
    terms.every((term) => [r.title, ...r.tags].join(' ').toLowerCase().includes(term)),
  )
}
