// Anime Pilot by Andrew DiZenzo (MIT). See public/NOTICES.txt.
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import type { ActorAppearance } from '../../src/composer/appearance'
import type { ActorContext, ActorPerformance } from '../../src/plugins/types'
import { readWorldResource } from '../../src/composer/world-resources'
import { paintPilot } from './look'
import { choreography } from './motion'
import { pilotResources } from './resources'

type Sheets = Parameters<typeof paintPilot>[1]
export type Pilot = ReturnType<typeof dress>

async function texture(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/png' }))
  try {
    return await new THREE.TextureLoader().loadAsync(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function decodePilot(bytes: Uint8Array) {
  const manager = new THREE.LoadingManager()
  // The baked container is self-contained. Never follow a URI from a modified archive.
  manager.setURLModifier(() => {
    throw Error('角色 GLB 含有外部资源')
  })
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  return loader.parseAsync(bytes.slice().buffer, '')
}

export async function loadPilot(signal: AbortSignal) {
  const [bytes, ...maps] = await Promise.all(pilotResources.map(readWorldResource))
  signal.throwIfAborted()
  const files = await Promise.allSettled([decodePilot(bytes), ...maps.map(texture)] as const)
  const failed = files.find((f) => f.status === 'rejected')
  if (failed || signal.aborted) {
    for (const file of files) {
      if (file.status !== 'fulfilled') continue
      if (file.value instanceof THREE.Texture) file.value.dispose()
      else release(file.value.scene)
    }
    if (failed) throw failed.reason
    signal.throwIfAborted()
  }
  const [gltf, coat, legs, clear] = files.map((f) => {
    if (f.status === 'rejected') throw f.reason
    return f.value
  }) as [GLTF, THREE.Texture, THREE.Texture, THREE.Texture]
  return dress(gltf, { coat, legs, clear })
}

function release(model: THREE.Object3D, textures?: Sheets) {
  const owned = new Set<{ dispose(): void }>(Object.values(textures ?? {}))
  model.removeFromParent()
  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    owned.add(obj.geometry)
    if (obj instanceof THREE.SkinnedMesh) owned.add(obj.skeleton)
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) owned.add(mat)
  })
  for (const resource of owned) resource.dispose()
  model.clear()
}

/** Accept the real GLB and three already-decoded sheets. No DOM required for posing. */
export function dress({ scene: model, animations }: GLTF, textures: Sheets) {
  const mixer = new THREE.AnimationMixer(model)
  function dispose() {
    mixer.stopAllAction()
    mixer.uncacheRoot(model)
    release(model, textures)
  }
  try {
    for (const name of ['Torso', 'Legs', 'Coat', 'Face', 'Hair', 'Pistol']) {
      const part = model.getObjectByName(name)
      if (
        !(part instanceof THREE.SkinnedMesh) ||
        !part.geometry.index ||
        part.geometry.getAttribute('_paint')?.itemSize !== 4
      )
        throw Error('角色缺少蒙皮或着色数据 ' + name)
      // _PAINT is intentionally not COLOR_0. Hair packs a signed strand
      // coordinate and integer profile offsets outside glTF's colour range.
      part.geometry.setAttribute('color', part.geometry.getAttribute('_paint'))
      part.geometry.deleteAttribute('_paint')
    }
    const look = paintPilot(model, textures)
    const flow = choreography(model, mixer, animations)
    let style = look.paint()
    const size = new THREE.Vector2()
    const mesh = model.getObjectByName('Torso') as THREE.SkinnedMesh
    const triangles = (m: THREE.Mesh) => m.geometry.index!.count / 3
    // Keep the visible-model metric comparable across looks. 'submitted'
    // counts only visible meshes, including their ink passes.
    const total = look.meshes.reduce((n, m) => n + triangles(m), 0)
    function syncView(ctx: ActorContext) {
      const snapshot = ctx.lighting?.()
      look.face.update(ctx.camera, flow.expression(), flow.gaze)
      return look.updateToon(ctx.camera, ctx.renderer?.getDrawingBufferSize(size).y ?? 1080, snapshot)
    }
    return {
      model,
      mesh,
      look,
      eyePosition: flow.eyePosition,
      paint(next?: ActorAppearance) {
        style = look.paint(next)
      },
      pose(seconds: number, cue: ActorPerformance | null, ctx: ActorContext) {
        const moving = flow.pose(seconds, cue, ctx.root)
        syncView(ctx)
        return moving
      },
      syncView,
      pick(ray: THREE.Raycaster) {
        return look.meshes.some((m) => {
          if (!m.visible) return false
          if (m instanceof THREE.SkinnedMesh) m.computeBoundingSphere()
          return ray.intersectObject(m, false).length > 0
        })
      },
      diagnostics() {
        return {
          ready: true,
          root: model.getWorldPosition(new THREE.Vector3()).toArray(),
          ...style,
          triangles: look.meshes.reduce((n, m) => n + (m.visible ? triangles(m) : 0), 0),
          residentTriangles: total,
          bones: mesh.skeleton.bones.length,
          submitted: look.meshes.reduce((n, m) => n + (m.visible ? triangles(m) * 2 : 0), 0),
          ...flow.diagnostics(),
          lighting: look.lighting(),
        }
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}
