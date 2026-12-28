import * as THREE from 'three'
import { figureDaylight, type FigureDaylight } from './figure-daylight'
import { GnmActor, type BodyContact } from './gnm'
import { GuideMotion, type MotionFrame, type MotionScene } from './motion'
import type { Projection } from './layout'
import type { CharacterSpec, CharacterState } from './space-contract'
import type { ActorPerformance } from '../plugins/types'
import { activePerformance } from '../plugins/actor-pose'
import { expressionAt } from '../plugins/actor-expression'
import { gripStep, validGrip } from '../plugins/arm-ik'

export type WorldCast = {
  /** Stable application identity, distinct even when character IDs are reused. */
  worldId?: object
  specs: readonly CharacterSpec[]
  states: readonly CharacterState[]
  assets: {
    fgm: ArrayBuffer
    face: ImageBitmap | HTMLImageElement
    wardrobe: ImageBitmap | HTMLImageElement
  }
}
export type CharacterView = {
  id: string
  name: string
  phase: MotionFrame['phase']
  head: { x: number; y: number; z: number }
  live: boolean
}
type Person = {
  spec: CharacterSpec
  actor: GnmActor
  mesh: THREE.Mesh
  motion: GuideMotion
  desired: CharacterState
  desiredKey: string
  pending: boolean
  frame: MotionFrame
  contact: BodyContact
}
const destinationKey = (s: CharacterState) =>
  JSON.stringify([s.pose.x, s.pose.z, s.pose.yaw, s.sittingOn ?? null])

/** One timeline per identity; the persisted state supplies goals, never frame-by-frame positions. */
export class WorldFigures {
  private figures = new Map<string, Person>()
  private performance: ActorPerformance | null = null
  private texture?: THREE.CanvasTexture
  private images?: WorldCast['assets']
  private worldId?: object
  private geometryKey = ''
  private sceneRevision = 0
  private scene?: MotionScene
  private projection?: Projection
  private eye?: THREE.Vector3
  private readonly window?: FigureDaylight
  private readonly root: THREE.Group
  private readonly error?: (message: string) => void
  constructor(root: THREE.Group, error?: (message: string) => void, window?: FigureDaylight) {
    this.window = window
    this.root = root
    this.error = error
  }
  private createTexture(assets: WorldCast['assets'], actor: GnmActor) {
    const w = assets.face.width + assets.wardrobe.width,
      h = Math.max(assets.face.height, assets.wardrobe.height)
    if (!w || !h || w !== actor.info.texture[0] || h !== actor.info.texture[1])
      throw Error('人物材质与资产声明不符')
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法准备人物材质')
    ctx.drawImage(assets.face, 0, 0)
    ctx.drawImage(assets.wardrobe, assets.face.width, 0)
    const texture = new THREE.CanvasTexture(canvas)
    texture.flipY = false
    texture.colorSpace = THREE.SRGBColorSpace
    texture.userData.pixels = ctx.getImageData(0, 0, w, h)
    return texture
  }
  private make(spec: CharacterSpec, state: CharacterState, cast: WorldCast, time: number): Person {
    const actor = new GnmActor(cast.assets.fgm)
    if (!this.texture) this.texture = this.createTexture(cast.assets, actor)
    const { positions, normals, colors, uv, indices } = actor.mesh
    const geom = new THREE.BufferGeometry()
    geom.setAttribute(
      'position',
      new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage),
    )
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage))
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3, true))
    const uvs = new Float32Array((uv.length / 3) * 2),
      blend = new Float32Array(uv.length / 3)
    for (let i = 0; i < blend.length; i++) {
      uvs[i * 2] = uv[i * 3]
      uvs[i * 2 + 1] = uv[i * 3 + 1]
      blend[i] = uv[i * 3 + 2]
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geom.setAttribute('figureBlend', new THREE.BufferAttribute(blend, 1))
    // GnmActor reflects Z into room space (determinant -1). Reverse each
    // triangle so Three's front-facing normal agrees with the skinned normal.
    const winding = indices.slice()
    for (let i = 0; i < winding.length; i += 3) {
      const second = winding[i + 1]
      winding[i + 1] = winding[i + 2]
      winding[i + 2] = second
    }
    geom.setIndex(new THREE.BufferAttribute(winding, 1))
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10000)
    const material = new THREE.MeshStandardMaterial({
      map: this.texture,
      vertexColors: true,
      roughness: 0.86,
      side: THREE.DoubleSide,
    })
    material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute float figureBlend; varying float vFigureBlend;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvFigureBlend = figureBlend;',
        )
      shader.fragmentShader =
        'varying float vFigureBlend;\n' +
        shader.fragmentShader.replace('#include <map_fragment>', '').replace(
          '#include <color_fragment>',
          `#include <color_fragment>
#ifdef USE_MAP
// Original portrait code mixes sRGB vertex ink and texture before lighting.
// The texture sampler has already decoded sRGB, whereas the byte colors have not.
vec3 texLinear = texture2D(map, vMapUv).rgb;
vec3 texSrgb = mix(texLinear * 12.92, 1.055 * pow(texLinear, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), texLinear));
// Interpolation at MSAA silhouette samples can extrapolate a vertex
// channel below zero. A fractional power there would poison nearby HDR taps.
vec3 inkSrgb = clamp(mix(diffuseColor.rgb, texSrgb, clamp(vFigureBlend, 0.0, 1.0)), 0., 1.);
diffuseColor.rgb = mix(inkSrgb / 12.92, pow((inkSrgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), inkSrgb));
#endif`,
        )
      if (this.window)
        figureDaylight(shader, this.window, cast.assets.face.width / actor.info.texture[0])
    }
    material.customProgramCacheKey = () => (this.window ? 'forma-window-figure-1' : 'forma-figure-1')
    material.userData.figurePixels = this.texture.userData.pixels
    const mesh = new THREE.Mesh(geom, material)
    mesh.frustumCulled = false
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.characterId = spec.id
    const motion = new GuideMotion(this.scene!, spec.pose, time)
    const frame = motion.frame(time)
    const contact = actor.pose(frame.pose)
    this.root.add(mesh)
    const initial = { id: spec.id, pose: spec.pose, sittingOn: null }
    return {
      spec,
      actor,
      mesh,
      motion,
      desired: structuredClone(state),
      desiredKey: destinationKey(state),
      pending: destinationKey(state) !== destinationKey(initial),
      frame,
      contact,
    }
  }
  private remove(p: Person) {
    this.root.remove(p.mesh)
    p.mesh.geometry.dispose()
    ;(p.mesh.material as THREE.Material).dispose()
  }
  update(projection: Projection, cast: WorldCast | undefined, eye: THREE.Vector3, time: number) {
    if (!cast?.specs.length) {
      this.clear()
      return
    }
    if (
      new Set(cast.specs.map((s) => s.id)).size !== cast.specs.length ||
      new Set(cast.states.map((s) => s.id)).size !== cast.states.length
    )
      throw Error('人物身份重复')
    if (
      this.images &&
      (this.worldId !== cast.worldId ||
        this.images.fgm !== cast.assets.fgm ||
        this.images.face !== cast.assets.face ||
        this.images.wardrobe !== cast.assets.wardrobe)
    )
      this.clear()
    this.images = cast.assets
    this.worldId = cast.worldId
    // Timers, prices, materials and alert flags do not invalidate a walking route.
    const key = JSON.stringify([
      projection.room.w,
      projection.room.d,
      projection.room.obstacles,
      projection.rows.map((row) => [
        row.id,
        row.actor.owner,
        row.actor.pose,
        row.actor.model.shape,
        row.actor.model.pieces.map(({ role, x, y, z, w, h, d, yaw, tilt, roll, ground }) => [
          role,
          x,
          y,
          z,
          w,
          h,
          d,
          yaw,
          tilt,
          roll,
          ground,
        ]),
      ]),
    ])
    const changed = key !== this.geometryKey
    if (changed) {
      this.geometryKey = key
      this.sceneRevision++
    }
    this.projection = projection
    this.eye = eye
    this.scene = {
      room: projection.room,
      actors: projection.rows.map((row) => row.actor),
      eye: { x: eye.x, y: eye.y, z: eye.z },
      revision: this.sceneRevision,
    }
    const ids = new Set(cast.specs.map((s) => s.id))
    for (const [id, p] of this.figures)
      if (!ids.has(id)) {
        this.remove(p)
        this.figures.delete(id)
      }
    for (const spec of cast.specs) {
      const state = cast.states.find((s) => s.id === spec.id) ?? { id: spec.id, pose: spec.pose }
      let p = this.figures.get(spec.id)
      // Legacy callers have no world identity; changing the named character
      // must not retain a previous character's pose under the reused ID.
      if (p && !cast.worldId && (p.spec.name !== spec.name || p.spec.modelKey !== spec.modelKey)) {
        this.remove(p)
        this.figures.delete(spec.id)
        p = undefined
      }
      if (!p) {
        p = this.make(spec, state, cast, time)
        this.figures.set(spec.id, p)
      } else {
        p.spec = spec
        p.motion.update(this.scene, time)
        const next = destinationKey(state)
        if (next !== p.desiredKey || changed) {
          p.desired = structuredClone(state)
          p.desiredKey = next
          p.pending = true
          if (!changed && !['standing', 'seated'].includes(p.motion.frame(time).phase))
            p.motion.act('stop', 0, time)
        }
      }
    }
    this.tick(time, eye)
  }
  tick(time: number, eye: THREE.Vector3) {
    if (!this.scene || !this.projection) return false
    this.eye = eye
    this.scene = { ...this.scene, eye: { x: eye.x, y: eye.y, z: eye.z } }
    let live = false
    for (const p of this.figures.values()) {
      p.motion.update(this.scene, time)
      let frame = p.motion.frame(time)
      if (p.pending && (frame.phase === 'standing' || frame.phase === 'seated')) {
        p.pending = false
        try {
          const host =
            p.desired.sittingOn && this.projection.rows.find((row) => row.id === p.desired.sittingOn)
          if (p.desired.sittingOn && !host) throw Error('人物落座目标不存在')
          if (host) p.motion.go({ kind: 'seat', owner: host.actor.owner }, time)
          else if (
            Math.hypot(frame.pose.origin.x - p.desired.pose.x, frame.pose.origin.z - p.desired.pose.z) >
              0.01 ||
            frame.phase === 'seated'
          )
            p.motion.go({ kind: 'floor', at: p.desired.pose }, time)
          frame = p.motion.frame(time)
        } catch (e) {
          this.error?.(`人物 ${p.spec.name}：${e instanceof Error ? e.message : String(e)}`)
        }
      }
      if (
        !p.pending &&
        frame.phase === 'standing' &&
        Math.hypot(frame.pose.origin.x - p.desired.pose.x, frame.pose.origin.z - p.desired.pose.z) <
          0.02
      )
        frame.pose.yaw = p.desired.pose.yaw
      const cue = activePerformance(this.performance, time)
      if (cue) {
        const expression = expressionAt(cue, time)
        const pose = frame.pose
        const sample = cue.intent === 'manipulate' ? cue.grip?.() : undefined
        const standingGrip = validGrip(sample) ? sample : undefined
        if (standingGrip) {
          if (standingGrip.stance) {
            const target = this.root.worldToLocal(standingGrip.position.clone())
            // At the back of the counter the feet follow along its edge.
            // Aim from the arrival side, keeping the right shoulder in front
            // even when the destination is several cups down the row.
            const lateral = target.x - pose.origin.x
            const approach =
              standingGrip.stance === 'rear' ? THREE.MathUtils.clamp(lateral, -0.18, 0.18) : lateral
            const turn = Math.atan2(approach, -(target.z - pose.origin.z)) - pose.yaw
            pose.yaw +=
              Math.atan2(Math.sin(turn), Math.cos(turn)) *
              THREE.MathUtils.clamp(standingGrip.weight, 0, 1)
          }
          const base = this.root.localToWorld(
            new THREE.Vector3(pose.origin.x, pose.origin.y, pose.origin.z),
          )
          const shoulderLocal = new THREE.Vector3(
            pose.origin.x - 0.18 * Math.cos(pose.yaw),
            1.36,
            pose.origin.z - 0.18 * Math.sin(pose.yaw),
          )
          const shoulder = this.root.localToWorld(shoulderLocal)
          const shifted = this.root.worldToLocal(
            base
              .clone()
              .add(
                gripStep(base, shoulder, standingGrip, standingGrip.stance === 'rear' ? 0.32 : 0.43),
              ),
          )
          pose.origin = { ...pose.origin, x: shifted.x, z: shifted.z }
        }
        if (cue.intent === 'look' || cue.intent === 'point' || cue.intent === 'manipulate') {
          const target = cue.target?.()
          if (target && [target.x, target.y, target.z].every(Number.isFinite)) {
            this.root.updateWorldMatrix(true, false)
            const local = this.root.worldToLocal(target.clone())
            const dx = local.x - pose.origin.x,
              dz = local.z - pose.origin.z
            const angle = Math.atan2(dx, -dz) - pose.yaw
            pose.look =
              THREE.MathUtils.clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -0.8, 0.8) *
              expression.weight
            pose.nod =
              THREE.MathUtils.clamp(
                Math.atan2(pose.origin.y + 1.58 - local.y, Math.hypot(dx, dz)),
                -0.3,
                0.3,
              ) * expression.weight
            pose.gaze = { yaw: pose.look * 0.18, pitch: pose.nod * 0.33 }
            if (cue.intent === 'point') pose.point = expression.weight
          }
        }
        const grip = standingGrip
        if (
          grip &&
          [
            grip.position.x,
            grip.position.y,
            grip.position.z,
            grip.normal.x,
            grip.normal.y,
            grip.normal.z,
            grip.weight,
            grip.closure,
          ].every(Number.isFinite)
        ) {
          const local = this.root.worldToLocal(grip.position.clone())
          const dx = local.x - pose.origin.x,
            dz = local.z - pose.origin.z
          const cs = Math.cos(pose.yaw),
            sn = Math.sin(pose.yaw)
          const normalEnd = this.root.worldToLocal(grip.position.clone().add(grip.normal)).sub(local)
          pose.grip = {
            position: new THREE.Vector3(cs * dx + sn * dz, local.y, sn * dx - cs * dz),
            normal: new THREE.Vector3(
              cs * normalEnd.x + sn * normalEnd.z,
              normalEnd.y,
              sn * normalEnd.x - cs * normalEnd.z,
            ),
            weight: grip.weight,
            closure: grip.closure,
            forward: grip.stance === 'front',
            rear: grip.stance === 'rear',
          }
        }
        pose.face = {
          ...pose.face,
          open: expression.jawOpen,
          smile: expression.mouthSmile,
          blink: expression.eyeBlink,
          brow: expression.browInnerUp,
          concern: expression.browDown,
        }
      }
      p.frame = frame
      p.contact = p.actor.pose(frame.pose)
      ;(p.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true
      ;(p.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true
      live ||= frame.live || p.pending
    }
    return live
  }
  perform(cue: ActorPerformance | null) {
    this.performance = cue
  }
  speak(id: string, time: number, duration?: number) {
    const p = this.figures.get(id)
    if (!p) throw Error('人物不存在 · ' + id)
    if (this.scene && this.eye) {
      this.scene = { ...this.scene, eye: { x: this.eye.x, y: this.eye.y, z: this.eye.z } }
      p.motion.update(this.scene, time)
      p.motion.attend(this.scene.eye, time)
    }
    p.motion.speak('warm', time, duration)
  }
  characters(): CharacterView[] {
    return [...this.figures.values()].map((p) => ({
      id: p.spec.id,
      name: p.spec.name,
      phase: p.frame.phase,
      head: { ...p.contact.head },
      live: p.frame.live,
    }))
  }
  grip() {
    const grip = this.figures.values().next().value?.contact.grip
    if (!grip) return undefined
    const point = (p: { x: number; y: number; z: number }) =>
      this.root.localToWorld(new THREE.Vector3(p.x, p.y, p.z)).toArray()
    return { palm: point(grip.palm), wrist: point(grip.wrist), elbow: point(grip.elbow) }
  }
  meshes() {
    return [...this.figures.values()].map((p) => p.mesh)
  }
  clear() {
    this.performance = null
    for (const p of this.figures.values()) this.remove(p)
    this.figures.clear()
    this.texture?.dispose()
    this.texture = undefined
    this.images = undefined
    this.worldId = undefined
    this.geometryKey = ''
    this.scene = undefined
    this.projection = undefined
    this.eye = undefined
  }
}
