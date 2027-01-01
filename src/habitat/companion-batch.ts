import { splatRigStem } from './splat-rig-name'

/** Match sidecars by basename. Never attach one rig to several point orders. */
export function companionFiles(files: File[]) {
  const models = files.filter((file) => /\.(?:vrm|spz|glb)$/i.test(file.name))
  if (!models.length) throw Error('请选择 SPZ、VRM 或绑骨 GLB。')
  const splats = models.filter((file) => /\.spz$/i.test(file.name))
  const pairs = new Map<File, File>()
  for (const file of files) {
    if (/\.(?:vrm|spz|glb)$/i.test(file.name)) continue
    const stem = splatRigStem(file.name)
    if (stem === undefined) throw Error('不支持的文件：' + file.name)
    const matches = stem
      ? splats.filter((model) => model.name.slice(0, -4).toLowerCase() === stem.toLowerCase())
      : splats
    if (matches.length !== 1 || pairs.has(matches[0]))
      throw Error('无法唯一匹配 ' + file.name + '，请用「模型名.splat-rig.json」分别配对。')
    pairs.set(matches[0], file)
  }
  return models.map((file) => ({ file, sidecar: pairs.get(file) }))
}
