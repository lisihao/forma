// Anime Pilot by Andrew DiZenzo (MIT). See public/NOTICES.txt.
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import type { ActorAppearance } from '../../src/composer/appearance'
import type { ActorContext, ActorPerformance, ActorTouch } from '../../src/plugins/types'
import { readWorldResource } from '../../src/composer/world-resources'
import { paintPilot } from './look'
import { choreography } from './motion'
import { pilotPistolResource, pilotRequiredResources } from './resources'

type Sheets = Parameters<typeof paintPilot>[1]
export type Pilot = ReturnType<typeof dress>

async function texture(bytes: Uint8Array, mime: 'image/png' | 'image/webp') {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }))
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

export async function loadPilot(
  signal: AbortSignal,
  request?: () => void,
  error?: (message: string) => void,
) {
  const [bytes, ...maps] = await Promise.all(pilotRequiredResources.map(readWorldResource))
  signal.throwIfAborted()
  const files = await Promise.allSettled([
    decodePilot(bytes),
    ...maps.map((map, index) => texture(map, index === 0 ? 'image/webp' : 'image/png')),
  ] as const)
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
  return dress(
    gltf,
    { coat, legs, clear },
    {
      async loadPistol() {
        const bytes = await readWorldResource(pilotPistolResource)
        signal.throwIfAborted()
        const candidate = await decodePilot(bytes)
        if (signal.aborted) {
          release(candidate.scene)
          signal.throwIfAborted()
        }
        const part = candidate.scene.getObjectByName('Pistol')
        if (!(part instanceof THREE.SkinnedMesh)) {
          release(candidate.scene)
          throw Error('角色配件缺少蒙皮')
        }
        try {
          assertCompatiblePistol(gltf.scene, part)
        } catch (error) {
          release(candidate.scene)
          throw error
        }
        const geometry = part.geometry
        part.geometry = new THREE.BufferGeometry()
        release(candidate.scene)
        return geometry
      },
      request,
      error,
    },
  )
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

/** A separately encoded accessory must use the exact same joint palette. */
export function assertCompatiblePistol(model: THREE.Object3D, pistol: THREE.SkinnedMesh) {
  const torso = model.getObjectByName('Torso')
  if (!(torso instanceof THREE.SkinnedMesh)) throw Error('角色缺少绑定骨架')
  const a = torso.skeleton,
    b = pistol.skeleton
  if (
    a.bones.length !== b.bones.length ||
    a.boneInverses.length !== b.boneInverses.length ||
    a.bones.some(
      (bone, i) =>
        bone.name !== b.bones[i]?.name ||
        a.boneInverses[i].elements.some((v, j) => v !== b.boneInverses[i].elements[j]),
    ) ||
    torso.bindMatrix.elements.some((v, i) => v !== pistol.bindMatrix.elements[i])
  )
    throw Error('角色配件的骨架版本不匹配')
}

/** Add the lazy accessory at the same root position with the existing bone palette. */
export function installPistolSlot(model: THREE.Object3D, geometry?: THREE.BufferGeometry) {
  const torso = model.getObjectByName('Torso')
  const slot = model.getObjectByName('Pistol_slot')
  if (!(torso instanceof THREE.SkinnedMesh) || !slot?.parent) throw Error('角色缺少配件挂点')
  const data = geometry ?? new THREE.BufferGeometry()
  if (!geometry) {
    data.setIndex(new THREE.BufferAttribute(new Uint16Array(0), 1))
    for (const [name, size] of [
      ['position', 3],
      ['normal', 3],
      ['uv', 2],
      ['_paint', 4],
      ['skinIndex', 4],
      ['skinWeight', 4],
    ] as const)
      data.setAttribute(
        name,
        new THREE.BufferAttribute(
          name === 'skinIndex' ? new Uint16Array(0) : new Float32Array(0),
          size,
        ),
      )
  }
  const pistol = new THREE.SkinnedMesh(data, new THREE.MeshBasicMaterial())
  pistol.name = 'Pistol'
  pistol.position.copy(slot.position)
  pistol.quaternion.copy(slot.quaternion)
  pistol.scale.copy(slot.scale)
  slot.parent.add(pistol)
  slot.removeFromParent()
  pistol.bind(torso.skeleton, torso.bindMatrix)
  return pistol
}

type Extra = {
  loadPistol(): Promise<THREE.BufferGeometry>
  request?(): void
  error?(message: string): void
}

/** Accept the real GLB and three already-decoded sheets. No DOM required for posing. */
export function dress({ scene: model, animations }: GLTF, textures: Sheets, extra?: Extra) {
  const mixer = new THREE.AnimationMixer(model)
  let disposed = false
  let accessory: 'idle' | 'loading' | 'ready' | 'failed' =
    model.getObjectByName('Pistol') instanceof THREE.SkinnedMesh ? 'ready' : 'idle'
  if (accessory === 'idle') installPistolSlot(model)
  function dispose() {
    if (disposed) return
    disposed = true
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
    function syncView(ctx: ActorContext) {
      const snapshot = ctx.lighting?.()
      look.face.update(ctx.camera, flow.expression(), flow.gaze)
      return look.updateToon(ctx.camera, ctx.renderer?.getDrawingBufferSize(size).y ?? 1080, snapshot)
    }
    return {
      model,
      mesh,
      look,
      prepareMotion: flow.prepareMotion,
      clipDuration: flow.clipDuration,
      setMotion: flow.setMotion,
      motionReport: flow.motionReport,
      eyePosition: flow.eyePosition,
      paint(next?: ActorAppearance) {
        style = look.paint(next)
        if (!style.pistol && accessory === 'failed') accessory = 'idle'
        if (style.pistol && accessory === 'idle' && extra) {
          accessory = 'loading'
          void extra
            .loadPistol()
            .then((geometry) => {
              if (disposed) return geometry.dispose()
              const part = model.getObjectByName('Pistol') as THREE.SkinnedMesh
              const paint = geometry.getAttribute('_paint')
              if (!geometry.index || paint?.itemSize !== 4) {
                geometry.dispose()
                throw Error('角色配件缺少着色数据')
              }
              geometry.setAttribute('color', paint)
              geometry.deleteAttribute('_paint')
              part.geometry.copy(geometry)
              geometry.dispose()
              accessory = 'ready'
              if (style.pistol) extra.request?.()
            })
            .catch((reason: unknown) => {
              if (disposed) return
              accessory = 'failed'
              if (style.pistol)
                extra.error?.(
                  '无法加载角色配件：' + (reason instanceof Error ? reason.message : String(reason)),
                )
            })
        }
      },
      pose(
        seconds: number,
        cue: ActorPerformance | null,
        ctx: ActorContext,
        walking = false,
        touch?: ActorTouch,
      ) {
        const moving = flow.pose(seconds, cue, ctx.root, walking, touch)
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
      fingertip: flow.fingertip,
      diagnostics() {
        return {
          ready: true,
          root: model.getWorldPosition(new THREE.Vector3()).toArray(),
          ...style,
          triangles: look.meshes.reduce((n, m) => n + (m.visible ? triangles(m) : 0), 0),
          residentTriangles: look.meshes.reduce((n, m) => n + triangles(m), 0),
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
