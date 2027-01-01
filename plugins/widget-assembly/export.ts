import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import {
  assemblySchema,
  compileAssembly,
  type AssemblyConfig,
  type AssemblyPiece,
} from '../../src/composer/assembly'
import { isCustomerViewer } from '../../src/composer/customer-delivery'
import type { WidgetState } from '../../src/plugins/types'
import { mountAssembly } from './render'

// GLTFExporter must composite roughness maps through a canvas. Matsynth uses
// RG DataTextures, so convert those to RGBA canvas images without changing the
// live material or its owned texture leases.
function canvasTexture(source: THREE.Texture) {
  if (!(source instanceof THREE.DataTexture)) return source
  const image = source.image as { data: Uint8Array; width: number; height: number }
  const count = image.width * image.height
  const channels = image.data.length / count
  if (![2, 3, 4].includes(channels)) throw Error('无法导出此材质纹理。')
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) throw Error('无法准备材质纹理。')
  const pixels = context.createImageData(image.width, image.height)
  for (let i = 0; i < count; i++) {
    pixels.data[i * 4] = image.data[i * channels]
    pixels.data[i * 4 + 1] = image.data[i * channels + 1]
    pixels.data[i * 4 + 2] = channels >= 3 ? image.data[i * channels + 2] : 255
    pixels.data[i * 4 + 3] = channels === 4 ? image.data[i * channels + 3] : 255
  }
  context.putImageData(pixels, 0, 0)
  const copy: THREE.Texture = source.clone()
  copy.source = new THREE.TextureSource(canvas)
  copy.format = THREE.RGBAFormat
  copy.needsUpdate = true
  return copy
}

/** Export the currently built pieces using the same mount, geometry and materials as the widget.
 * Coordinates retain the assembly's position, yaw and scale relative to the desk origin. */
export async function exportAssemblyGLB(
  input: AssemblyConfig,
  identity: { id: string; title: string },
): Promise<ArrayBuffer> {
  if (isCustomerViewer()) throw Error('客户查看版不能导出模型。')
  const config = assemblySchema.parse(input)
  const compiled = compileAssembly(config)
  if (compiled.steps.some((step) => step.pieces.some((p) => p.interior)))
    throw Error('GLB 无法保存可编辑的多视差窗景，请使用完整 HTML 或先取消窗景。')
  const root = new THREE.Group()
  root.name = identity.title
  root.userData = { formaId: identity.id, kind: 'assembly', progress: compiled.progress }
  root.position.set(config.position[0], 0, config.position[1])
  root.rotation.y = THREE.MathUtils.degToRad(config.angle)
  root.scale.setScalar(config.scale)
  const abort = new AbortController()
  const instances: ReturnType<typeof mountAssembly>[] = []
  const copies: THREE.Material[] = []
  const textures = new Map<THREE.Texture, THREE.Texture>()
  try {
    for (const step of compiled.steps.slice(0, compiled.progress)) {
      const stepGroup = new THREE.Group()
      stepGroup.name = step.title
      stepGroup.userData = { formaStepId: step.id, title: step.title }
      root.add(stepGroup)
      const groups = new Map<string, AssemblyPiece[]>()
      for (const piece of step.pieces) {
        const name = piece.component ?? ''
        const rows = groups.get(name) ?? []
        rows.push(piece)
        groups.set(name, rows)
      }
      for (const [component, pieces] of groups) {
        const holder = new THREE.Group()
        const declaration = config.design.components?.find((row) => row.id === component)
        holder.name = declaration?.title ?? step.title + '构件'
        holder.userData = component
          ? {
              formaComponentId: identity.id + '--' + component,
              localId: component,
              title: declaration?.title ?? component,
            }
          : { formaStepId: step.id }
        stepGroup.add(holder)
        for (let start = 0; start < pieces.length; start += 512) {
          const subset = pieces
            .slice(start, start + 512)
            .map(({ component: _component, ...piece }) => piece)
          const part = assemblySchema.parse({
            scale: 1,
            design: { parameters: [], steps: [{ id: 'part', title: 'Part', pieces: subset }] },
          })
          const instance = mountAssembly({
            root: holder,
            desk: { x: 0, top: 0, z: 0 },
            id: identity.id,
            title: identity.title,
            signal: abort.signal,
            request() {},
            dispatch() {},
          })
          instances.push(instance)
          instance.update({ config: part, view: {} } as WidgetState<typeof part>)
        }
      }
    }
    // Freeze each detached material before asynchronous GLB encoding.
    root.traverse((node) => {
      // The widget scales local lights to desk-space independently of its
      // geometry transform. glTF light range/intensity do not inherit scale.
      if (node instanceof THREE.PointLight) {
        node.intensity *= config.scale * config.scale
        node.distance *= config.scale
      }
      if (!(node instanceof THREE.Mesh)) return
      const clone = (material: THREE.Material) => {
        const copy = material.clone()
        copies.push(copy)
        if (copy instanceof THREE.MeshStandardMaterial) {
          for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap'] as const) {
            const map = copy[slot]
            if (!map) continue
            let next = textures.get(map)
            if (!next) {
              next = canvasTexture(map)
              if (next !== map) textures.set(map, next)
            }
            copy[slot] = next
          }
          // Matsynth's RG texture holds height in R and roughness in G. The
          // converted B channel is white, so sharing it as metalness preserves
          // the scalar metalness while avoiding duplicate merged images.
          if (
            material instanceof THREE.MeshStandardMaterial &&
            !material.metalnessMap &&
            material.roughnessMap instanceof THREE.DataTexture &&
            material.roughnessMap.format === THREE.RGFormat
          )
            copy.metalnessMap = copy.roughnessMap
        }
        return copy
      }
      node.material = Array.isArray(node.material) ? node.material.map(clone) : clone(node.material)
    })
    const result = await new GLTFExporter().parseAsync(root, {
      binary: true,
      onlyVisible: true,
      trs: true,
    })
    if (!(result instanceof ArrayBuffer)) throw Error('无法生成 GLB 文件。')
    return result
  } finally {
    for (const instance of instances) instance.dispose()
    abort.abort()
    for (const material of copies) material.dispose()
    for (const texture of textures.values()) texture.dispose()
  }
}
