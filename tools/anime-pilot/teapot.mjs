// node --import tsx tools/anime-pilot/teapot.mjs [--bake]
// Compare the two shipped pots. This is a quasi-static design estimate, not
// a measurement of joint strength or an additional per-frame physics solver.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { Vector3 as V, Quaternion, Euler, Triangle } from 'three'
import { createLibrary } from '../../plugins/forge-sculta/artifact.ts'
import { mountedPilot } from '../../plugins/actor-anime-code/fixture.ts'
import { publicHub } from '../world-compiler.ts'

const source = await readFile(new URL('teapot.sculta', import.meta.url), 'utf8')
const library = createLibrary()
if (process.argv.includes('--bake')) {
  const { forgeSculta } = await import('../sculta-forge.mjs')
  const { compileMs, ...receipt } = await forgeSculta(source)
  const path = new URL('../../public/habitat/tea-models.json', import.meta.url)
  const packed = JSON.parse(await readFile(path, 'utf8'))
  packed[2] = (await library.compile(source, receipt)).design
  await writeFile(path, JSON.stringify(packed) + '\n')
}
const assumptions = {
  wallMm: 2.8,
  porcelainKgM3: 2350,
  woodKgM3: 700,
  waterMl: 350,
  g: 9.81,
  model:
    'Thin shell, solid wooden tube, horizontal water surface at fixed volume. No outflow, acceleration or slosh.',
}
const wall = assumptions.wallMm / 1000
// Midpoint slices of the revolved cavity. At negative tilt the submerged
// area of each disk is a circular segment x >= q. Integrate its first moment
// as well as its volume, then bisect the free-surface height for equal fills.
function liquid(profile, tilt) {
  const sin = Math.sin(tilt),
    cos = Math.cos(tilt)
  function below(level) {
    let volume = 0,
      x = 0,
      y = 0
    for (let i = 1; i < profile.length; i++) {
      const [a, r0] = profile[i - 1],
        [b, r1] = profile[i]
      const step = (b - a) / 40
      for (let j = 0; j < 40; j++) {
        const t = (j + 0.5) / 40,
          h = a + t * (b - a),
          r = r0 + t * (r1 - r0) - wall
        if (h < profile[0][0] + wall || r <= 0) continue
        const q = sin === 0 ? (h <= level ? -r : r) : Math.max(-r, Math.min(r, (level - h * cos) / sin))
        const chord = Math.sqrt(r * r - q * q)
        const dv = (r * r * Math.acos(q / r) - q * chord) * step
        volume += dv
        x += (2 / 3) * chord ** 3 * step
        y += h * dv
      }
    }
    return { volume, x, y }
  }
  const fill = assumptions.waterMl / 1e6
  let low = -1,
    high = 1
  assert.ok(below(high).volume > fill)
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2
    if (below(mid).volume < fill) low = mid
    else high = mid
  }
  const { volume, x, y } = below(high)
  return new V(x / volume, y / volume, 0)
}
function geometry(asset, width) {
  const { min, max } = asset.source.bounds
  const k = width / (max[0] - min[0])
  const body = asset.parts.find((p) => p.name === 'body')
  const centerX = body.proxy.x * k
  const radii = new Map()
  let dry = 0
  const moment = new V(),
    tri = new Triangle()
  for (const part of asset.parts) {
    const { name, proxy } = part
    // Tube volume per unit of lateral surface is r/2. The other surfaces
    // use the same effective wall thickness, without double-counting caps.
    const density =
      name === 'handle' ? (assumptions.woodKgM3 * proxy.d * k) / 4 : assumptions.porcelainKgM3 * wall
    for (const { positions, indices } of part.primitives) {
      for (let i = 0; i < indices.length; i += 3) {
        for (const [j, v] of [tri.a, tri.b, tri.c].entries()) {
          v.fromArray(positions, indices[i + j] * 3).multiplyScalar(k)
          if (name === 'body')
            radii.set(v.y, Math.max(radii.get(v.y) ?? 0, Math.hypot(v.x - centerX, v.z)))
        }
        const p = tri.getMidpoint(new V())
        if (
          Math.abs(tri.getNormal(new V()).y) > 0.99999 &&
          ((name === 'body' && p.y > proxy.y * k) ||
            (name === 'lid' && p.y < proxy.y * k) ||
            name === 'collar' ||
            name === 'foot')
        )
          continue
        const kg = tri.getArea() * density
        dry += kg
        moment.addScaledVector(p, kg)
      }
    }
  }
  const profile = Array.from(radii.entries()).sort((a, b) => a[0] - b[0])
  return {
    dry,
    centerX,
    diameter: body.proxy.w * k,
    center(tilt) {
      const water = liquid(profile, tilt)
      water.x += centerX
      const wet = assumptions.waterMl / 1000
      return moment
        .clone()
        .addScaledVector(water, wet)
        .divideScalar(dry + wet)
    },
  }
}
const round = (x) => +x.toFixed(4)
async function compare(version) {
  const pot = await publicHub.fetch('asset://forma/mist-teapot@' + version)
  const { asset, receipt } = await library.inspect(pot.widget.config.design)
  if (version === 2) assert.equal(receipt.source, source)
  const [handle] = pot.articulation.anchors,
    width = pot.size[0]
  const shape = geometry(asset, width)
  const mass = shape.dry + assumptions.waterMl / 1000
  const rig = await mountedPilot()
  const angles = []
  try {
    // Solve the same reachable hold at all angles. Use the real wrist,
    // independent of the contact marker at the centre of the handle.
    rig.actor.update({ guide: { pose: { x: 2.52, z: 2.05, yaw: 2.93 } }, spec: { character: {} } })
    for (const degrees of [0, 21, 42]) {
      const tilt = (-degrees * Math.PI) / 180
      const rotation = new Quaternion().setFromEuler(new Euler(0, -1.04, tilt, 'YXZ'))
      const local = (v) => new V(...v).applyQuaternion(rotation)
      const position = new V(2.83, 1.11, 2.54)
      const objectCenter = position.clone().sub(local(handle.position))
      const grip = {
        phase: 'grasp',
        kind: 'handle',
        stance: 'rear',
        weight: 1,
        closure: 1,
        position,
        rotation,
        normal: local(handle.normal),
        approach: local(handle.approach),
        anchorId: handle.id,
        objectCenter,
      }
      rig.perform({
        id: 'hold',
        startedAt: 0,
        intent: 'manipulate',
        grip: () => grip,
        target: () => objectCenter,
      })
      rig.pose(1)
      const { palm, wrist } = rig.diagnostics().grip
      assert.ok(position.distanceTo(new V(...palm)) < 0.0001)
      const center = shape.center(tilt).applyQuaternion(rotation).add(objectCenter)
      const lever = (p) => center.clone().sub(p).setY(0).length()
      const torque = (p) => round(mass * assumptions.g * lever(p))
      angles.push({ degrees, handleNm: torque(position), wristNm: torque(new V(...wrist)) })
    }
  } finally {
    rig.dispose()
  }
  return {
    version,
    widthMm: round(width * 1000),
    bodyMm: round(shape.diameter * 1000),
    axisToGripMm: round((shape.centerX - handle.position[0]) * 1000),
    dryKg: round(shape.dry),
    angles,
  }
}
const before = await compare(1),
  after = await compare(2)
console.log(JSON.stringify({ assumptions, before, after }, null, 2))
