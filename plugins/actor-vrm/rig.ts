import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import { z } from 'zod'
import type { FigureDaylight } from '../../src/spatial/figure-daylight'
import type { ActorPerformance } from '../../src/plugins/types'
import { activePerformance, targetAngles } from '../../src/plugins/actor-pose'
import { expressionAt } from '../../src/plugins/actor-expression'
import { solveGrip, validGrip } from '../../src/plugins/arm-ik'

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

export function hasGrip(vrm: VRM) {
  return (['rightUpperArm', 'rightLowerArm', 'rightHand'] as const).every(
    (name) => !!vrm.humanoid.getNormalizedBoneNode(name),
  )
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
  const rightHand = bone('rightHand')
  const handRest = rightHand?.quaternion.clone()
  const indexBase = bone('rightIndexProximal')
  let palmLocal = new THREE.Vector3()
  if (rightHand && indexBase) {
    rightHand.updateWorldMatrix(true, true)
    palmLocal = rightHand
      .worldToLocal(indexBase.getWorldPosition(new THREE.Vector3()))
      .multiplyScalar(0.5)
  }
  const fingers = (
    [
      'rightThumbMetacarpal',
      'rightThumbProximal',
      'rightThumbDistal',
      ...(['Index', 'Middle', 'Ring', 'Little'] as const).flatMap((name) =>
        (['Proximal', 'Intermediate', 'Distal'] as const).map((part) => `right${name}${part}` as const),
      ),
    ] as const
  )
    .map((name) => bone(name))
    .filter((part): part is THREE.Object3D => !!part)
    .map((part) => ({ part, rest: part.quaternion.clone() }))
  vrm.update(0)
  scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(scene, true)
  const height = bounds.max.y - bounds.min.y
  if (!Number.isFinite(height) || height <= 0) throw Error('角色网格缺少有效尺寸')
  // Reuse the measured rest pose, including hair above the head bone.
  const localBounds = bounds.clone().applyMatrix4(scene.matrixWorld.clone().invert())
  const scale = 1.76 / height
  scene.scale.multiplyScalar(scale)
  scene.position.y -= bounds.min.y * scale
  scene.updateWorldMatrix(true, true)
  const hips = bone('hips')
  const hipsY = hips?.position.y ?? 0
  const upperLeg = bone('rightUpperLeg'),
    lowerLeg = bone('rightLowerLeg'),
    foot = bone('rightFoot')
  const legLength =
    upperLeg && lowerLeg && foot
      ? upperLeg
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(lowerLeg.getWorldPosition(new THREE.Vector3())) +
        lowerLeg
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(foot.getWorldPosition(new THREE.Vector3()))
      : 0
  let start = -Infinity,
    speech = -Infinity,
    previous = 0
  let cue: ActorPerformance | null = null
  const expressions = face?.expressionMap
  const blink = expressions?.blink ? ['blink'] : ['blinkLeft', 'blinkRight']
  const mouth = ['aa', 'oh', 'ih', 'ou'].find((name) => expressions?.[name])
  const jaw = bone('jaw')
  function pose(seconds: number, stride = 0) {
    const t = Math.max(0, seconds - start)
    const progress = Math.min(1, t / 1.65)
    const breath = progress === 1 ? 0 : Math.sin(Math.PI * progress) ** 2
    const eyelids = Math.max(0, 1 - Math.abs(t - 0.58) / 0.112)
    const voice = Math.max(0, seconds - speech)
    const current = activePerformance(cue, seconds)
    const expression = current ? expressionAt(current, seconds) : undefined
    const sample = current?.intent === 'manipulate' ? current.grip?.() : undefined
    const grip = validGrip(sample) ? sample : undefined
    // Lower the hips as the pot lands. The two knee links keep both feet
    // planted without stretching the arm to cover the last few centimetres.
    const crouch =
      grip?.stance && legLength > 0.2
        ? (grip.stance === 'front'
            ? grip.kind === 'handle'
              ? 0.27
              : 0.28
            : THREE.MathUtils.clamp(1.085 - grip.position.y, 0, 0.075)) *
          THREE.MathUtils.clamp(grip.weight, 0, 1)
        : 0
    if (hips) {
      const parentScale = hips.parent?.getWorldScale(new THREE.Vector3()).y ?? 1
      hips.position.y = hipsY - crouch / Math.max(1e-6, Math.abs(parentScale))
    }
    const kneeAngle = Math.acos(THREE.MathUtils.clamp(1 - crouch / Math.max(legLength, 0.01), -1, 1))
    const open = current
      ? expression!.jawOpen
      : voice < 0.91
        ? Math.sin((Math.PI * voice) / 0.91) * (0.14 + 0.84 * Math.sin(voice * 19) ** 2)
        : 0
    const angles =
      current &&
      (current.intent === 'look' || current.intent === 'point' || current.intent === 'manipulate')
        ? targetAngles(scene, current.target, head?.getWorldPosition(new THREE.Vector3()))
        : undefined
    if (spine)
      spine.rotation.x =
        -0.021 * breath +
        (grip?.stance === 'front' ? (grip.kind === 'handle' ? 0.35 : 0.7) : 0.14) *
          THREE.MathUtils.clamp(grip?.weight ?? 0, 0, 1)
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
    if (rightHand && handRest) rightHand.quaternion.copy(handRest)
    for (const { part, rest } of fingers) part.quaternion.copy(rest)
    if (grip && pointingArm && pointingForearm && rightHand) {
      scene.updateWorldMatrix(true, true)
      const pole = new THREE.Vector3(-0.45, -1, -0.45).applyQuaternion(
        scene.getWorldQuaternion(new THREE.Quaternion()),
      )
      solveGrip(pointingArm, pointingForearm, rightHand, palmLocal, grip, pole)
      const closure =
        THREE.MathUtils.clamp(grip.closure, 0, 1) * THREE.MathUtils.clamp(grip.weight, 0, 1)
      for (const { part, rest } of fingers)
        part.quaternion
          .copy(rest)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), closure * 0.85))
    }
    for (const [side, sign] of [
      ['right', -1],
      ['left', 1],
    ] as const) {
      const leg = bone(`${side}UpperLeg`),
        knee = bone(`${side}LowerLeg`)
      const swing = Math.sin(seconds * 9) * sign * stride
      const ankle = bone(`${side}Foot`)
      if (leg) leg.rotation.x = -kneeAngle + swing * 0.27
      if (knee) knee.rotation.x = 2 * kneeAngle + Math.max(0, -swing) * 0.38
      if (ankle) ankle.rotation.x = -kneeAngle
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
    canManipulate: hasGrip(vrm),
    shoulder: () => pointingArm?.getWorldPosition(new THREE.Vector3()),
    head: () => humanoid.getRawBoneNode('head')!.getWorldPosition(new THREE.Vector3()),
    portraitBounds: () => localBounds.clone().applyMatrix4(scene.matrixWorld),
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
      feet: (['leftFoot', 'rightFoot'] as const).map((name) =>
        bone(name)?.getWorldPosition(new THREE.Vector3()).toArray(),
      ),
      grip:
        rightHand && pointingForearm
          ? {
              palm: rightHand.localToWorld(palmLocal.clone()).toArray(),
              wrist: rightHand.getWorldPosition(new THREE.Vector3()).toArray(),
              elbow: pointingForearm.getWorldPosition(new THREE.Vector3()).toArray(),
            }
          : undefined,
    }),
    dispose: () => release(scene),
  }
}
