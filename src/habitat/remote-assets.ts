import { splatRigStem } from './splat-rig-name'

export type RemoteKind = 'spz' | 'sog' | 'ply' | 'splat' | 'rad' | 'vrm' | 'glb' | 'rig'
export type RemoteEntry = { url: string; path: string; kind: RemoteKind }

const noFiles = '未发现受支持的公开 3DGS/3D 格式，请提供 .spz/.ply/.sog/.vrm/.glb 或 splat-rig.json'
const networkHelp = '请检查网络和 CORS 设置，使用允许跨域的托管直链或本地拖入 .spz 文件。'
const maxPages = 20
const maxEntries = 20000

export function checkedUrl(input: string): URL {
  if (input.length > 4096 || /[\u0000-\u001f]/.test(input)) throw Error('公开地址过长或含无效字符。')
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('请输入有效的公开 HTTP(S) 地址。')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('仅支持不含用户名和密码的公开 HTTP(S) 地址。')
  }
  // Public references reappear in HTML and in a narrowly scoped connect-src.
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/i.test(url.hostname)) throw Error('公开地址域名无效。')
  for (const [key, value] of url.searchParams)
    if (!(['download', 'raw'].includes(key) && ['1', 'true', ''].includes(value)))
      throw new Error('请移除查询参数中的签名或密钥，使用公开的文件直链。')
  if (/^(?:www\.)?(?:github\.com|huggingface\.co)$/.test(url.hostname)) url.search = ''
  url.hash = ''
  return url
}

function parts(url: URL): string[] {
  try {
    return url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  } catch {
    throw new Error('地址路径编码无效。')
  }
}
function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}
function validPath(path: string): boolean {
  return (
    path.length > 0 &&
    path
      .split('/')
      .every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'))
  )
}
export function classifyRemotePath(path: string): RemoteKind | undefined {
  if (!validPath(path)) return undefined
  const name = path.split('/').pop()?.toLowerCase() ?? ''
  if (splatRigStem(name) !== undefined) return 'rig'
  const ext = name.match(/\.(spz|sog|ply|splat|rad|vrm|glb)$/)?.[1]
  return ext as RemoteKind | undefined
}
function entry(url: string, path: string): RemoteEntry | undefined {
  const kind = classifyRemotePath(path)
  return kind ? { url, path, kind } : undefined
}

export function remoteFile(input: string): RemoteEntry {
  const url = checkedUrl(input)
  const p = parts(url)
  const host = url.hostname.toLowerCase()
  let path = p.join('/')
  if (host === 'github.com' || host === 'www.github.com') {
    if (p.length < 5 || !['blob', 'raw'].includes(p[2])) throw new Error(noFiles)
    path = p.slice(4).join('/')
    url.hostname = 'raw.githubusercontent.com'
    url.pathname = '/' + p.slice(0, 2).concat(p.slice(3)).map(encodeURIComponent).join('/')
  } else if (host === 'raw.githubusercontent.com') {
    if (p.length < 4) throw new Error(noFiles)
    path = p.slice(3).join('/')
  } else if (host === 'huggingface.co' || host === 'www.huggingface.co') {
    const offset = p[0] === 'datasets' || p[0] === 'spaces' ? 1 : 0
    if (p.length > offset + 2 && !['blob', 'resolve', 'tree'].includes(p[offset + 2]))
      p.splice(offset + 2, 0, 'resolve', 'main')
    if (p.length < offset + 5 || !['blob', 'resolve'].includes(p[offset + 2])) throw new Error(noFiles)
    path = p.slice(offset + 4).join('/')
    p[offset + 2] = 'resolve'
    url.hostname = 'huggingface.co'
    url.pathname = '/' + p.map(encodeURIComponent).join('/')
  }
  const result = entry(url.toString(), path)
  if (!result) throw new Error(noFiles)
  return result
}

export async function fetchPublic(url: string, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted()
  try {
    return await fetch(url, {
      signal,
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
  } catch {
    signal.throwIfAborted()
    throw Error('公开资源请求失败。' + networkHelp)
  }
}

// Do not trust Content-Length alone. This also bounds a streamed or transparently
// decompressed response before creating a File or parsing a repository tree.
export async function publicBytes(
  response: Response,
  max: number,
  overflow: string,
  progress?: (size: number, total: number) => void,
) {
  const total = Number(response.headers.get('content-length'))
  if (!response.body) throw Error('下载内容为空。')
  const reader = response.body.getReader(),
    parts: BlobPart[] = []
  let bytes = 0,
    last = 0
  try {
    if (total > max) throw Error(overflow)
    for (;;) {
      const { value, done } = await reader.read().catch((e) => {
        if (e instanceof TypeError) throw Error('下载中断。' + networkHelp)
        throw e
      })
      if (done) break
      bytes += value.byteLength
      if (bytes > max) throw Error(overflow)
      parts.push(value)
      if (bytes - last > 256 * 1024 || bytes === total) {
        progress?.(bytes, total)
        last = bytes
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (!bytes) throw Error('下载内容为空。')
  return new Blob(parts)
}
async function request(url: string, signal: AbortSignal) {
  const response = await fetchPublic(url, signal)
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw Error(`公开资源请求失败（HTTP ${response.status}），请检查仓库权限或 API 限额。`)
  }
  return response
}
async function json(response: Response): Promise<unknown> {
  const data = await publicBytes(response, 12 * 1024 * 1024, '公开目录过大，请使用文件直链。')
  try {
    return JSON.parse(await data.text())
  } catch {
    throw Error('公开仓库返回了无效的目录数据。')
  }
}
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
function requireFiles(files: RemoteEntry[]): RemoteEntry[] {
  if (!files.length) throw new Error(noFiles)
  return files
}

async function github(p: string[], signal: AbortSignal): Promise<RemoteEntry[]> {
  const [owner, repo] = p
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo.replace(/\.git$/i, ''))}`
  let sha: unknown
  let subpath = ''
  if (p.length === 2) {
    const metadata = record(await json(await request(base, signal)))
    if (typeof metadata?.default_branch !== 'string' || !metadata.default_branch)
      throw Error('仓库没有可用的默认分支。')
    sha = record(
      await json(
        await request(base + '/commits/' + encodeURIComponent(metadata.default_branch), signal),
      ),
    )?.sha
  } else if (p[2] === 'tree' && p[3]) {
    if (/^[a-f0-9]{40}$/i.test(p[3])) {
      sha = p[3]
      subpath = p.slice(4).join('/')
    } else {
      // Resolve heads first. A tag or unrelated branch with a common prefix
      // must not shadow the full branch name in tree/feature/x/directory.
      const prefix = p[3].split('/')[0]
      const refs = await json(
        await request(base + '/git/matching-refs/heads/' + encodeURIComponent(prefix), signal),
      )
      if (!Array.isArray(refs) || refs.length > maxEntries) throw Error('GitHub 分支列表无效或过大。')
      const tail = 'refs/heads/' + p.slice(3).join('/')
      const match = refs
        .map(record)
        .find(
          (r) =>
            typeof r?.ref === 'string' &&
            r.ref.startsWith('refs/heads/') &&
            (tail === r.ref || tail.startsWith(r.ref + '/')),
        )
      if (!match || typeof match.ref !== 'string')
        throw Error('未找到 GitHub 分支，请检查链接或使用文件直链。')
      sha = record(match.object)?.sha
      subpath = tail.slice(match.ref.length + 1)
    }
  }
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha)) throw Error('仓库返回了无效的提交信息。')
  const data = record(
    await json(await request(`${base}/git/trees/${encodeURIComponent(sha)}?recursive=1`, signal)),
  )
  if (data?.truncated === true)
    throw new Error('GitHub 目录结果已截断，请选择更小的仓库或使用文件直链。')
  if (!Array.isArray(data?.tree)) throw new Error('公开仓库返回了无效的目录数据。')
  if (data.tree.length > maxEntries) throw new Error('仓库目录超过扫描上限，请使用文件直链。')
  const files: RemoteEntry[] = []
  for (const item of data.tree) {
    const node = record(item)
    if (node?.type !== 'blob' || typeof node.path !== 'string') continue
    if (subpath && !node.path.startsWith(subpath + '/')) continue
    const result = entry(
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo.replace(/\.git$/i, ''))}/${encodeURIComponent(sha)}/${encodePath(node.path)}`,
      node.path,
    )
    if (result) files.push(result)
  }
  return requireFiles(files)
}

async function huggingFace(p: string[], signal: AbortSignal): Promise<RemoteEntry[]> {
  const offset = p[0] === 'datasets' || p[0] === 'spaces' ? 1 : 0
  const tree = p.slice(offset + 2)
  if (tree.length && (tree[0] !== 'tree' || !tree[1]))
    throw Error('请提供 Hugging Face 仓库、目录或文件直链。')
  const revision = encodeURIComponent(tree[1] ?? 'main')
  const dir = tree.slice(2).join('/')
  if (dir && !validPath(dir)) throw Error('Hugging Face 目录路径无效。')
  const type = offset ? p[0] : 'models'
  const [owner, repo] = p.slice(offset)
  const repoPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const basePath = `/api/${type}/${repoPath}/tree/${revision}` + (dir ? '/' + encodePath(dir) : '')
  let next: string | undefined = `https://huggingface.co${basePath}?recursive=true&limit=1000`
  const files: RemoteEntry[] = []
  let count = 0
  for (let page = 0; next; page++) {
    if (page >= maxPages) throw new Error('仓库目录超过扫描页数上限，请使用文件直链。')
    const response = await request(next, signal)
    const data = await json(response)
    if (!Array.isArray(data)) throw new Error('公开仓库返回了无效的目录数据。')
    count += data.length
    if (count > maxEntries) throw new Error('仓库目录超过扫描上限，请使用文件直链。')
    for (const item of data) {
      const node = record(item)
      if (
        node?.type !== 'file' ||
        typeof node.path !== 'string' ||
        (dir && !node.path.startsWith(dir + '/'))
      )
        continue
      const prefix = offset ? `${type}/` : ''
      const result = entry(
        `https://huggingface.co/${prefix}${repoPath}/resolve/${revision}/${encodePath(node.path)}`,
        node.path,
      )
      if (result) files.push(result)
    }
    const link = response.headers.get('link')
    const target = link
      ?.split(',')
      .map((part) => part.trim())
      .find((part) => /;\s*rel="?next"?/i.test(part))
      ?.match(/^<([^>]+)>/)?.[1]
    next = undefined
    if (target) {
      const candidate = new URL(target, response.url || `https://huggingface.co${basePath}`)
      if (
        candidate.origin !== 'https://huggingface.co' ||
        candidate.pathname !== basePath ||
        candidate.username ||
        candidate.password ||
        [...candidate.searchParams.keys()].some(
          (key) => !['cursor', 'recursive', 'limit'].includes(key),
        )
      )
        throw new Error('仓库分页地址无效。')
      next = candidate.toString()
    }
  }
  return requireFiles(files)
}

export async function discoverRemoteAssets(
  input: string,
  signal: AbortSignal,
): Promise<{ repository: boolean; files: RemoteEntry[] }> {
  signal.throwIfAborted()
  const url = checkedUrl(input)
  const p = parts(url)
  const host = url.hostname.toLowerCase()
  if (
    (host === 'github.com' || host === 'www.github.com') &&
    p.length >= 2 &&
    (p.length === 2 || p[2] === 'tree')
  ) {
    return { repository: true, files: await github(p, signal) }
  }
  const offset = p[0] === 'datasets' || p[0] === 'spaces' ? 1 : 0
  if (
    (host === 'huggingface.co' || host === 'www.huggingface.co') &&
    (p.length === offset + 2 || p[offset + 2] === 'tree')
  ) {
    return { repository: true, files: await huggingFace(p, signal) }
  }
  return { repository: false, files: [remoteFile(input)] }
}
