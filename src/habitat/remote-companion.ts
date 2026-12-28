import { checkedUrl, fetchPublic, publicBytes, remoteFile, type RemoteEntry } from './remote-assets'
import type { RemoteActor } from './splat-package'
import { splatRigStem } from './splat-rig-name'

export type RemoteReference = { url: string; rigUrl?: string; via?: string[] }
const marker = '<script type="application/json" id="forma-remote-companion">null</script>'
const policy = 'connect-src blob: data:'
const schema = 'forma.remote-companion.v1'
const maxRig = 32 * 1024 * 1024
const parent = (url: string) => new URL('.', url).href

/** Only an explicitly opted-in, full player can accept new public addresses.
 * Ordinary players stay disconnected, shared references keep their origin list. */
export function enablePublicImports(runtime: string) {
  if (
    !runtime.includes('id="forma-splat-companion"') ||
    !runtime.includes(marker) ||
    !runtime.includes(policy + ';') ||
    !runtime.includes('</head>')
  )
    throw Error('需要支持公开链接的 3DGS 播放器。')
  return runtime
    .replace(policy + ';', policy + ' https: http:;')
    .replace('</head>', '<meta name="forma-public-imports" content="1"></head>')
}

/** Only an explicitly supplied public URL or a file in the same repository
 * directory can become a dependency. Never follow instructions in model JSON. */
export function companionLinks(
  entry: RemoteEntry,
  siblings: readonly RemoteEntry[] = [],
  rigUrl?: string,
  previous?: RemoteReference,
): RemoteReference {
  const dir = parent(entry.url)
  const adjacent = siblings.filter((f) => parent(f.url) === dir)
  const models = adjacent.filter((f) => f.kind === 'spz')
  const modelStem = (f: RemoteEntry) => f.path.split('/').at(-1)!.slice(0, -4).toLowerCase()
  if (entry.kind === 'rig') {
    const stem = splatRigStem(entry.path)!
    const conventional = new URL(encodeURIComponent((stem || 'companion') + '.spz'), dir).href
    const current = previous && parent(previous.url) === dir ? remoteFile(previous.url) : undefined
    const candidates = stem ? models.filter((f) => modelStem(f) === stem.toLowerCase()) : models
    if (candidates.length === 1) return { url: candidates[0].url, rigUrl: entry.url }
    if (!stem && models.some((f) => f.url === conventional))
      return { url: conventional, rigUrl: entry.url }
    if (
      current?.kind === 'spz' &&
      (!stem || (!siblings.length && modelStem(current) === stem.toLowerCase()))
    )
      return { url: current.url, rigUrl: entry.url }
    if (siblings.length) throw Error('请先选择对应的 .spz，再粘贴配套的 splat-rig.json 链接。')
    return { url: conventional, rigUrl: entry.url }
  }
  if (rigUrl) {
    const partner = remoteFile(rigUrl)
    if (entry.kind !== 'spz' || partner.kind !== 'rig')
      throw Error('请将 .spz 与配套的 splat-rig.json 链接一起提供。')
    return { url: entry.url, rigUrl: partner.url }
  }
  if (entry.kind !== 'spz' || !siblings.length) return { url: entry.url }
  // An exact name wins. Ambiguous stems (including case-only duplicates)
  // must never silently attach a different model's point weights.
  const stem = modelStem(entry)
  const rigs = adjacent.filter((f) => f.kind === 'rig')
  const named = rigs.filter((f) => splatRigStem(f.path)?.toLowerCase() === stem)
  if (named.length) {
    if (named.length === 1 && models.filter((f) => modelStem(f) === stem).length === 1)
      return { url: entry.url, rigUrl: named[0].url }
  } else if (models.length === 1) {
    const generic = rigs.filter((f) => splatRigStem(f.path) === '')
    if (generic.length === 1) return { url: entry.url, rigUrl: generic[0].url }
  }
  return { url: entry.url }
}

function reference(value: unknown) {
  if (!value || typeof value !== 'object' || !('url' in value) || typeof value.url !== 'string')
    throw Error('无效的伴侣远程引用。')
  const model = remoteFile(value.url)
  const rigUrl = 'rigUrl' in value ? value.rigUrl : undefined
  if (model.kind === 'rig' || (rigUrl !== undefined && (typeof rigUrl !== 'string' || !rigUrl)))
    throw Error('无效的伴侣远程引用。')
  return { model, remote: companionLinks(model, [], rigUrl) }
}

export function remoteActorId(model: RemoteEntry) {
  return model.kind === 'vrm' || model.kind === 'glb' ? 'vrm' : 'splat-gnm'
}

// Only the final origin of a successful CDN redirect can join connect-src.
// Signed paths, queries and redirect URLs never enter the reference payload.
function withOrigins(remote: RemoteReference, observed: string[] = []): RemoteReference {
  const initial = [remote.url, remote.rigUrl].map((s) => s && new URL(s).origin)
  const via = [...new Set(observed.filter((s) => !initial.includes(s)))]
  if (via.length > 2 || via.some((s) => checkedUrl(s).origin !== s)) throw Error('无效的远程资源来源。')
  return via.length ? { ...remote, via } : remote
}
function envelope(source: RemoteReference) {
  const { remote } = reference(source)
  const raw = JSON.stringify({ format: schema, ...remote })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  const origins = [
    ...new Set([remote.url, ...(remote.rigUrl ? [remote.rigUrl] : [])].map((s) => new URL(s).origin)),
  ]
  const connect = policy + ' ' + origins.concat(withOrigins(remote, source.via).via ?? []).join(' ')
  return { raw, connect, sizeDelta: new TextEncoder().encode(raw + connect).length - 4 - policy.length }
}

/** Export a reference, never the downloaded File or the rig JSON. The
 * recipient must click to fetch it. No broad network permission is added. */
export function embedRemote(runtime: string, source: RemoteReference) {
  if (runtime.split(marker).length !== 2 || !runtime.includes(policy + ';'))
    throw Error('播放器不支持远程伴侣引用。')
  const { raw, connect } = envelope(source)
  return runtime
    .replace(policy + ';', () => connect + ';')
    .replace(marker, () => marker.replace('>null<', () => '>' + raw + '<'))
}

export function openRemote(payload: string, id: string, csp = ''): RemoteActor {
  if (payload.length > 32000) throw Error('伴侣远程引用过长。')
  const value: unknown = JSON.parse(payload)
  const { model, remote } = reference(value)
  if (
    !value ||
    typeof value !== 'object' ||
    !('format' in value) ||
    value.format !== schema ||
    id !== remoteActorId(model)
  )
    throw Error('远程引用与当前伴侣类型不符。')
  const sources = csp
    .match(/connect-src blob: data: ([^;]+)/)?.[1]
    .trim()
    .split(/\s+/)
  const restored = withOrigins(remote, sources)
  return { id, remote: restored, sizeDelta: envelope(restored).sizeDelta }
}

export async function prepareRemote(
  source: RemoteReference,
  file: File,
  rig: unknown,
  validate: () => Promise<number | void>,
): Promise<RemoteActor> {
  const { model, remote: links } = reference(source)
  const remote = withOrigins(links, source.via)
  if (!file.name.toLowerCase().endsWith('.' + model.kind) || !!remote.rigUrl !== (rig !== undefined))
    throw Error('下载的模型或骨骼与远程引用不符。')
  const id = remoteActorId(model)
  const count = await validate()
  const sizeDelta = envelope(remote).sizeDelta
  if (id === 'vrm') return { id, remote, sizeDelta, file }
  if (!count) throw Error('无法确认远程模型的点数。')
  const parsed =
    rig === undefined
      ? undefined
      : (await import('../../plugins/actor-splat-gnm/protocol')).parseSplatRig(rig, count)
  return { id, remote, sizeDelta, file, splat: { count, rig: parsed } }
}

type Progress = (text: string) => void
async function download(entry: RemoteEntry, signal: AbortSignal, progress: Progress, via: string[]) {
  const { kind, path, url } = entry
  const limit = kind === 'rig' || kind === 'glb' ? maxRig : 128_000_000
  const title = kind === 'rig' ? '骨骼' : '模型'
  progress('正在下载' + title + '…')
  const response = await fetchPublic(url, signal)
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw Error(title + '下载失败（HTTP ' + response.status + '），请检查公开直链及访问权限。')
  }
  const tooLarge = title + '超过下载上限（' + (limit === maxRig ? '32 MiB' : '128 MB') + '）。'
  const bytes = await publicBytes(response, limit, tooLarge, (size, total) => {
    progress(
      title +
        '已下载 ' +
        (size / 1e6).toFixed(2) +
        (total > size ? ' / ' + (total / 1e6).toFixed(2) : '') +
        ' MB',
    )
  })
  signal.throwIfAborted()
  if (response.redirected) via.push(new URL(response.url).origin)
  return new File([bytes], path.split('/').at(-1)!, { type: 'application/octet-stream' })
}

export async function downloadCompanion(
  source: RemoteReference,
  signal: AbortSignal,
  progress: Progress,
) {
  const { model, remote } = reference(source)
  const via: string[] = []
  const file = await download(model, signal, progress, via)
  let rig: unknown
  if (remote.rigUrl) {
    const data = await download(remoteFile(remote.rigUrl), signal, progress, via)
    try {
      rig = JSON.parse(await data.text())
    } catch {
      throw Error('splat-rig.json 不是有效的 JSON。')
    }
  }
  signal.throwIfAborted()
  return { file, rig, id: remoteActorId(model), remote: withOrigins(remote, via) }
}
