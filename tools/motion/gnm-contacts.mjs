// Re-skin the actual GNR1 surfaces in host-recorded poses independently.
// The contact probe never changes the requested posture or a live world.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Vector3 as V, PerspectiveCamera, Group, Ray, Texture } from 'three'
import '../../src/plugins/catalog.ts'
import { decodePack } from '../../plugins/actor-gnm-real/pack.ts'
import { createActor } from '../../plugins/actor-gnm-real/runtime.ts'
import { resources, mountReal } from '../../plugins/actor-gnm-real/index.ts'
import catalog from '../../src/motion/catalog.json' with { type: 'json' }

const out = process.env.OUT || '.local/motion-gnm'
const { poses } = JSON.parse(await readFile(join(out, 'host.json'), 'utf8'))
globalThis.location = new URL('http://127.0.0.1/')
globalThis.__formaResource = (key) => readFile('public' + key)
const pack = decodePack(await readFile('public' + resources[0]))
const root = new Group(),
  camera = new PerspectiveCamera(),
  controller = new AbortController()
camera.position.set(0, 1.52, 2.1)
const ctx = {
  root,
  camera,
  signal: controller.signal,
  request() {},
  error(e) {
    throw Error(e)
  },
}
const body = createActor(ctx, pack, new Texture(), new Texture())
const actor = mountReal(ctx, async () => body)
await new Promise((r) => setImmediate(r))
const mesh = body.root
const mm = (n) => (Number.isFinite(n) ? +(1000 * n).toFixed(3) : null)
const surface = new Map(
  pack.h.ranges.map(([key, offset, count]) => [key, pack.triangles.subarray(offset, offset + count)]),
)
const ids = (key) => [...new Set(surface.get(key))]
const bones = mesh.skeleton.bones
const control = (i) => pack.h.control[pack.indices[4 * i]]
const vertex = (i) => mesh.localToWorld(mesh.getVertexPosition(i, new V()))
const palm = (ref, hand, receiver) => {
  const patch = ids('skin')
    .filter((i) => control(i) === hand)
    .map(vertex)
    .filter((p) => Math.hypot(p.x - ref.x, p.z - ref.z) <= 0.018 && p.y < ref.y)
  const tris = [],
    cache = new Map()
  const read = (i) => {
    if (!cache.has(i)) cache.set(i, vertex(i))
    return cache.get(i)
  }
  for (const part of receiver ? ['skin'] : ['hosiery', 'satin']) {
    const index = surface.get(part)
    const near = new Set(
      ids(part).filter((i) => {
        if (receiver && control(i) !== receiver) return false
        const p = read(i)
        return Math.hypot(p.x - ref.x, p.z - ref.z) < 0.06 && Math.abs(p.y - ref.y) < 0.085
      }),
    )
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i],
        b = index[i + 1],
        c = index[i + 2]
      if (near.has(a) || near.has(b) || near.has(c)) tris.push([read(a), read(b), read(c)])
    }
  }
  const ray = new Ray(),
    down = new V(0, -1, 0),
    hit = new V()
  const gaps = patch
    .map((p) => {
      ray.set(p.clone().addScaledVector(down, -0.085), down)
      let gap = Infinity
      for (const [a, b, c] of tris)
        if (ray.intersectTriangle(a, b, c, false, hit)) gap = Math.min(gap, p.y - hit.y)
      return gap
    })
    .filter(Number.isFinite)
  return {
    samples: gaps.length,
    minSignedMm: mm(Math.min(...gaps)),
    nearestMm: mm(Math.min(...gaps.map(Math.abs))),
  }
}
const trace = { source: 'independent_reskin_of_host_frames', poses: {} }
try {
  await actor.prepareMotion(
    catalog.clips.map((c) => c.id),
    controller.signal,
  )
  for (const key of ['closed', 'sideL', 'anklesL', 'crossL', 'crossR', 'other-seat', 'standing']) {
    if (!poses[key]) continue
    const f = poses[key].frame
    actor.setMotion(f)
    actor.tick(1)
    root.updateMatrixWorld(true)
    const m = actor.motionReport()
    const legs = [62, 58]
    const shoes = legs.map((ankle, side) => {
      if (f.phase !== 'standing' && !m.support[side]) return null
      const off = bones[ankle].getWorldPosition(new V())
      const worldToAnkle = (v) =>
        v
          .clone()
          .sub(off)
          .applyAxisAngle(new V(0, 1, 0), -f.yaw)
      const foot = [...ids('patent'), ...ids('insole'), ...ids('shoeMetal')]
        .filter((i) => control(i) === ankle)
        .map(vertex)
      const low = (patch) => mm(Math.min(...patch.map((v) => v.y - (f.seat?.groundY ?? f.root[1]))))
      return {
        heelMm: low(foot.filter((p) => worldToAnkle(p).z < 0.035)),
        forefootMm: low(foot.filter((p) => worldToAnkle(p).z >= 0.035)),
      }
    })
    if (f.phase === 'standing') {
      trace.poses[key] = { shoes }
      continue
    }
    const under = f.stack?.lower === 'L' ? 0 : 1
    const hands = [35, 11]
    const hem = ids('satin')
      .filter((i) => pack.positions[i * 3 + 1] < 0.94)
      .map(vertex)
    const cushion = new V(...f.seat.originWorldM)
    const [w, d] = f.seat.sizeM
    const seatGaps = hem
      .map((p) =>
        p
          .clone()
          .sub(cushion)
          .applyAxisAngle(new V(0, 1, 0), -f.yaw),
      )
      .filter((p) => Math.abs(p.x) < w * 0.45 && Math.abs(p.z) < d * 0.44)
    trace.poses[key] = {
      shoes,
      jointReplayErrorMm: mm(
        Math.max(
          ...['wrists', 'knees', 'feet', 'palms'].flatMap((region) =>
            m[region].map((point, i) =>
              new V(...point).distanceTo(new V(...poses[key].report[region][i])),
            ),
          ),
        ),
      ),
      seatMinimumMm: mm(Math.min(...seatGaps.map((p) => p.y))),
      reachable: m.ok,
      ...(f.stack && {
        palmOnKnee: palm(new V(...m.palms[under]), hands[under]),
        palmOnHand: palm(new V(...m.palms[1 - under]), hands[1 - under], hands[under]),
      }),
    }
  }
  trace.binding = body.diagnostics().motionBinding
  trace.canGrip = actor.canManipulate()
  await writeFile(join(out, 'contacts.json'), JSON.stringify(trace, null, 2))
  console.log(JSON.stringify(trace))
} finally {
  actor.dispose()
}
