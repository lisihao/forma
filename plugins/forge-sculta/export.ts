import { Color } from 'three'
import { readWorldResource } from '../../src/composer/world-resources'
import { createLibrary, schema, withApp, type Config } from './artifact'
import { exportFinishFor } from './finish'
import { checkParts } from './parts'

type Reader = typeof readWorldResource
/** Export verified Sculta GLB without altering the binary geometry or preview pose. */
export async function exportForgeGLB(
  input: Config,
  read: Reader = readWorldResource,
): Promise<ArrayBuffer> {
  const config = schema.parse(input)
  let bytes: Uint8Array | undefined
  const library = createLibrary(read, (verified) => {
    bytes = verified.slice()
  })
  const { asset } = withApp(await library.inspect(config.design), config.app)
  checkParts(
    config.partEdits,
    asset.parts.map((p) => p.name),
  )
  if (!bytes) throw Error('Verified Sculta GLB unavailable')
  if (!config.partEdits?.length && !config.app?.materials.length) return Uint8Array.from(bytes).buffer
  const source = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const jsonLength = source.getUint32(12, true),
    binOffset = 20 + jsonLength
  if (
    source.getUint32(16, true) !== 0x4e4f534a ||
    binOffset + 8 > bytes.length ||
    source.getUint32(binOffset + 4, true) !== 0x004e4942 ||
    binOffset + 8 + source.getUint32(binOffset, true) !== bytes.length
  )
    throw Error('Unsupported Sculta GLB format')
  const doc = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, binOffset)),
  )
  doc.materials ??= []
  for (const part of asset.parts) {
    const edit = config.partEdits?.find((e) => e.part === part.name)
    const binding = config.app?.materials.find((m) => m.part === part.name)
    if (!edit && !binding) continue
    const node = doc.nodes[part.nodeIndex],
      original = doc.meshes[node.mesh]
    if (!original || !Array.isArray(original.primitives)) throw Error('Unsupported Sculta mesh')
    const finish = exportFinishFor(part.name, binding, edit)
    const color = new Color(finish.color)
    const material = {
      name: finish.label,
      pbrMetallicRoughness: {
        baseColorFactor: [color.r, color.g, color.b, 1],
        metallicFactor: finish.metalness,
        roughnessFactor: finish.roughness,
      },
    }
    const materialIndex = doc.materials.push(material) - 1
    const clone = {
      ...original,
      primitives: original.primitives.map((p: object) => ({ ...p, material: materialIndex })),
    }
    node.mesh = doc.meshes.push(clone) - 1
  }
  const json = new TextEncoder().encode(JSON.stringify(doc)),
    padded = (json.length + 3) & ~3
  const total = 20 + padded + (bytes.length - binOffset)
  if (total > 16 * 1024 * 1024) throw Error('Export exceeds GLB size limit')
  const out = new Uint8Array(total)
  const header = new DataView(out.buffer)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, total, true)
  header.setUint32(12, padded, true)
  header.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + padded)
  out.set(json, 20)
  out.set(bytes.subarray(binOffset), 20 + padded)
  return out.buffer
}
