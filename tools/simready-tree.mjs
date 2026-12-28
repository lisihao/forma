import { spawnSync } from 'node:child_process'

// Native fetch reads proxy configuration at process startup. Only CLI entry
// points opt in, before issuing any requests. Respect explicit Node settings.
export function useCliProxy() {
  if (
    !(process.env.HTTPS_PROXY || process.env.https_proxy) ||
    process.env.NODE_USE_ENV_PROXY !== undefined ||
    !process.allowedNodeEnvironmentFlags.has('--use-env-proxy') ||
    process.execArgv.some((arg) => arg.endsWith('use-env-proxy'))
  )
    return
  const child = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
  })
  if (child.error) throw child.error
  process.exit(child.status ?? 1)
}

/** Only list the dataset root or the descendants of one known directory. */
export async function simreadyTree(id) {
  if (id !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id))
    throw Error('Invalid SimReady directory')
  const root = 'https://huggingface.co/api/datasets/nvidia/simready-assets/tree/main'
  const endpoint = id ? root + '/' + id : root
  let next = endpoint + (id ? '?recursive=true&limit=1000' : '?limit=1000')
  const pages = new Set(),
    paths = new Set(),
    entries = []
  while (next) {
    const url = new URL(next)
    const params = url.searchParams
    if (
      url.origin + url.pathname !== endpoint ||
      url.username ||
      url.password ||
      url.hash ||
      [...params.keys()].some(
        (key) =>
          !['limit', 'cursor', 'expand', 'recursive'].includes(key) || params.getAll(key).length !== 1,
      ) ||
      params.get('limit') !== '1000' ||
      (params.has('expand') && params.get('expand') !== 'false') ||
      (params.get('recursive') ?? 'false') !== String(!!id) ||
      (pages.size && !params.get('cursor')) ||
      pages.has(url.href) ||
      pages.size >= 100
    )
      throw Error('Unsafe or repeated SimReady pagination URL')
    pages.add(url.href)
    const response = await fetch(url, {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw Error(`SimReady tree HTTP ${response.status}: ${endpoint}`)
    const page = await response.json()
    if (!Array.isArray(page) || !page.length || page.length > 1000) throw Error('Invalid SimReady page')
    const link = response.headers.get('link') ?? ''
    const links = [...link.matchAll(/<([^>]+)>\s*;\s*rel="next"/g)]
    if (links.length > 1 || (link.includes('rel="next"') && !links.length))
      throw Error('Invalid SimReady next link')
    next = links[0]?.[1]
    if ((next && page.length !== 1000) || (!next && page.length === 1000))
      throw Error('Incomplete SimReady pagination')
    for (const entry of page) {
      if (
        !entry ||
        !['file', 'directory'].includes(entry.type) ||
        typeof entry.path !== 'string' ||
        paths.has(entry.path) ||
        (id ? !entry.path.startsWith(id + '/') : entry.path.includes('/'))
      )
        throw Error('Invalid or duplicate SimReady tree entry')
      paths.add(entry.path)
      entries.push(entry)
    }
  }
  return { entries, pages: pages.size }
}
