import { Matrix4, type Object3D, type SkinnedMesh } from 'three'
import { rigSpace, type Chain } from '../../src/motion/pose/contact'
import { loadPilotClip } from '../../src/motion/pose/clips'
import { posePlayer } from '../../src/motion/pose/player'

export function poise(model: Object3D) {
  const skeleton = (model.getObjectByName('Torso') as SkinnedMesh).skeleton
  const nodes = new Map<string, Object3D>()
  const bind = new Map<Object3D, Matrix4>()
  skeleton.bones.forEach((b, i) => {
    nodes.set(b.name, b)
    bind.set(b, skeleton.boneInverses[i].clone().invert())
  })
  const bone = (key: string) => {
    const b = nodes.get(key)
    if (!b) throw Error('无法匹配人形骨骼 ' + key)
    return b
  }
  const chains = (names: string[]) =>
    ['l', 'r'].map((s) => names.map((n) => bone(n + '_' + s)) as Chain)
  const r = rigSpace(model, bind)
  const legs = chains(['thigh', 'calf', 'foot', 'ball'])
  const arms = chains(['upperarm', 'lowerarm', 'hand', 'middle_01'])
  // Offsets in metres, measured on the inside of the gloves and the trouser
  // surface. They belong to this costume/rig, not to all humanoids.
  const surface = {
    kneeRadius: 0.069,
    glovePad: 0.015,
    back: 0.016,
    overlap: [0.016, -0.003, -0.013] as const,
  }
  const pelvis = bone('pelvis')
  const spine = ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'].map(bone)
  return posePlayer({ model, bone, r, legs, arms, pelvis, spine, surface, loadClip: loadPilotClip })
}
