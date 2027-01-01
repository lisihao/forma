import { assets, assetEntry } from '../assets-hub/store'
import { decodeSimready } from '../assets-hub/simready-widget'
import { GPU_WIDGET, prefix, storeModel, validateModel } from './models'
import { digest } from './contract'

// The World IR keeps a pinned static model only. No job metadata, request, note or provider secrets.
export async function importResult(
  result: { sha256: string; bytes: number; data: string },
  simulated: boolean,
  signal: AbortSignal,
) {
  const sha256 = digest.parse(result.sha256),
    uri = prefix + sha256 + '@1'
  const pin = { source: uri, sha256, bytes: result.bytes }
  const bytes = await validateModel(
    Uint8Array.from(atob(result.data), (ch) => ch.charCodeAt(0)),
    pin,
  )
  signal.throwIfAborted()
  const decoded = await decodeSimready(bytes)
  const size = decoded.extent
    .clone()
    .multiplyScalar(0.34 / Math.max(...decoded.extent.toArray()))
    .toArray()
  decoded.dispose()
  const entry = assetEntry.parse({
    uri,
    type: 'object',
    size,
    title: {
      zh: (simulated ? '节点样件' : '三维作品') + ' · ' + sha256.slice(0, 6),
      en: 'Studio object ' + sha256.slice(0, 6),
    },
    description: { zh: '通过完整性与三维几何检查的本机模型。', en: 'Verified static GLB.' },
    tags: ['GLB', '三维', 'GPU'],
    license: '由作者确认使用范围',
    attribution: simulated ? 'Forma · 本机协议演示' : 'Forma · GPU Worker',
    capabilities: { states: [], actions: ['inspect'], click: '检视模型' },
    widget: { type: GPU_WIDGET, config: pin },
  })
  signal.throwIfAborted()
  await storeModel(bytes, pin)
  signal.throwIfAborted()
  await assets.provider(uri).register!(entry)
  return { entry }
}
