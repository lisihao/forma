import * as THREE from 'three'
import type {
  ActorContext,
  ActorInstance,
  ActorLighting,
  ActorPerformance,
} from '../../src/plugins/types'
import { readWorldResource } from '../../src/composer/world-resources'
import { activePerformance, targetAngles } from '../../src/plugins/actor-pose'
import { expressionAt } from '../../src/plugins/actor-expression'
import { gripStep, solveGrip, validGrip } from '../../src/plugins/arm-ik'
import { inspectSpz, parseSplatRig, supportsSplatGrip, type BoneName, type SplatRig } from './protocol'
import { inspectSplatFile, splatKind, sparkFileType } from './formats'
type Spark = typeof import('@sparkjsdev/spark')
type Skin = InstanceType<Spark['SplatSkinning']>
type Mesh = InstanceType<Spark['SplatMesh']>
type Renderer = InstanceType<Spark['SparkRenderer']>

/** Spark 2.5 multiplies the encoded RGB by recolor *before* its pow(2.2)
 * linearization. Apply the inverse transfer once, never to the previous tint. */
export function splatRecolor(light: ActorLighting, out = new THREE.Color()) {
  if (light.portrait) return out.setRGB(1, 1, 1)
  const [r, g, b] = light.irradiance
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const clear = THREE.MathUtils.clamp(light.weather * (1 - light.rain), 0, 1)
  const level = 0.525 + 0.315 * THREE.MathUtils.smoothstep(luminance, 0.2, 3.55) + 0.065 * clear
  const tint = THREE.MathUtils.clamp(
    (0.4 * (r - b)) / Math.max(0.01, r + b) - 0.055 * (1 - clear),
    -0.095,
    0.11,
  )
  // Undo only a lift. Boosting an already dark resolve clips the packed RGB.
  const k = level / Math.max(1, light.gain * light.exposureFactor)
  return out.setRGB((k * (1 + tint)) ** (1 / 2.2), k ** (1 / 2.2), (k * (1 - tint)) ** (1 / 2.2))
}

/** A coarse volume for the existing sun shadow map. Hiding the mesh or the
 * material would also remove it from Three's shadow pass. */
export function splatShadowProxy(bounds: THREE.Box3) {
  const size = bounds.getSize(new THREE.Vector3())
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 12, 8),
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }),
  )
  mesh.name = 'splat-shadow-proxy'
  mesh.castShadow = true
  mesh.receiveShadow = false
  bounds.getCenter(mesh.position)
  const floor = Math.max(size.x, size.y, size.z) * 0.025
  mesh.scale.set(
    Math.max(floor, size.x * 0.39),
    Math.max(floor, size.y * 0.49),
    Math.max(floor, size.z * 0.4),
  )
  return mesh
}

/** The support is separate from the actor bounds used by the portrait camera.
 * Its origin is the actor's ground plane and its top meets the measured scan. */
export function splatPedestal(bounds: THREE.Box3, request: () => void) {
  const height = bounds.min.y
  if (
    bounds.isEmpty() ||
    ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite) ||
    height <= 0.18
  )
    return undefined
  const size = bounds.getSize(new THREE.Vector3())
  const radius = THREE.MathUtils.clamp(Math.max(size.x, size.z) * 0.32, 0.08, 0.65)
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, height, 32),
    new THREE.MeshStandardMaterial({ color: 0x302a25, roughness: 0.94, metalness: 0.02 }),
  )
  mesh.name = 'splat-pedestal'
  mesh.position.set((bounds.min.x + bounds.max.x) / 2, height / 2, (bounds.min.z + bounds.max.z) / 2)
  mesh.castShadow = true
  mesh.receiveShadow = true
  let disposed = false
  return {
    mesh,
    state: () => ({ height, visible: mesh.visible }),
    setVisible(visible: boolean) {
      if (disposed || mesh.visible === visible) return
      mesh.visible = visible
      request()
    },
    dispose() {
      if (disposed) return
      disposed = true
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    },
  }
}
// Pass.js gives every FullScreenQuad one shared geometry, including the
// Habitat exposure pass. Only release a private Spark copy on the last lease.
let quadLease: { users: number; original: THREE.BufferGeometry } | undefined
function acquireQuad(spark: Spark) {
  const quad = spark.SplatAccumulator.fullScreenQuad as unknown as { _mesh: THREE.Mesh }
  if (!quadLease) {
    quadLease = { users: 0, original: quad._mesh.geometry }
    quad._mesh.geometry = quadLease.original.clone()
  }
  quadLease.users++
  return () => {
    if (!quadLease || --quadLease.users) return
    quad._mesh.geometry.dispose()
    quad._mesh.geometry = quadLease.original
    quadLease = undefined
    spark.SplatAccumulator.emptyTexture.dispose()
    ;(spark.SparkRenderer as unknown as { emptyOrdering: THREE.Texture }).emptyOrdering.dispose()
  }
}
export function mount(ctx: ActorContext, resource: string, load: () => Promise<Spark>): ActorInstance {
  let releaseQuad: (() => void) | undefined
  let mesh: Mesh | undefined,
    renderer: Renderer | undefined,
    skin: Skin | undefined,
    sparkLib: Spark | undefined
  let disposed = false,
    cue: ActorPerformance | null = null,
    count = 0,
    rig: SplatRig | undefined
  let state = 'loading',
    error: string | undefined
  let expressionBase: Uint32Array | undefined,
    offsets: Float32Array | undefined,
    touched: Uint8Array | undefined
  let palmLocal: THREE.Vector3 | undefined
  let portraitLocal: THREE.Box3 | undefined
  let proxy: ReturnType<typeof splatShadowProxy> | undefined
  let support: ReturnType<typeof splatPedestal>
  let light: ActorLighting | undefined
  let gripReady = false
  const tint = new THREE.Color()
  function syncLighting() {
    if (!mesh || !ctx.lighting || gone()) return false
    light = ctx.lighting()
    splatRecolor(light, tint)
    if (mesh.recolor.equals(tint)) return false
    mesh.recolor.copy(tint)
    return true
  }
  const gone = () => disposed || ctx.signal.aborted
  const pivot = new THREE.Group(),
    bones = new Map<BoneName, THREE.Object3D>()
  const shadowPosition = new THREE.Vector3()
  const shadowRotation = new THREE.Quaternion()
  ctx.root.add(pivot)
  const local = (name: BoneName) => rig?.bones.find((b) => b.name === name)
  function setupRig(spark: Spark, target: Mesh, data: SplatRig) {
    const s = new spark.SplatSkinning({
      mesh: target,
      numSplats: count,
      numBones: data.bones.length + 1,
    })
    skin = s
    const q = new THREE.Quaternion(),
      zero = new THREE.Vector3()
    s.setRestQuatPos(0, q, zero)
    const slots = new Uint8Array(count),
      indices = new Uint8Array(count * 4),
      weights = new Float32Array(count * 4),
      sums = new Float32Array(count)
    data.bones.forEach((bone, b) => {
      const node = new THREE.Object3D()
      node.name = bone.name
      bones.set(bone.name, node)
      s.setRestQuatPos(b + 1, q, zero)
      for (const [first, length, weight] of bone.weights)
        if (weight > 0)
          for (let i = first; i < first + length; i++) {
            const slot = slots[i]++
            indices[i * 4 + slot] = b + 1
            weights[i * 4 + slot] = weight
            sums[i] += weight
          }
    })
    // Identity influence retains the unassigned fraction. Spark allows four influences.
    const ix = new THREE.Vector4(),
      ws = new THREE.Vector4()
    for (let i = 0; i < count; i++) {
      const n = slots[i],
        sum = sums[i],
        values = [0, 0, 0, 0],
        ids = [0, 0, 0, 0]
      for (let j = 0; j < n; j++) {
        ids[j] = indices[i * 4 + j]
        values[j] = weights[i * 4 + j] / (n === 4 ? sum : Math.max(1, sum))
      }
      if (n < 4 && sum < 1) values[n] = 1 - sum
      if (!n) values[0] = 1
      ix.set(ids[0], ids[1], ids[2], ids[3])
      ws.set(values[0], values[1], values[2], values[3])
      s.setSplatBones(i, ix, ws)
    }
    const parent: Partial<Record<BoneName, BoneName>> = {
      head: 'torso',
      rightUpperArm: 'torso',
      rightForearm: 'rightUpperArm',
      rightHand: 'rightForearm',
    }
    for (const b of data.bones) {
      const node = bones.get(b.name)!,
        ancestor = parent[b.name] && bones.get(parent[b.name]!)
      const pp = ancestor && local(parent[b.name]!)?.pivot
      node.position.fromArray(b.pivot)
      if (pp) node.position.sub(new THREE.Vector3().fromArray(pp))
      ;(ancestor || pivot).add(node)
    }
    if (data.palm && local('rightHand'))
      palmLocal = new THREE.Vector3()
        .fromArray(data.palm)
        .sub(new THREE.Vector3().fromArray(local('rightHand')!.pivot))
    if (data.expressions && Object.values(data.expressions).some((e) => typeof e === 'object')) {
      if (!target.packedSplats?.packedArray) throw Error('面部位移需要 SPZ 点数据')
      expressionBase = target.packedSplats.packedArray.slice()
      offsets = new Float32Array(count * 3)
      touched = new Uint8Array(count)
    }
    target.skinning = s
    target.updateGenerator()
    s.updateBones()
  }
  function release() {
    support?.dispose()
    support = undefined
    if (proxy) {
      proxy.removeFromParent()
      proxy.geometry.dispose()
      proxy.material.dispose()
      proxy = undefined
    }
    gripReady = false
    light = undefined
    // Spark 2.5's dispose() omits the generator material, quad geometry,
    // and its accumulator's edit texture. Dispose those GPU objects explicitly.
    if (sparkLib && mesh) {
      if (mesh.generator)
        sparkLib.SplatAccumulator.generatorProgram.get(mesh.generator)?.prepareMaterial().dispose()
      if (mesh.covGenerator)
        sparkLib.SplatAccumulator.generatorProgram.get(mesh.covGenerator)?.prepareMaterial().dispose()
      mesh.context.lodIndices.value.dispose()
    }
    if (renderer) {
      const accumulators = new Set([renderer.display, renderer.current, ...renderer.accumulators])
      for (const accumulator of accumulators) {
        const internal = accumulator as unknown as {
          splatEditsSdfTexture: { sdfTexture: THREE.Texture }
        }
        internal.splatEditsSdfTexture.sdfTexture.dispose()
      }
    }
    skin?.skinTexture.dispose()
    skin?.boneTexture.dispose()
    skin = undefined
    mesh?.removeFromParent()
    mesh?.dispose()
    mesh = undefined
    renderer?.removeFromParent()
    renderer?.dispose()
    renderer = undefined
    releaseQuad?.()
    releaseQuad = undefined
    pivot.removeFromParent()
    bones.clear()
    expressionBase = undefined
    offsets = undefined
    touched = undefined
    palmLocal = undefined
    portraitLocal = undefined
  }
  async function open() {
    let nextMesh: Mesh | undefined, nextRenderer: Renderer | undefined
    try {
      if (!ctx.renderer) throw Error('Splat 角色需要宿主 WebGL2 renderer')
      if (ctx.file && ctx.file.size > 128_000_000) throw Error('SPZ 文件超过 128MB')
      const bytes = ctx.file
        ? new Uint8Array(await ctx.file.arrayBuffer())
        : new Uint8Array(await readWorldResource(resource))
      count = ctx.file
        ? await inspectSplatFile(ctx.file, ctx.splatLimit, ctx.signal)
        : await inspectSpz(bytes, ctx.splatLimit)
      if (ctx.splatRig !== undefined) rig = parseSplatRig(ctx.splatRig, count)
      if (gone()) return
      const spark = await load()
      sparkLib = spark
      if (gone()) return
      nextMesh = new spark.SplatMesh({
        fileBytes: bytes,
        fileType: ctx.file ? sparkFileType(spark, splatKind(ctx.file.name)) : spark.SplatFileType.SPZ,
        fileName: ctx.file?.name,
        maxSplats: count,
        nonLod: true,
        raycastable: true,
      })
      await nextMesh.initialized
      if (gone()) {
        nextMesh.dispose()
        return
      }
      if (nextMesh.splats?.getNumSplats() !== count) throw Error('Splat 解码点数不一致')
      const bounds = nextMesh.getBoundingBox(true)
      const values = [...bounds.min.toArray(), ...bounds.max.toArray()]
      if (
        !bounds.isEmpty() &&
        values.every(Number.isFinite) &&
        bounds.getSize(new THREE.Vector3()).lengthSq() > 0
      )
        portraitLocal = bounds
      releaseQuad = acquireQuad(spark)
      nextRenderer = new spark.SparkRenderer({
        renderer: ctx.renderer,
        preBlurAmount: 0.3,
        minAlpha: 1 / 255,
        // Our bounded, non-paged SPZ never requires another LoD worker.
        enableLod: false,
        onDirty: () => {
          if (!gone()) ctx.request()
        },
      })
      mesh = nextMesh
      renderer = nextRenderer
      if (rig) setupRig(spark, mesh, rig)
      gripReady = supportsSplatGrip(rig)
      pivot.add(mesh)
      if (portraitLocal) {
        proxy = splatShadowProxy(portraitLocal)
        pivot.add(proxy)
        support = splatPedestal(portraitLocal, () => ctx.request({ shadow: true }))
        if (support) pivot.add(support.mesh)
      }
      ctx.root.add(renderer)
      syncLighting()
      state = 'ready'
      ctx.ready?.()
      ctx.request({ animate: 1.6, shadow: true })
    } catch (e) {
      if (nextMesh && mesh !== nextMesh) nextMesh.dispose()
      if (nextRenderer && renderer !== nextRenderer) nextRenderer.dispose()
      release()
      if (!gone()) {
        state = 'error'
        error = e instanceof Error ? e.message : String(e)
        ctx.error('无法加载 Splat 角色。' + error)
      }
    }
  }
  void open()
  const worldPos = (name: BoneName) => bones.get(name)?.getWorldPosition(new THREE.Vector3())
  function tick(seconds: number) {
    if (!mesh || gone()) return
    pivot.position.set(0, 0, 0)
    pivot.rotation.set(0, 0, 0)
    for (const node of bones.values()) node.quaternion.identity()
    const active = activePerformance(cue, seconds)
    const face = active ? expressionAt(active, seconds) : undefined
    const sample = active?.intent === 'manipulate' ? active.grip?.() : undefined
    const grip = validGrip(sample) ? sample : undefined
    const target = active?.target?.()
    const weight = grip?.weight ?? face?.weight ?? 0
    const torso = bones.get('torso'),
      head = bones.get('head')
    const breath = Math.sin(seconds * 2)
    pivot.scale.setScalar(torso ? 1 : 1 + breath * 0.006)
    const eye = worldPos('head') ?? pivot.localToWorld(new THREE.Vector3(0, 1.5, 0))
    const angles = targetAngles(ctx.root, () => target, eye)
    if (grip?.stance) {
      const to = ctx.root.worldToLocal(grip.position.clone())
      pivot.rotation.y = Math.atan2(to.x, to.z) * weight
    } else if (angles) {
      pivot.rotation.y = angles.yaw * (head ? 0.25 : 0.4) * weight
      if (!head) pivot.rotation.x = angles.pitch * 0.18 * weight
    }
    if (torso) {
      const lean = grip?.stance === 'front' ? (grip.kind === 'carry' ? 0.52 : 0.32) : 0.1
      torso.rotation.x = breath * 0.012 + (grip ? lean * weight : 0)
    }
    const upper = bones.get('rightUpperArm'),
      fore = bones.get('rightForearm'),
      hand = bones.get('rightHand')
    if (grip && upper && fore && hand && palmLocal) {
      pivot.updateWorldMatrix(true, true)
      const shoulder = upper.getWorldPosition(new THREE.Vector3()),
        elbow = fore.getWorldPosition(new THREE.Vector3()),
        wrist = hand.getWorldPosition(new THREE.Vector3())
      const reach = shoulder.distanceTo(elbow) + elbow.distanceTo(wrist)
      const step = gripStep(
        ctx.root.getWorldPosition(new THREE.Vector3()),
        shoulder,
        grip,
        Math.max(0.2, reach * 0.94 - palmLocal.length()),
      )
      const rootRotation = ctx.root.getWorldQuaternion(new THREE.Quaternion()).invert()
      pivot.position.copy(step.applyQuaternion(rootRotation))
      pivot.updateWorldMatrix(true, true)
      const pole = new THREE.Vector3(-0.45, -1, -0.45).applyQuaternion(
        pivot.getWorldQuaternion(new THREE.Quaternion()),
      )
      solveGrip(upper, fore, hand, palmLocal, grip, pole)
    }
    // A reaching step and its return change the caster, including a cancelled
    // grip. Sub-centimetre breathing alone does not dirty the sun map.
    if (proxy && (!shadowPosition.equals(pivot.position) || !shadowRotation.equals(pivot.quaternion))) {
      shadowPosition.copy(pivot.position)
      shadowRotation.copy(pivot.quaternion)
      if (!light?.portrait) ctx.request({ shadow: true })
    }
    if (head && target) {
      const direction = targetAngles(
        head.parent!,
        () => target,
        head.getWorldPosition(new THREE.Vector3()),
      )
      if (direction) head.rotation.set(direction.pitch * weight, direction.yaw * weight, 0, 'YXZ')
    }
    if (expressionBase && offsets && touched && rig?.expressions && mesh.packedSplats?.packedArray) {
      const packed = mesh.packedSplats,
        array = packed.packedArray
      offsets.fill(0)
      touched.fill(0)
      const coefficients = face
      for (const [name, expression] of Object.entries(rig.expressions)) {
        if (typeof expression === 'number') continue
        const amount =
          expression.strength *
          (coefficients?.[name as 'jawOpen' | 'eyeBlink' | 'mouthSmile' | 'browInnerUp'] ?? 0)
        for (const [first, length, weight] of expression.weights)
          for (let i = first; i < first + length; i++) {
            touched[i] = 1
            for (let k = 0; k < 3; k++) offsets[i * 3 + k] += expression.delta[k] * weight * amount
          }
      }
      for (let i = 0; i < count; i++)
        if (touched[i]) {
          array!.set(expressionBase.subarray(i * 4, i * 4 + 4), i * 4)
          const splat = packed.getSplat(i)
          splat.center.add(new THREE.Vector3(offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2]))
          packed.setSplat(i, splat.center, splat.scales, splat.quaternion, splat.opacity, splat.color)
        }
      packed.needsUpdate = true
      mesh.needsUpdate = true
    }
    pivot.updateWorldMatrix(true, true)
    if (skin && rig) {
      const pq = pivot.getWorldQuaternion(new THREE.Quaternion()).invert(),
        inv = pivot.matrixWorld.clone().invert()
      rig.bones.forEach((b, i) => {
        const node = bones.get(b.name)!,
          q = pq.clone().multiply(node.getWorldQuaternion(new THREE.Quaternion()))
        const pos = node
          .getWorldPosition(new THREE.Vector3())
          .applyMatrix4(inv)
          .sub(new THREE.Vector3().fromArray(b.pivot).applyQuaternion(q))
        skin!.setBoneQuatPos(i + 1, q, pos)
      })
      skin.updateBones()
    }
  }
  return {
    update(view) {
      const { x, z, yaw } = view.guide.pose
      const shadow =
        !!proxy &&
        (ctx.root.position.x !== x ||
          ctx.root.position.z !== z ||
          ctx.root.rotation.y !== Math.PI - yaw)
      ctx.root.position.set(x, 0, z)
      ctx.root.rotation.y = Math.PI - yaw
      if (syncLighting() || shadow) ctx.request({ shadow })
    },
    syncLighting,
    pedestal: () => support?.state(),
    setPedestal: (visible) => support?.setVisible(visible),
    // In particular SwiftShader can complete the final readback/sort well
    // after the last pose tick. onDirty owns the subsequent render request.
    pendingFrame: () =>
      !gone() &&
      (state === 'loading' ||
        (!!renderer &&
          (renderer.sorting ||
            renderer.sortDirty ||
            renderer.sortTimeoutId !== undefined ||
            renderer.updateTimeoutId !== undefined ||
            renderer.dirty))),
    canManipulate: () => gripReady,
    head: () => worldPos('head'),
    portraitBounds: () => {
      if (!mesh || !portraitLocal) return undefined
      mesh.updateWorldMatrix(true, false)
      return portraitLocal.clone().applyMatrix4(mesh.matrixWorld)
    },
    pick: (ray) => !!mesh && ray.intersectObject(mesh, false).length > 0,
    speak(seconds) {
      cue = { id: 'voice', intent: 'speak', startedAt: seconds, durationMs: 1600 }
      ctx.request({ animate: 1.6 })
    },
    perform(next) {
      cue = next
      if (next) ctx.request({ animate: (next.durationMs ?? 2400) / 1000 })
      tick(performance.now() / 1000)
    },
    tick,
    diagnostics() {
      const wrist = worldPos('rightHand'),
        elbow = worldPos('rightForearm'),
        hand = bones.get('rightHand')
      const palm = palmLocal && hand?.localToWorld(palmLocal.clone())
      return {
        ready: state === 'ready',
        state,
        ...(error ? { error } : {}),
        count,
        selfcheck: !ctx.file,
        canManipulate: gripReady,
        lighting: light && mesh ? { ...light, recolor: mesh.recolor.toArray() } : undefined,
        shadowProxy: proxy && { center: proxy.position.toArray(), radii: proxy.scale.toArray() },
        pedestal: support?.state(),
        rig: rig
          ? {
              bones: rig.bones.map((b) => b.name),
              expressions: !!expressionBase,
              attribution: rig.attribution,
              head: bones.get('head')?.quaternion.toArray(),
              torso: bones.get('torso')?.quaternion.toArray(),
            }
          : null,
        ...(palm && wrist && elbow
          ? { grip: { palm: palm.toArray(), wrist: wrist.toArray(), elbow: elbow.toArray() } }
          : {}),
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      cue = null
      state = 'disposed'
      release()
    },
  }
}
