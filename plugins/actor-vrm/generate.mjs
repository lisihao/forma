// Original procedural VRM 1.0 model. Units are metres; +Y up, face toward +Z.
// Export the VRM rest T-pose. The actor drives the normalized joints at runtime.
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mkdir, writeFile } from 'node:fs/promises'

// GLTFExporter uses the browser FileReader API even for binary buffers.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((v) => {
      this.result = v
      this.onloadend?.()
    })
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((v) => {
      this.result = `data:${blob.type};base64,${Buffer.from(v).toString('base64')}`
      this.onloadend?.()
    })
  }
}
const scene = new THREE.Scene()
const root = new THREE.Group()
root.name = 'Atelier'
scene.add(root)
const bones = [],
  named = {}
function bone(name, parent, pos) {
  const b = new THREE.Bone()
  b.name = name
  b.position.set(...pos)
  parent.add(b)
  named[name] = b
  bones.push(b)
  return b
}
const hips = bone('hips', root, [0, 0.91, 0])
const spine = bone('spine', hips, [0, 0.14, 0])
const chest = bone('chest', spine, [0, 0.18, 0])
const neck = bone('neck', chest, [0, 0.18, 0])
const head = bone('head', neck, [0, 0.1, 0])
for (const [side, s] of [
  ['left', 1],
  ['right', -1],
]) {
  const leg = bone(side + 'UpperLeg', hips, [s * 0.095, -0.025, 0])
  const shin = bone(side + 'LowerLeg', leg, [0, -0.42, 0])
  const foot = bone(side + 'Foot', shin, [0, -0.38, 0])
  bone(side + 'Toes', foot, [0, -0.055, 0.105])
  const shoulder = bone(side + 'Shoulder', chest, [s * 0.12, 0.12, 0])
  const upper = bone(side + 'UpperArm', shoulder, [s * 0.09, 0, 0])
  const lower = bone(side + 'LowerArm', upper, [s * 0.27, 0, 0])
  const hand = bone(side + 'Hand', lower, [s * 0.24, 0, 0])
  for (const [i, finger] of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].entries()) {
    let p = hand
    const names =
      finger === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']
    for (let j = 0; j < 3; j++)
      p = bone(
        side + finger + names[j],
        p,
        j === 0 ? [s * 0.045, finger === 'Thumb' ? -0.025 : 0, (i - 2) * 0.013] : [s * 0.026, 0, 0],
      )
  }
  bone(side + 'Eye', head, [s * 0.034, 0.084, 0.085])
}
root.updateMatrixWorld(true)
const mat = (color, roughness = 0.85, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness })
const materials = [
  mat('#e6b49c'),
  mat('#473029'),
  mat('#f4eee2'),
  mat('#334c4d'),
  mat('#b88a59'),
  mat('#303c45'),
  mat('#52342b'),
  mat('#f6f0df'),
  mat('#35474a'),
  mat('#111d25'),
  mat('#b36869'),
  mat('#b89865', 0.45, 0.45),
]
const [skin, hair, ivory, jacket, trim, trouser, shoe, white, iris, pupil, lip, gold] = materials
const parts = []
function ellipsoid(name, b, center, scale, material, expression) {
  const g = new THREE.SphereGeometry(1, 16, 10)
  g.scale(...scale)
  g.translate(...center)
  add(g, b, material, expression, name)
}
function segment(name, b, a, c, r1, r2, material) {
  const start = new THREE.Vector3(...a),
    end = new THREE.Vector3(...c),
    mid = start.clone().add(end).multiplyScalar(0.5),
    dir = end.clone().sub(start)
  const g = new THREE.CylinderGeometry(r2, r1, dir.length(), 16, 8)
  const gp = g.getAttribute('position')
  for (let i = 0; i < gp.count; i++) {
    const t = gp.getY(i) / dir.length() + 0.5
    const q = 0.91 + 0.09 * Math.sin(Math.PI * Math.max(0, Math.min(1, t)))
    gp.setX(i, gp.getX(i) * q)
    gp.setZ(i, gp.getZ(i) * q)
  }
  g.computeVertexNormals()
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()),
  )
  g.translate(mid.x, mid.y, mid.z)
  add(g, b, material, null, name)
}
function add(g, b, material, expression, name) {
  const p = g.getAttribute('position'),
    n = p.count,
    joint = bones.indexOf(b)
  const indices = new Uint16Array(n * 4),
    weights = new Float32Array(n * 4),
    blink = new Float32Array(n * 3),
    aa = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    indices[i * 4] = joint
    weights[i * 4] = 1
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    // Smooth cross-joint weights in the overlapping cloth around elbows and knees.
    const side = b.name.startsWith('left') ? 'left' : b.name.startsWith('right') ? 'right' : null
    if (
      side &&
      (name === 'upper sleeve' ||
        name === 'lower sleeve' ||
        name === 'upper trousers' ||
        name === 'lower trousers')
    ) {
      const arm = name.includes('sleeve'),
        t = arm ? Math.abs(x) : y
      const upper = side + (arm ? 'UpperArm' : 'UpperLeg'),
        lower = side + (arm ? 'LowerArm' : 'LowerLeg')
      const mix = arm
        ? THREE.MathUtils.clamp((t - 0.43) / 0.08, 0, 1)
        : THREE.MathUtils.clamp((0.53 - t) / 0.08, 0, 1)
      indices[i * 4] = bones.indexOf(named[upper])
      indices[i * 4 + 1] = bones.indexOf(named[lower])
      weights[i * 4] = 1 - mix
      weights[i * 4 + 1] = mix
      if (arm && name === 'upper sleeve' && t < 0.25) {
        const shoulderMix = THREE.MathUtils.clamp((t - 0.145) / 0.105, 0, 1)
        indices[i * 4] = bones.indexOf(named[side + 'Shoulder'])
        indices[i * 4 + 1] = bones.indexOf(named[upper])
        weights[i * 4] = 1 - shoulderMix
        weights[i * 4 + 1] = shoulderMix
      }
    }
    // glTF pads unused influence lanes with joint 0 as well as weight 0.
    for (let j = i * 4; j < i * 4 + 4; j++) if (weights[j] === 0) indices[j] = 0
    if (expression === 'eye') blink[i * 3 + 1] = (1.585 - y) * 0.94
    if (expression === 'mouth') aa[i * 3 + 1] = (y - 1.53) * 5
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4))
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  if (expression) {
    g.morphAttributes.position = [
      new THREE.Float32BufferAttribute(blink, 3),
      new THREE.Float32BufferAttribute(aa, 3),
    ]
    g.morphTargetsRelative = true
  }
  g.userData.name = name
  parts.push({ g, material, expression })
}
// Garments are sculpted as overlapping, softly rounded panels, with seams and buttons.
ellipsoid('pelvis', hips, [0, 0.935, 0], [0.172, 0.095, 0.102], trouser)
// Tailor the jacket around the hips, waist, shoulders and collar in section.
// The depth tapers separately at the shoulder, so the silhouette also reads in profile.
const jacketProfile = [
  [0, 0.87],
  [0.196, 0.87],
  [0.198, 0.882],
  [0.183, 0.978],
  [0.159, 1.059],
  [0.163, 1.108],
  [0.182, 1.21],
  [0.186, 1.29],
  [0.2, 1.355],
  [0.16, 1.391],
  [0.081, 1.417],
  [0, 1.427],
]
const coat = new THREE.LatheGeometry(
  jacketProfile.map(([r, y]) => new THREE.Vector2(r, y)),
  32,
)
const cloth = coat.getAttribute('position')
for (let i = 0; i < cloth.count; i++) {
  const depth = cloth.getY(i) > 1.34 ? 0.49 : 0.61
  cloth.setZ(i, cloth.getZ(i) * depth)
}
coat.computeVertexNormals()
// The collapsed rings have a degenerate edge at the cut in the lathe.
// Supply a cap normal on both sides of that seam.
const coatNormals = coat.getAttribute('normal')
for (let i = 0; i < cloth.count; i++) {
  if (Math.hypot(cloth.getX(i), cloth.getZ(i)) < 1e-6)
    coatNormals.setXYZ(i, 0, cloth.getY(i) < 1 ? -1 : 1, 0)
}
add(coat, spine, jacket, null, 'tailored coat')
ellipsoid('stand collar', neck, [0, 1.425, 0], [0.075, 0.041, 0.067], jacket)
ellipsoid('collar piping', neck, [0, 1.444, 0.003], [0.077, 0.009, 0.069], trim)
ellipsoid('neck', neck, [0, 1.445, 0], [0.052, 0.075, 0.052], skin)
ellipsoid('face', head, [0, 1.585, 0], [0.103, 0.137, 0.087], skin)
ellipsoid('hair cap', head, [0, 1.672, -0.016], [0.11, 0.084, 0.087], hair)
ellipsoid('hair back', head, [0, 1.572, -0.065], [0.112, 0.15, 0.05], hair)
ellipsoid('fringe sweep', head, [-0.035, 1.673, 0.052], [0.075, 0.037, 0.039], hair)
ellipsoid('fringe tip', head, [0.038, 1.655, 0.069], [0.041, 0.036, 0.022], hair)
for (const s of [-1, 1]) {
  ellipsoid('hair side', head, [s * 0.092, 1.59, 0.007], [0.024, 0.09, 0.052], hair)
  ellipsoid('ear', head, [s * 0.104, 1.586, 0], [0.019, 0.031, 0.018], skin)
  ellipsoid('eye white', head, [s * 0.039, 1.585, 0.08], [0.027, 0.014, 0.011], white, 'eye')
  ellipsoid('iris', head, [s * 0.039, 1.585, 0.089], [0.012, 0.012, 0.006], iris, 'eye')
  ellipsoid('pupil', head, [s * 0.039, 1.585, 0.094], [0.0055, 0.008, 0.003], pupil, 'eye')
  ellipsoid('eye glint', head, [s * 0.035, 1.59, 0.097], [0.003, 0.003, 0.002], white, 'eye')
  ellipsoid('brow', head, [s * 0.039, 1.617, 0.08], [0.026, 0.0035, 0.003], hair)
  ellipsoid('collar overlap', chest, [s * 0.04, 1.405, 0.065], [0.041, 0.022, 0.015], jacket)
  const side = s === 1 ? 'left' : 'right'
  ellipsoid(
    'shoulder cap',
    named[side + 'Shoulder'],
    [s * 0.175, 1.35, 0],
    [0.067, 0.068, 0.067],
    jacket,
  )
  segment(
    'upper sleeve',
    named[side + 'UpperArm'],
    [s * 0.145, 1.35, 0],
    [s * 0.49, 1.35, 0],
    0.073,
    0.055,
    jacket,
  )
  segment(
    'lower sleeve',
    named[side + 'LowerArm'],
    [s * 0.45, 1.35, 0],
    [s * 0.7, 1.35, 0],
    0.055,
    0.037,
    jacket,
  )
  ellipsoid('cuff', named[side + 'LowerArm'], [s * 0.695, 1.35, 0], [0.025, 0.043, 0.042], ivory)
  ellipsoid('hand', named[side + 'Hand'], [s * 0.75, 1.35, 0], [0.059, 0.031, 0.036], skin)
  for (let i = 0; i < 4; i++)
    ellipsoid(
      'finger',
      named[side + ['Index', 'Middle', 'Ring', 'Little'][i] + 'Proximal'],
      [s * (0.79 + (i === 1 ? 0.006 : 0)), 1.35, (i - 1.5) * 0.015],
      [0.046 - (i === 3 ? 0.009 : 0), 0.009, 0.007],
      skin,
    )
  ellipsoid(
    'thumb',
    named[side + 'ThumbMetacarpal'],
    [s * 0.75, 1.318, 0.033],
    [0.037, 0.011, 0.012],
    skin,
  )
  segment(
    'upper trousers',
    named[side + 'UpperLeg'],
    [s * 0.095, 0.91, 0],
    [s * 0.095, 0.49, 0],
    0.09,
    0.072,
    trouser,
  )
  segment(
    'lower trousers',
    named[side + 'LowerLeg'],
    [s * 0.095, 0.49, 0],
    [s * 0.095, 0.105, 0],
    0.071,
    0.052,
    trouser,
  )
  ellipsoid('shoe', named[side + 'Foot'], [s * 0.095, 0.053, 0.042], [0.068, 0.053, 0.13], shoe)
  ellipsoid('sole', named[side + 'Foot'], [s * 0.095, 0.009, 0.045], [0.07, 0.009, 0.13], pupil)
}
ellipsoid('nose', head, [0, 1.563, 0.092], [0.012, 0.019, 0.013], skin)
ellipsoid('lip', head, [0, 1.53, 0.086], [0.025, 0.004, 0.004], lip, 'mouth')
ellipsoid('mouth opening', head, [0, 1.53, 0.09], [0.018, 0.0015, 0.002], pupil, 'mouth')
for (let i = 0; i < 4; i++) {
  const y = 1.15 + i * 0.062
  const z = [0.103, 0.108, 0.111, 0.1][i]
  ellipsoid('frog knot', chest, [0.044, y, z], [0.021, 0.004, 0.005], trim)
  ellipsoid('frog button', chest, [0.044, y, z + 0.005], [0.006, 0.006, 0.004], gold)
}
ellipsoid('jacket hem', spine, [0, 0.88, 0], [0.2, 0.009, 0.122], trim)
// Merge compatible material and expression surfaces. Expression data exists only on facial meshes.
const skeleton = new THREE.Skeleton(bones)
const groups = new Map()
for (const part of parts) {
  const key = materials.indexOf(part.material) + ':' + (part.expression || '')
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(part)
}
const expressionNodes = { eye: [], mouth: [] }
let meshId = 0
for (const group of groups.values()) {
  const geometry = mergeGeometries(group.map((p) => p.g))
  geometry.morphTargetsRelative = !!group[0].expression
  const mesh = new THREE.SkinnedMesh(geometry, group[0].material)
  mesh.name = 'Surface' + meshId++
  scene.add(mesh)
  mesh.bind(skeleton)
  if (group[0].expression) {
    mesh.morphTargetDictionary = { blink: 0, aa: 1 }
    mesh.morphTargetInfluences = [0, 0]
    expressionNodes[group[0].expression].push(mesh.name)
  }
}
root.updateMatrixWorld(true)
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true })
const bytes = Buffer.from(glb)
const jsonLen = bytes.readUInt32LE(12)
const json = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLen).trim())
const find = (name) => {
  const i = json.nodes.findIndex((n) => n.name === name)
  if (i < 0) throw Error(`Missing node ${name}`)
  return i
}
json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), 'VRMC_vrm'])]
json.extensions = {
  ...(json.extensions || {}),
  VRMC_vrm: {
    specVersion: '1.0',
    meta: {
      name: 'Atelier',
      version: '1.0',
      authors: ['Forma'],
      licenseUrl: 'https://vrm.dev/licenses/1.0/',
      avatarPermission: 'everyone',
      commercialUsage: 'corporation',
      creditNotation: 'required',
      otherLicenseUrl: 'https://github.com/lisihao/forma/blob/main/LICENSE',
      allowRedistribution: true,
      modification: 'allowModificationRedistribution',
    },
    humanoid: {
      humanBones: Object.fromEntries(Object.keys(named).map((name) => [name, { node: find(name) }])),
    },
    expressions: {
      preset: {
        blink: {
          morphTargetBinds: expressionNodes.eye.map((name) => ({
            node: find(name),
            index: 0,
            weight: 1,
          })),
        },
        aa: {
          morphTargetBinds: expressionNodes.mouth.map((name) => ({
            node: find(name),
            index: 1,
            weight: 1,
          })),
        },
      },
    },
  },
}
const jsonBytes = Buffer.from(JSON.stringify(json))
const padded = Buffer.alloc(Math.ceil(jsonBytes.length / 4) * 4, 0x20)
jsonBytes.copy(padded)
const bin = bytes.subarray(20 + jsonLen)
const out = Buffer.alloc(12 + 8 + padded.length + bin.length)
out.write('glTF', 0)
out.writeUInt32LE(2, 4)
out.writeUInt32LE(out.length, 8)
out.writeUInt32LE(padded.length, 12)
out.write('JSON', 16)
padded.copy(out, 20)
bin.copy(out, 20 + padded.length)
const folder = new URL('../../public/plugins/actor-vrm/', import.meta.url)
await mkdir(folder, { recursive: true })
await writeFile(new URL('atelier.vrm', folder), out)
console.log(`Atelier: ${out.length} bytes; ${bones.length} bones; ${parts.length} parts`)
