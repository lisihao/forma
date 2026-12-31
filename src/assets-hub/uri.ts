import { z } from 'zod'

export const SIMREADY_WIDGET = 'simready-glb'

// Asset identity is independent of the store that currently serves its namespace.
export const assetUri = z
  .string()
  .regex(
    /^asset:\/\/[a-z][a-z0-9-]{0,39}\/[a-z0-9][a-z0-9_-]{0,79}@[1-9]\d{0,7}$/,
    '资产需使用带版本的 asset://来源/名称@版本',
  )

export function assetIdentity(input: string) {
  const [namespace, versioned] = assetUri.parse(input).slice('asset://'.length).split('/')
  const [name, revision] = versioned.split('@')
  return { namespace, name, version: Number(revision) }
}

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

// Only the archive and inspector use this compact view. Running widgets still
// receive the exact verified bytes through the normal S0 codec, even on file://.
export function separateModels(spec: unknown, includeDrafts = false) {
  const models: Record<string, string> = {}
  if (!object(spec) || !Array.isArray(spec.widgets)) return models
  for (const widget of spec.widgets) {
    if (widget.type !== 'forge' || (!widget.asset && !includeDrafts)) continue
    const design = widget.config?.design
    if (typeof design !== 'string' || !design.startsWith('v1.')) continue
    const uri = widget.asset ?? 'asset://embedded/' + widget.id + '@1'
    if (models[uri] && models[uri] !== design) throw Error('同一资产版本对应了不同的几何')
    models[uri] = design
    widget.config.design = uri
  }
  return models
}

export function restoreModels(spec: unknown, models: Record<string, string>) {
  if (!object(spec) || !Array.isArray(spec.widgets)) return
  for (const widget of spec.widgets) {
    if (!object(widget) || widget.type !== 'forge' || !object(widget.config)) continue
    const key = widget.config.design
    if (typeof key !== 'string' || !key.startsWith('asset://')) continue
    if (!Object.hasOwn(models, key) || key !== (widget.asset ?? 'asset://embedded/' + widget.id + '@1'))
      throw Error('没有此版本的已核验几何，请从资产库装入 ' + key)
    widget.config.design = models[key]
  }
}
