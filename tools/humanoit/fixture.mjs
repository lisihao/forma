// Local interoperability fixture only. Repack Forma's own clothed Atelier
// model as glTF 2.0 with neutral humanoid joint names. No external assets.
import { readFileSync } from 'node:fs'
const roles = {
  hips: 'pelvis',
  spine: 'spine_01',
  chest: 'spine_04',
  neck: 'neck_01',
  UpperArm: 'upperarm',
  LowerArm: 'lowerarm',
  Hand: 'hand',
  Shoulder: 'clavicle',
  UpperLeg: 'thigh',
  LowerLeg: 'calf',
  Foot: 'foot',
  Toes: 'ball',
}
export function privateFixture(change = () => {}) {
  const bytes = readFileSync(new URL('../../public/plugins/actor-vrm/atelier.vrm', import.meta.url))
  const end = 20 + bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.subarray(20, end).toString())
  delete doc.extensions
  delete doc.extensionsUsed
  delete doc.extensionsRequired
  doc.asset.generator = 'Forma Synthetic Rig · private-canary-7194'
  for (const node of doc.nodes) {
    const key = node.name ?? ''
    if (roles[key]) node.name = roles[key]
    const pair = /^(left|right)(.+)$/.exec(key)
    if (!pair) continue
    const side = pair[1][0],
      part = pair[2]
    if (part === 'Eye') node.name = 'FACIAL_' + side.toUpperCase() + '_Eye'
    if (roles[part]) node.name = roles[part] + '_' + side
    const match = /^(Thumb|Index|Middle|Ring|Little)(Metacarpal|Proximal|Intermediate|Distal)$/.exec(
      part,
    )
    if (match) {
      const index =
        match[1] === 'Thumb'
          ? ['Metacarpal', 'Proximal', 'Distal']
          : ['Proximal', 'Intermediate', 'Distal']
      const finger = match[1] === 'Little' ? 'pinky' : match[1].toLowerCase()
      node.name = finger + '_0' + (1 + index.indexOf(match[2])) + '_' + side
    }
  }
  change(doc)
  const json = Buffer.from(JSON.stringify(doc))
  const body = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
  const prefix = Buffer.from(bytes.subarray(0, 20))
  prefix.writeUInt32LE(body.length, 12)
  prefix.writeUInt32LE(20 + body.length + bytes.length - end, 8)
  return Buffer.concat([prefix, body, bytes.subarray(end)])
}
