// Offline recomputation against the actual Pilot triangles. Reuse the final
// host frames; never feed this diagnostic back into the browser's animation.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Vector3, Ray } from 'three'
import { mountedPilot } from '../../plugins/actor-anime-code/fixture.ts'
import '../../src/plugins/catalog.ts'
import { closeWalkingCycle, decodeFpm, sample } from '../../src/motion/pose/clips.ts'

const out = process.env.OUT || '.local/motion'
const { poses } = JSON.parse(await readFile(join(out, 'host.json'), 'utf8'))
const load = (key) => readFile('public' + key)
globalThis.location = new URL('http://127.0.0.1/')
globalThis.__formaResource = load
const { actor, pose, root, dispose } = await mountedPilot()
const report = { source: 'resampled_host_frames_on_shipped_mesh', poses: {}, clipEndpoints: {} }
const xyz = (p) => new Vector3(...p)
const mm = (v) => +(v * 1000).toFixed(3)
const mesh = (name) => root.getObjectByName(name)
function region(name, side, matcher) {
  const m = mesh(name),
    points = [],
    { skinIndex } = m.geometry.attributes
  for (let i = 0; i < skinIndex.count; i++) {
    const bone = m.skeleton.bones[skinIndex.getX(i)].name
    if (bone.endsWith('_' + side) && matcher.test(bone))
      points.push(m.localToWorld(m.getVertexPosition(i, new Vector3())))
  }
  return points
}
function underside(name, at, above) {
  // Cast down from the palm patch. Compare with the top surface of the
  // opposing glove or trouser, excluding the casting hand itself.
  const m = mesh(name),
    indices = m.geometry.index
  const verts = new Map()
  const vertex = (i) => {
    if (!verts.has(i)) verts.set(i, m.localToWorld(m.getVertexPosition(i, new Vector3())))
    return verts.get(i)
  }
  const groups = m.geometry.attributes.skinIndex
  const selected = new Set()
  const bg = 'thigh_'
  for (let i = 0; i < groups.count; i++) {
    const b = m.skeleton.bones[groups.getX(i)].name
    if (above ? b !== 'hand_' + above : !b.startsWith(bg) && !/^(knee|calf)/.test(b)) continue
    const p = vertex(i)
    if (Math.hypot(p.x - at.x, p.z - at.z) < 0.066 && p.y <= at.y + 0.006 && p.y > at.y - 0.14)
      selected.add(i)
  }
  const triangles = []
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i),
      b = indices.getX(i + 1),
      c = indices.getX(i + 2)
    if (selected.has(a) || selected.has(b) || selected.has(c))
      triangles.push([vertex(a), vertex(b), vertex(c)])
  }
  const down = new Vector3(0, -1, 0),
    ray = new Ray(),
    hit = new Vector3()
  return (p) => {
    ray.set(p.clone().addScaledVector(down, -0.09), down)
    let value = Infinity
    for (const [a, b, c] of triangles)
      if (ray.intersectTriangle(a, b, c, false, hit)) value = Math.min(value, p.y - hit.y)
    return value
  }
}
function contact(side, palm, upper) {
  const surface = underside(upper ? 'Torso' : 'Legs', palm, upper ? (side === 'l' ? 'r' : 'l') : false)
  const points = region('Torso', side, /^hand_/).filter(
    (p) => Math.hypot(p.x - palm.x, p.z - palm.z) < 0.018 && p.y < palm.y,
  )
  const gaps = points
    .map(surface)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  return {
    samples: gaps.length,
    minSignedMm: mm(gaps[0]),
    nearestMm: mm(Math.min(...gaps.map(Math.abs))),
  }
}
try {
  await actor.prepareMotion(['mesh-sitting-idle'], new AbortController().signal)
  for (const key of ['closed', 'crossL', 'crossR', 'other-seat']) {
    const frame = poses[key].frame
    actor.setMotion(frame)
    pose(1)
    root.updateMatrixWorld(true)
    const { palms, support } = actor.motionReport()
    const soleMm = ['l', 'r'].map((s, i) =>
      support[i]
        ? mm(Math.min(...region('Legs', s, /^(foot|ball)_/).map((v) => v.y)) - frame.seat.groundY)
        : null,
    )
    const lower = frame.stack?.lower === 'L' ? 0 : 1
    report.poses[key] = {
      soleMm,
      ...(frame.stack && {
        palmOnKnee: contact(lower ? 'r' : 'l', xyz(palms[lower]), false),
        palmOnGlove: contact(lower ? 'l' : 'r', xyz(palms[1 - lower]), true),
      }),
    }
  }
  for (const id of ['mesh-walk-female', 'accad-walk-cycle']) {
    const clip = decodeFpm(await load('/plugins/actor-anime-code/motion/' + id + '.fpm'), id)
    const feet = (t) => {
      for (const track of clip.tracks)
        sample(track, t, mesh(track.bone)[track.rotation ? 'quaternion' : 'position'])
      root.updateMatrixWorld(true)
      return ['foot_l', 'foot_r'].map((name) => mesh(name).getWorldPosition(new Vector3()))
    }
    const a = feet(0),
      b = feet(clip.duration)
    closeWalkingCycle(clip)
    const start = feet(0),
      end = feet(clip.duration)
    report.clipEndpoints[id] = {
      ankleDifferenceMm: a.map((v, i) => mm(v.distanceTo(b[i]))),
      correctedAnkleDifferenceMm: start.map((v, i) => mm(v.distanceTo(end[i]))),
    }
  }
  console.log(JSON.stringify(report))
  await writeFile(join(out, 'contacts.json'), JSON.stringify(report, null, 2))
} finally {
  dispose()
}
