import * as THREE from 'three'
import { inspection } from './inspection'
import { finishSpec, finishValues, gnrBinding } from './finish'
import { readLook, readAesthetic, type ActorAppearance } from '../../src/composer/appearance'
import { readWorldResource } from '../../src/composer/world-resources'
import type { ActorContext, ActorLocomotion, ActorPerformance } from '../../src/plugins/types'
import { decodePack, express, projectIdentity, type Pack } from './pack'
import { complexion } from './complexion'
import { eyes } from './eyes'
import { realize } from './customize'
import { groom } from './groom'
import { rig } from './rig'
import { realPoise } from './poise'
import { attention } from './motion'
import { portraitKit } from './studio'
import { flowingGown } from './gown'
import { installedGarment } from './garment'
import { expandRadially } from './sections'
import { inertia } from './inertia'

async function albedo(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/webp' }))
  try {
    const map = await new THREE.TextureLoader().loadAsync(url)
    map.flipY = false
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 4
    return map
  } finally {
    URL.revokeObjectURL(url)
  }
}
export async function loadActor(ctx: ActorContext, resources: readonly string[]) {
  const [data, face, cloth] = await Promise.all(resources.slice(0, 3).map(readWorldResource))
  ctx.signal.throwIfAborted()
  const pack = decodePack(data)
  if (crypto.subtle) {
    const bytes = await crypto.subtle.digest('SHA-256', data.slice())
    const digest = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
    if (digest !== gnrBinding.meshDigest) throw Error('GNR1 资产变化，请重新标定造型绑定。')
  }
  const maps = await Promise.all([albedo(face), albedo(cloth)])
  try {
    ctx.signal.throwIfAborted()
    return createActor(ctx, pack, maps[0], maps[1])
  } catch (e) {
    maps.forEach((m) => m.dispose())
    throw e
  }
}
export type DressedActor = ReturnType<typeof createActor>
export function createActor(ctx: ActorContext, pack: Pack, face: THREE.Texture, cloth: THREE.Texture) {
  const geo = new THREE.BufferGeometry()
  const xyz = pack.positions.slice()
  const pos = new THREE.BufferAttribute(xyz, 3).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pos)
  geo.setAttribute('templatePoint', new THREE.BufferAttribute(pack.positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(pack.uv, 2, true))
  geo.setAttribute('dermis', new THREE.BufferAttribute(pack.surface, 4, true))
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(pack.weights, 4, true))
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(pack.indices, 4))
  geo.setIndex(new THREE.BufferAttribute(pack.triangles, 1))
  pack.h.ranges.forEach(([, start, count], i) => geo.addGroup(start, count, i))
  const mesh = new THREE.SkinnedMesh(geo, [] as THREE.Material[])
  mesh.name = 'GNM · dressed adult'
  mesh.frustumCulled = false
  mesh.castShadow = true
  mesh.receiveShadow = true
  // Conservative animated bounds: picks must not use the first captured pose.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.92, 0), 1.4)
  const bindHead = new THREE.Matrix4()
  const skin = complexion(pack, face, cloth, bindHead)
  const body = rig(pack, mesh, bindHead)
  const optics = eyes(pack, body.bones[5], bindHead, skin.fine)
  const strands = groom(pack, body.bones[5])
  mesh.material = skin.materials(optics.materials)
  const motion = attention()
  const breeze = inertia()
  let dress: ReturnType<typeof flowingGown> | undefined
  let equipped = false,
    changed = false,
    settling = false,
    tipMm = 0,
    drifting = false
  let installed: ReturnType<typeof installedGarment>
  const poise = realPoise(pack, mesh, body, ctx)
  let studio: ReturnType<typeof portraitKit> | undefined
  const review = inspection(mesh, strands.hair, ctx, () => equipped)
  const primaryAim = new THREE.Vector3()
  const counts = { projectIdentity: 0, bodyFit: 0, poiseFit: 0, groomFit: 0, repaint: 0 }
  let bindKey = '',
    paintKey = '',
    groomKey = '',
    supportKey = '',
    lastTime = 0
  let finish = finishValues(finishSpec())
  let model: ReturnType<typeof expandRadially>,
    edited: Record<string, number> = {}
  let lastLight = -1,
    portrait = false,
    lastFrame = '',
    blink = 0,
    blinkPeak = 0,
    gaze = [0, 0],
    breath = 0
  function paint(appearance?: ActorAppearance) {
    const look = readLook(appearance, 'gnm-real')
    const value = realize(look)
    const radial = look.garments?.radial === 'plus10' ? 0.01 : 0
    const garment = installedGarment(value.garments.cut)
    const nextBind = JSON.stringify([radial, ...pack.dials.map((d) => value.morphs[d.name] ?? 0)])
    const evening = value.garments.cut !== 'day'
    const nextSupport = nextBind + ':' + evening
    const nextGroom = nextBind
    const nextPaint = JSON.stringify([
      value.hair,
      value.iris,
      value.skin,
      value.lips,
      value.garments,
      garment,
      readAesthetic(appearance),
    ])
    const updatePose = supportKey !== nextSupport
    if (!updatePose && nextPaint === paintKey) return false
    finish = finishValues(finishSpec(appearance))
    if (look.lips) finish.tint = look.lips
    if (nextBind !== bindKey) {
      edited = value.morphs
      model = expandRadially(pack, projectIdentity(pack, edited), radial)
      counts.projectIdentity++
      body.fit(model.rest, model.joints, evening)
      counts.bodyFit++
      xyz.set(model.rest)
      bindKey = nextBind
    } else if (updatePose) body.support(evening)
    if (updatePose) {
      poise.fit(model.rest, evening)
      counts.poiseFit++
      supportKey = nextSupport
      lastFrame = ''
    }
    if (nextGroom !== groomKey) {
      strands.fit(model.rest, body.joints[5], value.hair)
      counts.groomFit++
      groomKey = nextGroom
    }
    if (nextPaint !== paintKey) {
      skin.repaint(look, finish)
      const satin = skin.colors.satin as THREE.MeshPhysicalMaterial
      if (garment) dress ??= flowingGown(mesh, pack, satin, skin.colors.shoeMetal)
      if (installed && !garment && !installedGarment('dress-' + installed.id)) {
        dress?.dispose()
        dress = undefined
      }
      if (garment !== installed || updatePose) {
        if (!garment || !installed) {
          breeze.reset()
          tipMm = strands.sway(0)
          settling = false
        }
        installed = garment
      }
      equipped = !!garment
      poise.lapAllowance(garment ? 15 + radial * 1000 : 0)
      dress?.fit(
        model,
        garment,
        look.garments?.knit && look.garments.knit !== 'original' ? satin.color : undefined,
      )
      changed = true
      optics.paint(value.iris)
      strands.repaint(value.hair, finish.lustre === 'pearl')
      counts.repaint++
      paintKey = nextPaint
    }
    return true
  }
  const cam = new THREE.Vector3()
  function syncLighting() {
    if (review.active()) return false
    const light = ctx.lighting?.()
    const irradiance = light?.irradiance ?? [1, 1, 1]
    const level = THREE.MathUtils.clamp(
      (irradiance[0] + irradiance[1] * 2 + irradiance[2]) * 0.25,
      0.1,
      1.7,
    )
    const cameraMoved = cam.distanceToSquared(ctx.camera.position) > 0.00002
    if (Math.abs(lastLight - level) < 0.015 && portrait === !!light?.portrait && !cameraMoved)
      return false
    portrait = !!light?.portrait
    lastLight = level
    cam.copy(ctx.camera.position)
    return true
  }
  function tick(t: number, cue: ActorPerformance | null, walk?: ActorLocomotion) {
    if (review.active()) return
    lastTime = t
    syncLighting()
    const eyed = cue?.target?.() ?? walk?.touch?.target ?? ctx.camera.position
    primaryAim.copy(eyed)
    const aim = ctx.root
      .worldToLocal(eyed.clone())
      .sub(body.joints[6].clone().lerp(body.joints[7], 0.5))
    const frame = motion.sample(t, cue, aim, portrait, lastLight, !!walk?.walking || poise.walking())
    const reach =
      walk?.touch ?? (cue?.intent === 'point' ? { target: eyed, weight: frame.strength } : undefined)
    const next = Object.values(frame.expressions)
      .map((x) => Math.round(x * 1000))
      .join(':')
    if (next !== lastFrame) {
      lastFrame = next
      express(pack, model.rest, xyz, frame.expressions)
      pos.needsUpdate = true
      geo.computeVertexNormals()
      optics.update(xyz, body.joints[5], frame.blink)
    }
    body.pose(frame, eyed, reach, poise.apply, installed ? 0.035 + 0.00015 * installed.cut.flareMm : 0)
    changed = true
    if (!equipped && poise.drape()) {
      pos.needsUpdate = true
      geo.computeVertexNormals()
    }
    blink = frame.blink
    blinkPeak = Math.max(blinkPeak, blink)
    gaze = [frame.ex, frame.ey]
    breath = frame.breathing
  }
  function secondary(t: number, wind: boolean) {
    if (!equipped || !dress || review.active()) return false
    if (!changed && !wind && !settling) return false
    const { frame, depth } = poise.garmentPose()
    const sway = breeze.step(
      t,
      mesh,
      body.bones[5],
      wind,
      frame?.rootOwner === 'clip' ? body.bones[0] : undefined,
    )
    dress.update(sway, depth, frame)
    tipMm = strands.sway(sway.tip)
    drifting = wind
    settling = sway.active
    changed = false
    return settling
  }
  return {
    root: mesh,
    secondary,
    caps: poise.caps,
    prepareMotion: poise.prepare,
    setMotion: poise.setMotion,
    motionReport: poise.report,
    travel: poise.travel,
    paint,
    reviewAppearance: (id?: string) => review.choose(id, lastTime, primaryAim),
    evening: () => skin.colors.satin.visible,
    tick,
    head: body.focus,
    portraitStudio: () => (studio ??= portraitKit()),
    fingertip: body.tip,
    syncLighting() {
      if (!syncLighting()) return false
      ctx.request({ animate: 0.48 })
      return true
    },
    wake: () => motion.wake(performance.now() / 1000),
    pick: (ray: THREE.Raycaster) => ray.intersectObject(mesh, false).length > 0,
    diagnostics: () => ({
      ready: true,
      phase: 'ready',
      format: 'GNR1',
      aesthetic: {
        counts: { ...counts },
        values: finish,
        meshDigest: gnrBinding.meshDigest,
        programs: ctx.renderer?.info.programs?.length,
        review: review.diagnostics(),
      },
      garment: equipped ? { ...dress?.diagnostics(), breeze: drifting, tipMm, settling } : undefined,
      motionBinding: poise.diagnostics(),
      bones: body.bones.length,
      vertexCount: pack.h.vertices,
      triangleCount: pack.triangles.length / 3,
      morphs: edited,
      finish: skin.fine.value ? 'silk' : 'plain',
      controls: pack.dials.length,
      expressions: pack.expressions.length,
      portrait,
      eyelids: { blink, peak: blinkPeak },
      gaze,
      focusDegrees: body.errorDegrees,
      breath,
      fingertip: body.tip().toArray(),
      pivot: body.joints[6].toArray(),
      head: body.focus().toArray(),
      outfit: skin.colors.satin.visible ? 'evening' : 'day',
      ankleAdjustment: body.planted,
      dressed: true,
    }),
    dispose() {
      studio?.dispose()
      mesh.removeFromParent()
      dress?.dispose()
      strands.dispose()
      optics.dispose()
      body.dispose()
      geo.dispose()
      mesh.material.forEach((m) => m.dispose())
      skin.dispose()
    },
  }
}
