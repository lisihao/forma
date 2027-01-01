import { inspectSpz, parseSplatRig, type SplatRig } from '../../plugins/actor-splat-gnm/protocol'
import type { RemoteReference } from './remote-companion'
import { splatRigStem } from './splat-rig-name'

export const splatId = 'splat-gnm'
export type SplatOptions = {
  rig?: unknown
  high?: boolean
  signal?: AbortSignal
  remote?: RemoteReference
}
export type SplatAsset = { count: number; rig?: SplatRig }
export type LocalActor = {
  id: string
  private?: true
  remote?: never
  resource: string
  file: File
  sizeDelta: number
  splat?: SplatAsset
}
/** A remote model never has a resource override. Its File only lives in the
 * current session. Reopened references stay unmounted until explicitly loaded. */
export type RemoteActor = {
  id: string
  private?: never
  remote: RemoteReference
  sizeDelta: number
  file?: File
  splat?: SplatAsset
}
export type ActorSource = LocalActor | RemoteActor
export type SelectActor = (id: string, file?: File | null, options?: SplatOptions) => Promise<void>
const marker = '<script type="application/json" id="forma-splat-companion">null</script>'
const maxRig = 32 * 1024 * 1024

/** File names and service settings are not part of a companion. Whitelist the
 * rig again before encoding, including after a portable player is reopened. */
function json(data: unknown) {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
}
export async function splatAsset(
  file: File,
  resource: string,
  options: SplatOptions = {},
): Promise<LocalActor> {
  if (!/\.spz$/i.test(file.name) || file.size > 128_000_000)
    throw Error('请选择 128 MB 以内的 .spz 文件。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const count = await inspectSpz(bytes, options.high ? 1_000_000 : 250_000)
  const rig = options.rig === undefined ? undefined : parseSplatRig(options.rig, count)
  const extra = new TextEncoder().encode(json({ spz: '', rig })).length
  if (extra > maxRig) throw Error('骨骼文件超过 32 MiB，请精简分区权重。')
  return {
    id: splatId,
    resource,
    file: new File([bytes], file.name, { type: 'application/octet-stream' }),
    sizeDelta: 4 * Math.ceil(file.size / 3) + extra - 4,
    splat: { count, rig },
  }
}
export async function readSplatFiles(files: File[]) {
  const model = files.filter((f) => /\.spz$/i.test(f.name))
  const rigs = files.filter((f) => splatRigStem(f.name) !== undefined)
  if (model.length !== 1 || rigs.length > 1 || model.length + rigs.length !== files.length)
    throw Error('请选择一份 .spz，可同时选择一个 splat-rig.json 或 模型名.splat-rig.json。')
  if (rigs[0]?.size > maxRig) throw Error('骨骼文件不能超过 32 MiB。')
  let rig: unknown
  if (rigs[0]) {
    try {
      rig = JSON.parse(await rigs[0].text())
    } catch {
      throw Error('splat-rig.json 不是有效的 JSON。')
    }
  }
  return { file: model[0], rig }
}
export async function embedSplat(runtime: string, asset: LocalActor) {
  if (asset.remote) throw Error('远程伴侣只能导出链接。')
  if (!asset.splat || runtime.split(marker).length !== 2) throw Error('需要支持 3DGS 的离线播放器。')
  const bytes = new Uint8Array(await asset.file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
  const payload = json({ spz: btoa(binary), rig: asset.splat.rig })
  return runtime.replace(marker, () => marker.replace('>null<', () => '>' + payload + '<'))
}
export async function openSplat(payload: string, resource: string, high = false) {
  if (payload.length > 210_000_000) throw Error('3DGS 伴侣包过大。')
  const value: unknown = JSON.parse(payload)
  if (
    !value ||
    typeof value !== 'object' ||
    !('spz' in value) ||
    typeof value.spz !== 'string' ||
    value.spz.length > 170_666_668
  )
    throw Error('3DGS 伴侣包无效。')
  const bytes = Uint8Array.from(atob(value.spz), (b) => b.charCodeAt(0))
  return splatAsset(new File([bytes], 'companion.spz'), resource, {
    high,
    rig: 'rig' in value ? value.rig : undefined,
  })
}
