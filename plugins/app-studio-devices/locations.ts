export const destinations = {
  studio: { title: '本机住宅工作室', host: '本机', path: '/habitat.html#seaside-residence' },
  architecture: {
    title: '海景别墅设计参考',
    host: 'www.archdaily.com',
    path: '/search/projects?text=seaside%20villa',
  },
  museum: { title: '现代建筑参考', host: 'en.wikipedia.org', path: '/wiki/Modern_architecture' },
} as const
export type Destination = keyof typeof destinations
export function destination(key: Destination, local: string) {
  const { host, path } = destinations[key]
  return new URL(path, key === 'studio' ? local : 'https://' + host)
}
