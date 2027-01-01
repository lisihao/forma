import { readWorldResource } from '../composer/world-resources'
import { plugins } from '../plugins/catalog'
import type { CompanionRecord } from './companion-store'
import type { ActorSource, SplatOptions } from './splat-package'

/** File pickers, restored blobs and service results all pass the same decoder
 * and budget checks before they can replace the live actor. */
export async function prepareActor(
  id: string,
  file: File,
  signal: AbortSignal,
  options?: SplatOptions,
): Promise<ActorSource> {
  const asset = plugins.actors.get(id)?.file
  if (!asset) throw Error('此角色不支持本地文件。')
  signal.throwIfAborted()
  const validate = (input: File) =>
    plugins.actors.run(id, (actor, owner) =>
      actor.file!.validate(
        input,
        AbortSignal.any([owner, signal]),
        options?.high ? 1_000_000 : 250_000,
      ),
    )
  if (options?.remote) {
    const { prepareRemote } = await import('./remote-companion')
    signal.throwIfAborted()
    const source = await prepareRemote(options.remote, file, options.rig, () => validate(file))
    if (source.id !== id) throw Error('远程引用与角色类型不符。')
    return source
  }
  if (asset.privateImport && file.name.toLowerCase().endsWith(asset.privateImport.accept)) {
    // File objects are immutable. Snapshot before decode so a later disk
    // change cannot replace a verified rig. Never read the stock asset here.
    if (!file.size || file.size > 128_000_000) throw Error('私有角色文件需在 128 MB 以内。')
    const copy = new File([await file.arrayBuffer()], file.name, { type: file.type })
    signal.throwIfAborted()
    await plugins.actors.run(id, (actor, owner) =>
      actor.file!.privateImport!.validate(copy, AbortSignal.any([owner, signal])),
    )
    signal.throwIfAborted()
    return { id, private: true, file: copy, resource: asset.resource, sizeDelta: 0 }
  }
  if (id === 'splat-gnm') {
    const { splatAsset } = await import('./splat-package')
    signal.throwIfAborted()
    return splatAsset(file, asset.resource, options)
  }
  if (id === 'vrm' && !/\.vrm$/i.test(file.name)) throw Error('本地形象请选择 .vrm 文件。')
  // Snapshot the bytes. A later edit on disk cannot change a validated model.
  const local = new File([await file.arrayBuffer()], file.name, { type: file.type })
  signal.throwIfAborted()
  const [, original] = await Promise.all([validate(local), readWorldResource(asset.resource)])
  return {
    id,
    file: local,
    resource: asset.resource,
    sizeDelta: 4 * (Math.ceil(local.size / 3) - Math.ceil(original.length / 3)),
  }
}

export async function prepareSaved(
  { info, file, rig }: CompanionRecord,
  signal: AbortSignal,
  progress: (text: string) => void,
) {
  signal.throwIfAborted()
  const high = (info.points ?? 0) > 250_000
  if (high) {
    const { desktopBudget } = await import('./splat-panel')
    signal.throwIfAborted()
    if (!desktopBudget()) throw Error('此设备最多载入 25 万点，请在桌面选择这个伴侣。')
    if (!window.confirm('该伴侣超过 25 万点。允许载入最多 100 万点？会增加显存占用和加载时间。'))
      throw Error('未放宽点数限制。仍可从伴侣库选择其他模型。')
  }
  if (info.remote) {
    if (!navigator.onLine) throw Error('当前离线。联网后可以从伴侣库载入此链接。')
    const { downloadCompanion } = await import('./remote-companion')
    const active = AbortSignal.any([signal, AbortSignal.timeout(120000)])
    const data = await downloadCompanion(info.remote, active, progress)
    active.throwIfAborted()
    if (data.id !== info.actor) throw Error('已保存的链接和伴侣格式不匹配。')
    return prepareActor(info.actor, data.file, active, { remote: data.remote, rig: data.rig, high })
  }
  if (!file || file.size !== info.bytes) throw Error('保存的模型文件缺失或不完整。')
  return prepareActor(info.actor, new File([file], info.name, { type: file.type }), signal, {
    rig,
    high,
  })
}

/** Validate serially and publish only after every pair is accepted. Unmounted
 * VRM scenes release their decoded GPU resources before the next decode. */
export async function prepareBatch(files: File[], signal: AbortSignal, high = false) {
  const { companionFiles } = await import('./companion-batch')
  const groups = companionFiles(files)
  const result: { source: ActorSource; grip?: boolean }[] = []
  for (const { file, sidecar } of groups) {
    signal.throwIfAborted()
    const id = /\.(?:vrm|glb)$/i.test(file.name) ? 'vrm' : 'splat-gnm'
    const rig = sidecar
      ? (await (await import('./splat-package')).readSplatFiles([file, sidecar])).rig
      : undefined
    const source = await prepareActor(id, file, signal, { high, rig })
    const grip =
      id === 'splat-gnm'
        ? (await import('../../plugins/actor-splat-gnm/protocol')).supportsSplatGrip(source.splat?.rig)
        : result.length + 1 < groups.length
          ? await (await import('../../plugins/actor-vrm')).releasePreparedVrm(source.file!)
          : undefined
    result.push({ source, grip })
  }
  return result
}
