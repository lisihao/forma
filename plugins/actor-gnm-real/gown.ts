import * as T from 'three'
import type { MotionFrame } from '../../src/motion/contracts'
import type { Pack } from './pack'
import type { Garment } from './garment'
import type { Sway } from './inertia'
import { bodySections, columns as N, pattern, type Identity } from './sections'
import { fitStrap, ribbonSteps, ribbonWidth } from './shoulders'
import { colliders, outside, gap } from './garment-contact'

const { sin, cos, PI } = Math,
  { lerp, smootherstep: ease, clamp } = T.MathUtils
const V = T.Vector3
const skirtRows = 42,
  upperRows = 24,
  rings = skirtRows + upperRows
const band = 3,
  strapCount = (ribbonSteps + 1) * ribbonWidth
const points = (rings + band) * N + 2 * strapCount
const tau = 2 * PI
const angle = (i: number) => tau * (i / N - 0.5)
const end = (s: number) => (s === -1 ? 9 : N - 9)

// Shared topology and a single material program for every cut. Only
// coordinates, optical uniforms and the index visibility of the old shell
// change. The original rig, face, hands, hose and pumps stay attached.
function panel() {
  const geo = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array(points * 3), 3).setUsage(T.DynamicDrawUsage)
  const uv = new T.BufferAttribute(new Float32Array(points * 2), 2)
  const w = new T.BufferAttribute(new Uint8Array(points * 4), 4, true)
  const faces: number[] = []
  for (let i = 0; i < points; i++) w.setX(i, 1)
  function grid(start: number, width: number, height: number, closed: boolean) {
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const a = start + j * width + i,
          b = start + j * width + ((i + 1) % width)
        uv.setXY(a, i / width, 1 - j / (height - 1))
        if (j < height - 1 && (closed || i < width - 1))
          faces.push(a, a + width, b, b, a + width, b + width)
      }
  }
  grid(0, N, rings, true)
  for (let s = 0; s < 2; s++) grid(rings * N + s * strapCount, ribbonWidth, ribbonSteps + 1, false)
  const gold = faces.length
  grid(rings * N + 2 * strapCount, N, band, true)
  geo.setAttribute('position', pos)
  geo.setAttribute('templatePoint', pos)
  geo.setAttribute('uv', uv)
  const weave = new T.Uint8BufferAttribute(new Uint8Array(points * 4).fill(255), 4, true)
  geo.setAttribute('dermis', weave.setUsage(T.DynamicDrawUsage))
  geo.setAttribute('skinIndex', new T.Uint8BufferAttribute(new Uint8Array(points * 4), 4))
  geo.setAttribute('skinWeight', w)
  geo.setIndex(faces)
  geo.addGroup(0, gold, 0)
  geo.addGroup(gold, faces.length - gold, 1)
  return { geo, pos, weave }
}

export function flowingGown(
  body: T.SkinnedMesh,
  pack: Pack,
  satin: T.MeshPhysicalMaterial,
  accent: T.Material,
) {
  const { geo, pos, weave } = panel()
  const fabric = satin.clone()
  fabric.onBeforeCompile = satin.onBeforeCompile
  fabric.customProgramCacheKey = satin.customProgramCacheKey
  // Cast into the same back-face depth program as the dressed rig. The
  // colour pass remains two-sided, including the reverse of the hem.
  const edging = accent.clone()
  fabric.shadowSide = edging.shadowSide = T.BackSide
  const mesh = new T.SkinnedMesh(geo, [fabric, edging])
  mesh.name = 'Bias cut · L1'
  mesh.skeleton = body.skeleton
  // Keep the renderer's shared depth state on the same scene object as
  // before fitting. Otherwise the next unskinned prop can pick up a new
  // side/skinning permutation. The GPU program is shared with the rig.
  const depthPass = new T.MeshDepthMaterial()
  mesh.customDepthMaterial = depthPass
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  mesh.visible = false
  body.add(mesh)
  const original = body.geometry.groups[pack.h.ranges.findIndex((r) => r[0] === 'satin')]
  const oldCount = original.count
  const sheet = pattern(pack),
    rim = sheet.length / N - 2
  const get = (i: number, pt: T.Vector3) => body.getVertexPosition(i, pt)
  let active: Garment | undefined, identity: Identity | undefined
  let shape: ReturnType<typeof bodySections>
  let straps: ReturnType<typeof fitStrap>[] = []
  const p = new V(),
    q = new V(),
    r = new V(),
    base = new V(),
    norm = new V()
  const prev = new V(),
    anchor = new V(),
    layer = new V(),
    wrist = new V()
  const coords = Array.from({ length: points }, () => new V())
  const eased = Array.from({ length: N }, () => new V())
  const upper = Array.from({ length: upperRows * N }, () => new V())
  const refit = { count: 0 }
  const min = { chest: 0, waist: 0, strap: 0, hip: 0, torso: 0, thigh: 0, calf: 0, seat: 0 }
  let hipWidth = 0,
    waistWidth = 0,
    hemX = 0,
    hemZ = 0,
    lagMm = [0, 0],
    minGap = 0
  const toHip = new T.Matrix4(),
    local = new T.Matrix4()
  const { bones, boneInverses } = body.skeleton
  const skinNormals = Array.from({ length: 4 }, () => new T.Matrix3())
  function fit(model: Identity, g: Garment | undefined, tint?: T.Color) {
    active = g
    original.count = g ? 0 : oldCount
    mesh.visible = !!g
    if (!g) return
    fabric.color.set(g.color)
    fabric.roughness = 0.345
    if (tint) fabric.color.copy(tint)
    fabric.sheenColor.copy(fabric.color).lerp(new T.Color(0xffeee6), 0.48)
    if (identity === model) return
    identity = model
    shape = bodySections(pack, model)
    refit.count++
    hipWidth = shape.torsoAt(shape.height).rx * 2
    waistWidth = shape.torsoAt(shape.waist).rx * 2
    const rimPoint = (i: number) => {
      const corner = new V().fromArray(model.rest, sheet[rim * N + i] * 3)
      const side = corner.x < 0 ? -1 : 1
      const shoulder = shape.armAt(corner.y, side)
      corner.x = side * Math.min(Math.abs(corner.x), Math.abs(shoulder.center.x) - shoulder.rx - 0.011)
      return corner
    }
    straps = ([-1, 1] as const).map((sign) =>
      fitStrap(pack, model, sign, rimPoint(N / 2 + 9 * sign), rimPoint(end(sign))),
    )
    // Smooth the top course into a single finished edge. Preserve the
    // reference contour through the collarbones and both front notches.
    for (let j = 0; j < upperRows; j++) {
      const k = lerp(rim, shape.course, j / (upperRows - 1))
      for (let i = 0; i < N; i++) {
        const id = Math.floor(k) * N + i
        const a = upper[j * N + i]
        a.fromArray(model.rest, 3 * sheet[id])
        if (k % 1) a.lerp(q.fromArray(model.rest, 3 * sheet[id + N]), k % 1)
        // Lift the centre of the cowl over the cut skin boundary and turn
        // the top edge in towards the chest. Keep the strap corners fixed.
        const front = Math.max(0, cos(angle(i)))
        const lip = 1 - ease(j, 0, 6)
        a.y += lip * (0.027 * front ** 12 + 0.005)
        a.z -= 0.026 * front ** 6 * (1 - ease(j, -1, 7))
        a.z -= 0.009 * (1 - ease(j, 0, 6)) * Math.max(0, -cos(angle(i)))
      }
    }
  }
  // Reuse the exact spine influences of each fitted station. All dynamic
  // coordinates are solved in actor metres, then stored in pelvis space.
  function update(sway: Sway, depth: number, frame: MotionFrame | null) {
    if (!active || !identity) return
    const { cut } = active
    lagMm = [sway.x * 1000, sway.z * 1000]
    const set = colliders(body, shape, frame)
    const sit = ease(depth, 0.04, 0.94)
    const { legs } = set
    local.copy(body.matrixWorld).invert()
    toHip.multiplyMatrices(local, bones[0].matrixWorld).multiply(boneInverses[0]).invert()
    for (let k = 0; k < 4; k++) {
      const m = new T.Matrix4().multiplyMatrices(local, bones[k].matrixWorld).multiply(boneInverses[k])
      skinNormals[k].setFromMatrix4(m)
    }
    for (const key of Object.keys(min) as (keyof typeof min)[]) min[key] = Infinity
    const wa = shape.waist,
      hip = shape.height
    // Upper cut: anchored to the projected GNR1 courses. Bias folds
    // gather above a narrow waist seam and relax towards the bust.
    for (let j = 0; j < upperRows; j++) {
      const t = j / (upperRows - 1)
      const k = Math.round(lerp(rim, shape.course, t))
      for (let i = 0; i < N; i++) {
        const at = j * N + i,
          pt = coords[at],
          a = angle(i),
          x = sin(a),
          z = cos(a)
        const drape = 0.0022 * (0.5 + 0.5 * cos(21 * t + 3 * x)) * (1 - t) * Math.max(0, z)
        const extra =
          0.0035 + 0.002 * ease(-z, 0, 1) + 0.0027 * t * t * (0.5 + 0.5 * sin(a * 9 + 1.4 * t)) + drape
        const id = sheet[k * N + i]
        base.copy(upper[at])
        body.applyBoneTransform(id, base)
        norm
          .set(x, 0, z)
          .applyMatrix3(skinNormals[k >= 39 ? 3 : 2])
          .normalize()
        pt.copy(base).addScaledVector(norm, extra)
        const region = t < 0.58 ? 'chest' : 'waist'
        min[region] = Math.min(min[region], q.subVectors(pt, base).dot(norm))
      }
    }
    // A slim arc of warm metal lies on the existing waist seam.
    for (let i = 0; i < N; i++) {
      const a = angle(i),
        waist = coords[(upperRows - 1) * N + i]
      const normal = norm.set(sin(a), 0, cos(a)).applyMatrix3(skinNormals[2]).normalize()
      for (let j = 0; j < band; j++) {
        const pt = coords[rings * N + 2 * strapCount + j * N + i]
        pt.copy(waist).addScaledVector(normal, j === 1 ? 0.0038 : 0.0025)
        pt.y += (1 - j) * 0.0028
      }
    }
    // Drape in the moving hip–knee frame. During sitting the same cloth
    // courses gather over the lap, leaving the solved hand contact free.
    const hipCenter = legs[0][0].clone().lerp(legs[1][0], 0.5)
    const femur = legs[0][0].distanceTo(legs[0][1])
    const mid = 0.5 * (shape.torsoAt(hip).rx + shape.torsoAt(hip + 0.028).rx)
    const top = shape.torsoAt(hip)
    // Hands resting against a bias-cut skirt compress the folds. Use the
    // current (post-IK) wrist, knuckles and fingertips as lateral guides.
    // Fall off smoothly in the yz plane, then satisfy the leg contacts.
    const guides = [11, 35].map((w, i) => {
      const sign = i * 2 - 1
      if (sit >= 0.97) return []
      return [0, 3, 4, 5, 8, 10, 12, 16, 20].map((k) => {
        const v = new V().setFromMatrixPosition(bones[w + k].matrixWorld).applyMatrix4(local)
        const edge = sign * v.x - (k === 0 ? 0.037 : k <= 5 || k === 10 ? 0.024 : 0.014)
        return { edge, y: v.y, z: v.z }
      })
    })
    const waistOffset = wa - hip
    const length = cut.lengthMm * 0.001 * (hip / 0.93)
    const phi = sit * PI * 0.5,
      cs = cos(phi),
      sn = sin(phi)
    const lengthFactor = ease(length, 0.505, 0.725)
    const lapLength = femur * lerp(0.76, 1.0, lengthFactor)
    const overKnee = Math.max(legs[0][1].z, legs[1][1].z) + 0.102
    const seatY = frame?.seat ? frame.seat.originWorldM[1] - frame.root[1] : 0
    const midline = (leg: T.Vector3[], d: number, target: T.Vector3) => {
      const f = d / femur
      return f <= 1
        ? target.copy(leg[0]).lerp(leg[1], clamp(f, 0, 1))
        : target.copy(leg[1]).lerp(leg[2], Math.min(1, (d - femur) / leg[1].distanceTo(leg[2])))
    }
    hemX = hemZ = 0
    for (let j = 1; j <= skirtRows; j++) {
      const t = j / skirtRows
      const fall = t * length
      const hipT = clamp(fall / waistOffset, 0, 1)
      const u = clamp((fall - waistOffset) / (length - waistOffset), 0, 1)
      const lapU = clamp(u * (1 + 0.22 * lengthFactor), 0, 1)
      const d = lerp(Math.max(0, fall - waistOffset), lapLength * lapU, sit)
      midline(legs[0], d, p)
      midline(legs[1], d, q)
      const cx = (p.x + q.x) * 0.5,
        cy = (p.y + q.y) * 0.5,
        cz = (p.z + q.z) * 0.5
      const spread = Math.abs(q.x - p.x) * 0.5
      const rise = (q.y - p.y) * 0.5,
        stride = (q.z - p.z) * 0.5
      const flare = cut.flareMm * 0.001
      const widthAt = lerp(
        mid + 0.023 + (spread - 0.094) * 0.43 + flare * u ** 1.65,
        0.119 + spread * 0.86 + 0.022 * u + flare * 0.18 * u,
        sit,
      )
      const reach = lerp(
        top.rz + 0.016 + Math.abs(stride) * 0.93 + flare * 0.77 * u ** 1.55,
        0.11 - 0.032 * u + Math.abs(rise) * 0.93,
        sit,
      )
      const speed = ease(t, 0.2, 1) * (1 - 0.69 * sit)
      for (let i = 0; i < N; i++) {
        const idx = (upperRows - 1 + j) * N + i,
          pt = coords[idx],
          a = angle(i)
        const phase = a + speed * sway.twist
        const side = sin(phase),
          front = cos(phase)
        const bias = phase * cut.folds + 1.45 * t + 0.35 * sin(phase * 3 - t * 3)
        const wave = cos(bias) + 0.19 * cos(2 * bias + 0.9) + 0.18 * sin(5 * phase + 4 * t)
        const folds = wave * (0.0025 + cut.depthMm * 0.001 * t ** 1.65) * (1 - 0.45 * sit)
        const swing = 0.006 * cos(phase * 5 + 0.5) * u + 0.009 * sin(phase * 2) * speed
        const train = cut.trainMm * 0.001 * ease(-front, -0.1, 0.96) * u ** 2
        const lift = (swing - train) * (1 - sit) + Math.abs(sway.x) * speed * 0.22
        const room = lerp(0.016, 0.006, sit)
        const right = side * (widthAt + folds)
        const out = front * (reach + folds)
        const swayX = sway.x * speed * (0.92 + 0.17 * sin(3 * a))
        const swayZ = sway.z * speed
        pt.set(
          cx + right + swayX,
          cy + sn * out + lift + 0.62 * side * rise * sit - 0.033 * sit * u * side * side,
          cz +
            cs * out +
            side * stride * (1 - sit) * 0.57 +
            swayZ +
            0.02 * (1 - sit) +
            sit * (0.118 * Math.max(0, front) - 0.118 * Math.max(0, -front)) * (1 - u) ** 2,
        )
        if (sit > 0) {
          // A seated dress is an apron over the legs, not a tube threaded
          // through the occupied gap between thighs and cushion. Route the
          // rear courses around the hip and fan them out across the seat.
          // Lay the side gusset around the seat, rather than sending one
          // column straight from the knee to the back of the cushion.
          const rear = ease(-front, -0.24, 0.95)
          const arch = ease(front, -0.37, 1.15)
          const drop = ease(u, 0.78, 1) * lengthFactor
          const lower = hipCenter.y - 0.104
          const sweep = lerp(0.191 + Math.abs(p.x - q.x) * 0.11, 0.196 + flare * 0.23, u)
          const spread = lerp(
            0.137 + Math.abs(q.x - p.x) * 0.41 + 0.037 * u,
            sweep,
            1 - ease(front, 0, 0.69),
          )
          const fold = (0.76 * folds + 0.004 * sin(12 * u + phase * 2)) * (1 - 0.8 * rear)
          const x = lerp(cx, hipCenter.x, rear) + side * (spread + fold) + swayX
          const thighTop = cy + Math.abs(rise) + lerp(0.11, 0.065, lapU)
          const flank = Math.max(lower, Math.min(hipCenter.y, cy) - 0.056)
          const over = lerp(
            lerp(flank - 0.092 * drop, thighTop - 0.191 * drop, arch) + fold * 0.64,
            lower + 0.022 * (1 - u) + 0.002 * wave,
            rear,
          )
          const advance =
            lerp(
              cz + 0.102 * Math.max(0, front) * (1 - u) ** 2,
              overKnee + 0.017 * drop,
              lengthFactor * ease(u, 0.67, 0.89),
            ) +
            0.007 * wave * u
          const tail = hipCenter.z - 0.119 - 0.046 * u + 0.012 * side + fold * 0.58
          const line = lerp(advance, tail, rear)
          // Round the turn over the cushion lip with a conservative smooth
          // maximum. The continuous slope avoids a band of grazing normals.
          const floor = seatY + 0.012 - 0.68 * Math.max(0, line - set.lip - 0.045)
          const y = Math.max(over, floor) + Math.max(0, 0.065 - Math.abs(over - floor)) ** 2 / 0.26
          pt.lerp(layer.set(x, y, line), sit)
        }
        if (hipT < 1) {
          const edge = coords[(upperRows - 1) * N + i]
          const fit = hipT + sin(PI * hipT) * 0.055
          pt.lerpVectors(edge, pt, fit)
          pt.y += Math.sin(PI * hipT) * 0.018 * front * sit
          pt.x += Math.sin(PI * hipT) * 0.007 * side
        }
        // A finite, elliptic hip keep-out based on the fitted waist and hip.
        if (fall <= waistOffset + 0.042) {
          const radial = norm.set(sin(a), 0, cos(a)).applyMatrix3(skinNormals[0]).normalize()
          const c = prev.copy(coords[(upperRows - 1) * N + i]).lerp(hipCenter, hipT)
          const ht = ease(hipT, 0.0, 1)
          const r0 = Math.hypot(mid * side, top.rz * front)
          const need = (r0 + room * 0.28) * ht * (1 - sit * 0.33)
          const off = anchor.subVectors(pt, c).dot(radial)
          if (off < need) pt.addScaledVector(radial, need - off)
          min.hip = Math.min(min.hip, anchor.subVectors(pt, c).dot(radial) - r0 * ht * (1 - sit * 0.33))
        }
        if (fall > waistOffset && sit < 0.97) {
          const sign = side >= 0 ? 1 : -1
          const reach = sign * pt.x
          let bound = reach
          for (const hand of guides[side >= 0 ? 1 : 0]) {
            // Limit only an arm hanging next to this seam. A wrist crossing
            // the centreline during a gesture must not pinch the opposite side.
            const ceiling = hand.edge + 5 * (pt.y - hand.y) ** 2 + 5.5 * (pt.z - hand.z) ** 2
            const load = ease(hand.edge, 0.106, 0.164) * (1 - ease(sit, 0.2, 0.97))
            bound = Math.min(bound, lerp(reach, ceiling, load))
          }
          pt.x = sign * lerp(reach, bound, ease(fall - waistOffset, 0, 0.055))
        }
        // The chord across a bent knee lies inside its endpoint radius.
        // Allow for interpolation across neighbouring panel triangles.
        outside(pt, set, 0.003 + 0.007 * sit)
      }
      // A symmetric circular stencil shares the fold across neighbours.
      // Re-project the relaxed points against the same contact margins.
      const relax = sit * ease(u, 0.18, 0.87)
      if (relax > 0) {
        const offset = (upperRows - 1 + j) * N
        for (let i = 0; i < N; i++) {
          const at = (delta: number) => coords[offset + ((i + N + delta) % N)]
          eased[i]
            .copy(at(0))
            .multiplyScalar(6)
            .addScaledVector(at(-1), 4)
            .addScaledVector(at(1), 4)
            .add(at(-2))
            .add(at(2))
            .multiplyScalar(1 / 16)
        }
        for (let i = 0; i < N; i++) {
          const pt = coords[offset + i].lerp(eased[i], relax)
          outside(pt, set, 0.003 + 0.007 * sit)
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const hem = coords[(rings - 1) * N + i]
      hemX += hem.x / N
      hemZ += hem.z / N
    }
    // Each strip sample follows the exact triangle beneath that column.
    const off = rings * N
    for (const [k, strip] of straps.entries()) {
      const sign = k === 0 ? -1 : 1
      for (let j = 0; j <= ribbonSteps; j++)
        for (let w = 0; w < ribbonWidth; w++) {
          const ref = strip[j * ribbonWidth + w],
            i = off + k * strapCount + j * ribbonWidth + w
          const pt = coords[i],
            b = ref.bary,
            t = j / ribbonSteps,
            edge = (2 * w) / (ribbonWidth - 1) - 1
          get(ref.ids[0], p)
          get(ref.ids[1], q)
          get(ref.ids[2], r)
          base.copy(p).multiplyScalar(b.x).addScaledVector(q, b.y).addScaledVector(r, b.z)
          norm.crossVectors(q.sub(p), r.sub(p)).normalize()
          if (norm.dot(prev.copy(ref.normal).applyMatrix3(skinNormals[3])) < 0) norm.negate()
          pt.copy(base).addScaledVector(norm, 0.00105 + 0.00076 * (1 - edge * edge))
          const blend = 1 - ease(Math.min(t, 1 - t), 0, t < 0.5 ? 0.19 : 0.12)
          if (blend > 0) {
            const pin = t < 0.5 ? 48 + 9 * sign : end(sign)
            const a = angle(pin)
            const tip = layer.copy(coords[pin])
            tip.x += edge * 0.0067
            tip.z -= Math.tan(a) * edge * 0.003
            tip.y -= 0.0024
            pt.lerp(tip, blend)
            pt.y += 0.008 * sin(PI * blend)
            if (t > 0.5) pt.z -= 0.004 * blend
          }
          if (blend === 0) min.strap = Math.min(min.strap, anchor.subVectors(pt, base).dot(norm))
        }
    }
    // Evaluate *after* the solver. Keep negative values for the caller.
    for (let i = 0; i < rings * N; i++) {
      const pt = coords[i]
      for (const c of set.bodies) min[c.region] = Math.min(min[c.region], gap(pt, c))
      const clearance = set.cushion(pt)
      min.seat = Math.min(min.seat, clearance)
      // Compressed satin scatters at the seat. Store the smooth, geometric
      // contact weight with the cloth so it follows the hem in every view.
      weave.setZ(i, 1 - sit * (1 - ease(clearance, 0.018, 0.094)))
    }
    weave.needsUpdate = true
    minGap = Math.min(...Object.values(min))
    for (let i = 0; i < points; i++) {
      wrist.copy(coords[i]).applyMatrix4(toHip)
      pos.setXYZ(i, wrist.x, wrist.y, wrist.z)
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
  }
  return {
    fit,
    update,
    diagnostics: () =>
      active
        ? {
            id: active.id,
            method: 'L1',
            bakedMotion: false,
            refits: refit.count,
            widthMm: { waist: waistWidth * 1000, hip: hipWidth * 1000 },
            hemMm: [hemX * 1000, hemZ * 1000],
            lagMm,
            minSignedClearanceMm: minGap * 1000,
            gapMm: Object.fromEntries(
              Object.entries(min).map(([k, x]) => [k, Number.isFinite(x) ? x * 1000 : null]),
            ),
            nativeSatin: original.count > 0,
          }
        : undefined,
    dispose() {
      original.count = oldCount
      mesh.removeFromParent()
      geo.dispose()
      depthPass.dispose()
      fabric.dispose()
      edging.dispose()
    },
  }
}
