import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { release } from './rig'

// Bound both network input and the work requested of the loader.
export const MAX_GLB_BYTES = 32 * 1024 * 1024
const limit = 100_000

export function inspectGlb(buffer: ArrayBuffer) {
  if (buffer.byteLength < 24 || buffer.byteLength > MAX_GLB_BYTES) throw Error('GLB 文件大小无效')
  const view = new DataView(buffer)
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== buffer.byteLength
  )
    throw Error('需要完整的 GLB 2.0 文件')
  let offset = 12
  let json: unknown
  let chunks = 0
  let binSize = 0
  while (offset < buffer.byteLength) {
    if (offset + 8 > buffer.byteLength) throw Error('GLB 数据块不完整')
    const size = view.getUint32(offset, true),
      type = view.getUint32(offset + 4, true)
    offset += 8
    if (size % 4 || size > buffer.byteLength - offset) throw Error('GLB 数据块无效')
    if (chunks === 0 && type === 0x4e4f534a && size <= 4 * 1024 * 1024) {
      json = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, offset, size)),
      )
    } else if (chunks === 1 && type === 0x004e4942) binSize = size
    else throw Error('GLB 数据块无效')
    offset += size
    chunks++
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw Error('GLB 文档无效')
  const doc = json as Record<string, any>
  if (doc.asset?.version !== '2.0') throw Error('需要 GLB 2.0 文件')
  for (const key of [
    'buffers',
    'bufferViews',
    'accessors',
    'nodes',
    'meshes',
    'materials',
    'textures',
    'images',
    'scenes',
    'skins',
    'animations',
  ]) {
    if (doc[key] !== undefined && (!Array.isArray(doc[key]) || doc[key].length > 10000))
      throw Error('GLB 内容过大或无效')
  }
  const supported = new Set([
    'VRMC_vrm',
    'VRM',
    'KHR_materials_unlit',
    'KHR_materials_clearcoat',
    'KHR_materials_iridescence',
    'KHR_materials_sheen',
    'KHR_materials_transmission',
    'KHR_materials_volume',
    'KHR_materials_ior',
    'KHR_materials_specular',
    'KHR_materials_emissive_strength',
    'KHR_materials_anisotropy',
    'KHR_materials_dispersion',
    'KHR_texture_transform',
    'KHR_mesh_quantization',
    'EXT_mesh_gpu_instancing',
  ])
  if (
    doc.extensionsRequired !== undefined &&
    (!Array.isArray(doc.extensionsRequired) ||
      doc.extensionsRequired.some((name: unknown) => typeof name !== 'string' || !supported.has(name)))
  )
    throw Error('GLB 使用了不支持的必需扩展')
  for (const item of [...(doc.buffers ?? []), ...(doc.images ?? [])]) {
    if (
      !item ||
      typeof item !== 'object' ||
      (item.uri !== undefined &&
        (typeof item.uri !== 'string' || !/^data:[^,]*;base64,[a-z0-9+/=]*$/i.test(item.uri)))
    )
      throw Error('GLB 资源必须全部内嵌')
  }
  for (const [i, b] of (doc.buffers ?? []).entries()) {
    if (
      !Number.isSafeInteger(b.byteLength) ||
      b.byteLength < 0 ||
      b.byteLength > MAX_GLB_BYTES ||
      (!b.uri && (i !== 0 || b.byteLength > binSize))
    )
      throw Error('GLB 缓冲区无效')
  }
  let totalElements = 0
  for (const a of doc.accessors ?? []) {
    if (
      !a ||
      !Number.isSafeInteger(a.count) ||
      a.count < 0 ||
      a.count > limit ||
      (totalElements += a.count) > 1_000_000
    )
      throw Error('GLB 几何数据过大或无效')
  }
  // Reject cycles and excessive depth before Three traverses the hierarchy.
  const nodes = doc.nodes ?? [],
    state = new Uint8Array(nodes.length),
    parents = new Uint16Array(nodes.length)
  const visit = (i: number, depth: number) => {
    if (!Number.isInteger(i) || i < 0 || i >= nodes.length || depth > 256 || state[i] === 1)
      throw Error('GLB 节点结构无效')
    if (state[i] === 2) return
    state[i] = 1
    const children = nodes[i]?.children ?? []
    if (!Array.isArray(children)) throw Error('GLB 节点结构无效')
    for (const child of children) {
      if (!Number.isInteger(child) || child < 0 || child >= nodes.length || ++parents[child] > 1)
        throw Error('GLB 节点结构无效')
      visit(child, depth + 1)
    }
    state[i] = 2
  }
  for (let i = 0; i < nodes.length; i++) visit(i, 0)
}

export async function loadStaticGlb(buffer: ArrayBuffer) {
  inspectGlb(buffer)
  const manager = new THREE.LoadingManager().setURLModifier((url) => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw Error('GLB 资源必须全部内嵌')
    return url
  })
  const gltf = await new GLTFLoader(manager).parseAsync(buffer, '')
  const scene = gltf.scene
  try {
    scene.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(scene)
    const size = box.getSize(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z)
    if (
      !scene.getObjectByProperty('isMesh', true) ||
      box.isEmpty() ||
      !Number.isFinite(extent) ||
      extent < 1e-8 ||
      extent > 1e8
    )
      throw Error('GLB 没有可展示的有效几何体')
    const root = new THREE.Group()
    const scale = 1.7 / extent
    scene.scale.multiplyScalar(scale)
    scene.position.sub(
      new THREE.Vector3(
        (box.min.x + box.max.x) / 2,
        box.min.y,
        (box.min.z + box.max.z) / 2,
      ).multiplyScalar(scale),
    )
    root.add(scene)
    root.updateMatrixWorld(true)
    const normalized = new THREE.Box3().setFromObject(root)
    return {
      scene: root,
      portraitBounds: () => normalized.clone().applyMatrix4(root.matrixWorld),
      pick: (ray: THREE.Raycaster) => ray.intersectObject(root, true).length > 0,
      dispose: () => {
        release(root)
        for (const other of gltf.scenes) if (other !== scene) release(other)
      },
    }
  } catch (error) {
    for (const other of gltf.scenes) release(other)
    throw error
  }
}
