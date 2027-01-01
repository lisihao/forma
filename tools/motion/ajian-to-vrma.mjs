#!/usr/bin/env node
// Forma · MIT + NO CLAUDE License (MITNC-1.0) · LicenseRef-MITNC-1.0
// Wire format and rest measurements derived from Ajian Motion v6.5.0
// docs/FORMAT.md and rig.json. Copyright (c) 2026 Ajian Motion contributors,
// MIT. Full attribution accompanies the example clips. No character data.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Quaternion as Q, Vector3 as V } from 'three'

// This is the dense row order, NOT the sparse indices of the upstream rig.
// Parent-relative offsets in mm, in the reflected (+X anatomical left) frame.
function reference() {
  const bones = []
  function add(name, parent, xyz) {
    bones.push({ name, parent, offset: new V(...xyz).multiplyScalar(0.001), basis: new Q() })
    return bones.length - 1
  }
  const root = add('hips', -1, [0, 910, 0])
  const spine = add('spine', root, [0, 155, 8]),
    chest = add('chest', spine, [0, 130, 9])
  add('head', add('neck', chest, [0, 148, 0]), [0, 105, 0])
  const sides = [
    ['left', 1],
    ['right', -1],
  ]
  function align(joint, child, x, y) {
    bones[joint].basis.setFromUnitVectors(bones[child].offset.clone().normalize(), new V(x, y, 0))
  }
  for (const [s, k] of sides) {
    const collar = add(s + 'Shoulder', chest, [24 * k, 115, 0])
    const arm = add(s + 'UpperArm', collar, [92 * k, -29, 0])
    const elbow = add(s + 'LowerArm', arm, [108 * k, -207, 0])
    const hand = add(s + 'Hand', elbow, [130 * k, -155, 2])
    align(arm, elbow, k, 0)
    align(elbow, hand, k, 0)
    for (const [name, z] of [
      ['Index', 29],
      ['Middle', 12],
      ['Ring', -5],
      ['Little', -22],
    ]) {
      const finger = add(s + name + 'Proximal', hand, [44 * k, -51, z])
      const mid = add(s + name + 'Intermediate', finger, [25 * k, -32, 2])
      add(s + name + 'Distal', mid, [15 * k, -18, 2])
    }
    const thumb = add(s + 'ThumbMetacarpal', hand, [2 * k, -32, 30])
    const mid = add(s + 'ThumbProximal', thumb, [17 * k, -26, 19])
    add(s + 'ThumbDistal', mid, [12 * k, -18, 11])
    // Preserve the palm plane, finger spread and thumb opposition together.
    const flat = new Q().setFromUnitVectors(new V(44 * k, -51, 0).normalize(), new V(k, 0, 0))
    for (let i = hand; i < bones.length; i++) bones[i].basis.copy(flat)
  }
  for (const [s, k] of sides) {
    const thigh = add(s + 'UpperLeg', root, [78 * k, 0, 10])
    const knee = add(s + 'LowerLeg', thigh, [7 * k, -415, 28])
    const ankle = add(s + 'Foot', knee, [5 * k, -420, -38])
    add(s + 'Toes', ankle, [6 * k, -50, 104])
    align(thigh, knee, 0, -1)
    align(knee, ankle, 0, -1)
  }
  return bones
}
const rig = reference()
export const ajianOrder = Object.freeze(rig.map((b) => b.name))
const sha = (b) => createHash('sha256').update(b).digest('hex')
export function convertAjian(input) {
  const { duration, poses } = input ?? {}
  if (!Number.isFinite(duration) || duration < 0.6 || duration > 20)
    throw Error('duration 需要 0.6–20 秒')
  if (!Array.isArray(poses) || poses.length < 2 || poses.length > 4096)
    throw Error('poses 需要 2–4096 帧')
  const n = poses.length,
    times = new Float32Array(n),
    translation = new Float32Array(3 * n)
  const values = rig.map(() => new Float32Array(4 * n))
  const prior = new Q(),
    q = new Q()
  const inv = rig.map((b) => b.basis.clone().invert())
  for (const [i, row] of poses.entries()) {
    if (!Array.isArray(row) || row.length !== 207 || !row.every(Number.isFinite))
      throw Error('poses[' + i + '] 应有 207 个有限数值')
    if (row[1] <= 0 || row[1] > 5 || Math.max(Math.abs(row[0]), Math.abs(row[2])) > 100)
      throw Error('poses[' + i + '] 骨盆位置超出米制人形范围')
    times[i] = (i * duration) / (n - 1)
    translation.set([-row[0], row[1], row[2]], i * 3)
    for (const [j, { name, parent }] of rig.entries()) {
      // Reflect X: vectors use M, local rotations use M R M. Then transport
      // both parent and child frames, preserving world FK through A→T.
      const k = 3 + j * 4
      q.set(row[k], -row[k + 1], -row[k + 2], row[k + 3])
      if (Math.abs(q.length() - 1) > 0.06) throw Error('poses[' + i + '] ' + name + ' 四元数长度无效')
      q.normalize()
      if (parent >= 0) q.premultiply(rig[parent].basis)
      q.multiply(inv[j]).normalize()
      if (i && q.dot(prior.fromArray(values[j], (i - 1) * 4)) < 0) q.set(-q.x, -q.y, -q.z, -q.w)
      q.toArray(values[j], i * 4)
    }
  }
  const humanBones = {},
    nodes = [],
    bufferViews = [],
    accessors = [],
    channels = [],
    samplers = [],
    blocks = []
  let position = 0
  function accessor(a, type, min, max) {
    const bufferView = bufferViews.length
    bufferViews.push({ buffer: 0, byteOffset: position, byteLength: a.byteLength })
    const b = Buffer.alloc(a.byteLength)
    a.forEach((v, i) => b.writeFloatLE(v, i * 4))
    blocks.push(b)
    position += b.length
    return accessors.push({ bufferView, componentType: 5126, count: n, type, min, max }) - 1
  }
  const timeline = accessor(times, 'SCALAR', [0], [times.at(-1)])
  function channel(node, path, vec) {
    const output = accessor(vec, path === 'translation' ? 'VEC3' : 'VEC4')
    channels.push({ sampler: samplers.length, target: { node, path } })
    samplers.push({ input: timeline, output, interpolation: 'LINEAR' })
  }
  for (const [i, { parent, name, offset }] of rig.entries()) {
    humanBones[name] = { node: i }
    const p = offset.clone()
    if (parent >= 0) {
      p.applyQuaternion(rig[parent].basis)
      ;(nodes[parent].children ??= []).push(i)
    }
    nodes.push({ name, translation: p.toArray().map((x) => +x.toFixed(9)) })
    channel(i, 'rotation', values[i])
  }
  channel(0, 'translation', translation)
  const gltf = {
    asset: { version: '2.0', generator: 'Forma / Ajian Motion 6.5 dense tracks' },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones } } },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    animations: [{ samplers, channels }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: position }],
  }
  const data = Buffer.from(JSON.stringify(gltf))
  const json = Buffer.alloc((data.length + 3) & ~3, 32)
  data.copy(json)
  const header = (...ns) => {
    const b = Buffer.alloc(ns.length * 4)
    ns.forEach((v, i) => b.writeUInt32LE(v, i * 4))
    return b
  }
  const bytes = Buffer.concat([
    header(0x46546c67, 2, 28 + json.length + position, json.length, 0x4e4f534a),
    json,
    header(position, 0x004e4942),
    ...blocks,
  ])
  const report = {
    format: 'VRMC_vrm_animation/1.0',
    duration,
    frames: n,
    rotations: values.length,
    translation: 'hips',
    restHipHeightM: nodes[0].translation[1],
    bytes: bytes.length,
    sha256: sha(bytes),
  }
  return { bytes, report }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [src, dest] = process.argv.slice(2)
  if (!src?.endsWith('.json') || !dest?.endsWith('.vrma'))
    throw Error('用法：node tools/motion/ajian-to-vrma.mjs <输入.json> <输出.vrma>')
  const raw = readFileSync(src)
  const { bytes, report } = convertAjian(JSON.parse(raw.toString('utf8')))
  writeFileSync(dest, bytes)
  console.log(
    JSON.stringify(
      { source: basename(src), sourceBytes: raw.length, sourceSha256: sha(raw), ...report },
      null,
      2,
    ),
  )
}
