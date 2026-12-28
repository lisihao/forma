import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import { z } from 'zod'
import type { FigureDaylight } from '../../src/spatial/figure-daylight'
import type { ActorPerformance } from '../../src/plugins/types'
import { activePerformance, targetAngles } from '../../src/plugins/actor-pose'
import { expressionAt } from '../../src/plugins/actor-expression'

// A VRM is a single GLB. Never let a model cause a fetch of a sidecar file.
// Reject references before handing bytes to Three (including unused images).
const embedded = z.looseObject({
  uri: z
    .string()
    .regex(/^data:[^,]*;base64,/i)
    .optional(),
})
const documentSchema = z.looseObject({
  extensions: z
    .looseObject({
      VRMC_vrm: z.looseObject({ specVersion: z.literal('1.0') }).optional(),
      VRM: z.looseObject({}).optional(),
    })
    .refine((v) => !!(v.VRMC_vrm || v.VRM)),
  buffers: z.array(embedded).nonempty(),
  images: z.array(embedded).optional(),
})

export function inspectContainer(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  if (
    buffer.byteLength < 24 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== buffer.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a ||
    view.getUint32(12, true) > buffer.byteLength - 20
  )
    throw Error('请选择完整的二进制 VRM 文件')
  const json = new TextDecoder('utf-8', { fatal: true }).decode(
    new Uint8Array(buffer, 20, view.getUint32(12, true)),
  )
  if (!documentSchema.safeParse(JSON.parse(json)).success)
    throw Error('需要包含骨架的 VRM 1.0 或 0.x 文件，模型和图片必须全部内嵌')
}

export async function loadRig(buffer: ArrayBuffer) {
  inspectContainer(buffer)
  const manager = new THREE.LoadingManager().setURLModifier((url) => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw Error('角色文件引用了外部资源')
    return url
  })
  const loader = new GLTFLoader(manager)
  loader.register((parser) => new VRMLoaderPlugin(parser))
  const gltf = await loader.parseAsync(buffer, '')
  const vrm: VRM | undefined = gltf.userData.vrm
  if (
    !vrm?.humanoid.getRawBoneNode('head') ||
    !vrm.humanoid.getRawBoneNode('hips') ||
    !vrm.scene.getObjectByProperty('isMesh', true)
  ) {
    release(gltf.scene)
    throw Error('文件中没有可用的 VRM 角色和人形骨架')
  }
  // Reuse bone palettes across material groups instead of allocating one
  // bone texture per primitive. The expression bindings still own their meshes.
  VRMUtils.combineSkeletons(vrm.scene)
  VRMUtils.rotateVRM0(vrm)
  return vrm
}

// Three releases GPU textures on dispose, but the browser owns decoded bitmaps.
export function release(scene: THREE.Object3D) {
  scene.removeFromParent()
  const images = new Set<ImageBitmap>()
  const record = (v: unknown) => {
    if (
      v instanceof THREE.Texture &&
      typeof ImageBitmap !== 'undefined' &&
      v.image instanceof ImageBitmap
    )
      images.add(v.image)
  }
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      Object.values(mat).forEach(record)
      if (mat instanceof THREE.ShaderMaterial)
        Object.values(mat.uniforms).forEach((u) => record(u.value))
    }
  })
  VRMUtils.deepDispose(scene)
  for (const image of images) image.close()
}

// Diffuse window bounce on PBR surfaces. MToon keeps its own light response
// to the host's sun, fill, hemisphere and weather rather than replacing it.
function windowLight(material: THREE.MeshStandardMaterial, window: FigureDaylight) {
  const original = material.onBeforeCompile.bind(material)
  material.customProgramCacheKey = () => 'forma-vrm-window-1'
  material.onBeforeCompile = (shader, renderer) => {
    original(shader, renderer)
    shader.uniforms.aperture = { value: window.center }
    shader.uniforms.windowRadius = { value: window.radius }
    shader.fragmentShader =
      'uniform vec3 aperture; uniform float windowRadius;\n' +
      shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `
        #include <aomap_fragment>
        vec3 toWindow = aperture - cameraPosition + vViewPosition * mat3(viewMatrix);
        float facing = smoothstep(-0.65, 0.9, dot(normal * mat3(viewMatrix), normalize(toWindow)));
        float r2 = windowRadius * windowRadius;
        float bounce = r2 / (r2 + dot(toWindow, toWindow));
        reflectedLight.indirectDiffuse *= vec3(.78, .73, .67) + vec3(.74, .94, 1.16) * facing * bounce * 2.0;
      `,
      )
  }
}

export function animateRig(vrm: VRM, window: FigureDaylight) {
  const { scene, humanoid, expressionManager: face } = vrm
  const materials = new Set<THREE.Material>()
  const meshes: THREE.Mesh[] = []
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return
    mesh.castShadow = mesh.receiveShadow = true
    meshes.push(mesh)
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (materials.has(mat)) continue
      materials.add(mat)
      if (mat instanceof THREE.MeshStandardMaterial) windowLight(mat, window)
    }
  })
  const bone = humanoid.getNormalizedBoneNode.bind(humanoid)
  // Normalized axes work for both VRM generations and authored joint rotations.
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1
    bone(`${side}UpperArm`)?.rotation.set(-0.09, -0.08 * sign, -1.41 * sign)
    bone(`${side}LowerArm`)?.rotation.set(0, -0.5 * sign, -0.25 * sign)
    bone(`${side}Hand`)?.rotation.set(0, 0, -0.1 * sign)
  }
  const spine = bone('chest') ?? bone('spine')
  const head = bone('head')
  const pointingArm = bone('rightUpperArm')
  const pointingForearm = bone('rightLowerArm')
  const armRest = pointingArm?.rotation.clone()
  const forearmRest = pointingForearm?.rotation.clone()
  vrm.update(0)
  scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(scene, true)
  const height = bounds.max.y - bounds.min.y
  if (!Number.isFinite(height) || height <= 0) throw Error('角色网格缺少有效尺寸')
  const scale = 1.76 / height
  scene.scale.multiplyScalar(scale)
  scene.position.y -= bounds.min.y * scale
  let start = -Infinity,
    speech = -Infinity,
    previous = 0
  let cue: ActorPerformance | null = null
  const expressions = face?.expressionMap
  const blink = expressions?.blink ? ['blink'] : ['blinkLeft', 'blinkRight']
  const mouth = ['aa', 'oh', 'ih', 'ou'].find((name) => expressions?.[name])
  const jaw = bone('jaw')
  function pose(seconds: number) {
    const t = Math.max(0, seconds - start)
    const progress = Math.min(1, t / 1.65)
    const breath = progress === 1 ? 0 : Math.sin(Math.PI * progress) ** 2
    const eyelids = Math.max(0, 1 - Math.abs(t - 0.58) / 0.112)
    const voice = Math.max(0, seconds - speech)
    const current = activePerformance(cue, seconds)
    const expression = current ? expressionAt(current, seconds) : undefined
    const open = current
      ? expression!.jawOpen
      : voice < 0.91
        ? Math.sin((Math.PI * voice) / 0.91) * (0.14 + 0.84 * Math.sin(voice * 19) ** 2)
        : 0
    const angles =
      current && (current.intent === 'look' || current.intent === 'point')
        ? targetAngles(scene, current.target, head?.getWorldPosition(new THREE.Vector3()))
        : undefined
    if (spine) spine.rotation.x = -0.021 * breath
    head?.rotation.set(
      0.035 + 0.018 * breath + open * 0.05 + (angles?.pitch ?? 0) * (expression?.weight ?? 0),
      -0.052 + (angles?.yaw ?? 0) * (expression?.weight ?? 0),
      0.024,
    )
    if (pointingArm && armRest) {
      pointingArm.rotation.copy(armRest)
      if (current?.intent === 'point' && angles) {
        pointingArm.rotation.x = THREE.MathUtils.lerp(
          armRest.x,
          -1.1 + angles.pitch,
          expression!.weight,
        )
        pointingArm.rotation.y = THREE.MathUtils.lerp(armRest.y, angles.yaw * 0.5, expression!.weight)
        pointingArm.rotation.z = THREE.MathUtils.lerp(armRest.z, 0.3, expression!.weight)
      }
    }
    if (pointingForearm && forearmRest) {
      pointingForearm.rotation.copy(forearmRest)
      if (current?.intent === 'point' && angles)
        pointingForearm.rotation.set(
          THREE.MathUtils.lerp(forearmRest.x, -0.25, expression!.weight),
          THREE.MathUtils.lerp(forearmRest.y, 0, expression!.weight),
          THREE.MathUtils.lerp(forearmRest.z, 0.15, expression!.weight),
        )
    }
    const mood = current?.mood ?? 'neutral'
    for (const key of ['happy', 'sad', 'angry', 'surprised'] as const)
      if (expressions?.[key])
        face!.setValue(
          key,
          (mood === 'happy' && key === 'happy') ||
            (mood === 'concerned' && key === 'sad') ||
            (mood === 'focused' && key === 'angry') ||
            (mood === 'surprised' && key === 'surprised')
            ? (expression?.weight ?? 0) * 0.7
            : 0,
        )
    for (const key of blink)
      if (expressions?.[key]) face!.setValue(key, expression ? expression.eyeBlink : eyelids)
    if (mouth) face!.setValue(mouth, open)
    else if (jaw) jaw.rotation.x = open * 0.22
    vrm.update(previous ? THREE.MathUtils.clamp(seconds - previous, 0, 1 / 20) : 0)
    previous = seconds
    scene.updateMatrixWorld(true)
  }
  return {
    scene,
    begin(seconds: number) {
      start = seconds
      pose(seconds)
    },
    speak(seconds: number) {
      speech = start = seconds
    },
    perform(next: ActorPerformance | null) {
      cue = next
      // Clear the previous legacy speech channel when a cue takes ownership.
      speech = -Infinity
    },
    tick: pose,
    head: () => humanoid.getRawBoneNode('head')!.getWorldPosition(new THREE.Vector3()),
    pick: (ray: THREE.Raycaster) => ray.intersectObjects(meshes, false).length > 0,
    diagnostics: () => ({
      ready: true,
      name: vrm.meta.metaVersion === '1' ? vrm.meta.name : vrm.meta.title,
      vrm: vrm.meta.metaVersion,
      meshes: meshes.length,
      bones: Object.keys(humanoid.humanBones).length,
      blink: face?.getValue(blink[0]) ?? null,
      mouth: mouth ? face?.getValue(mouth) : null,
      breath: spine?.rotation.x ?? 0,
    }),
    dispose: () => release(scene),
  }
}
