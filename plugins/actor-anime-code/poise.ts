import { Matrix4, Quaternion, Vector3, type Object3D, type SkinnedMesh } from 'three'
import { rigSpace, type Chain } from '../../src/motion/pose/contact'
import { loadPilotClip, mapping } from '../../src/motion/pose/clips'
import { soleProfile } from '../../src/motion/pose/ground-clip'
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
  // Third-party packs ship a single standard T-pose clip. Derive the virtual
  // reference from the immutable skin bind, never the live actor or camera.
  const reference = () => {
    const world = new Map<Object3D, Quaternion>()
    for (const [node, m] of bind)
      world.set(node, new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(m)))
    for (const [i, [upper, , wrist]] of arms.entries()) {
      const q = new Quaternion().setFromUnitVectors(
        r.rest(wrist).clone().sub(r.rest(upper)).normalize(),
        new Vector3(i ? -1 : 1, 0, 0),
      )
      upper.traverse((n) => world.get(n)?.premultiply(q))
    }
    return {
      bones: new Map(
        Object.entries(mapping).flatMap(([name, key]) => {
          const node = nodes.get(key)
          if (!node) return []
          return [
            [
              name,
              {
                target: key,
                parentWorld: world.get(node.parent!) ?? new Quaternion(),
                world: world.get(node)!,
                // Derive parent-local rest axes from the skin, never a posed hand.
                offset: bind.has(node.parent!)
                  ? r
                      .rest(node)
                      .clone()
                      .sub(r.rest(node.parent!))
                      .applyQuaternion(r.rotation(node.parent!).invert())
                  : undefined,
              },
            ] as const,
          ]
        }),
      ),
      restHip: r.rest(pelvis),
      parentInverse: new Matrix4(),
    }
  }
  async function loadClip(key: string) {
    if (!key.startsWith('vrma:')) return loadPilotClip(key)
    const { loadStandardClip, retarget } = await import('../../src/motion/pose/vrma')
    return retarget(await loadStandardClip(key), reference())
  }
  // Lazily calibrate the actual boot and toe surfaces only for full-body playback.
  let profile: ReturnType<typeof soleProfile> | undefined
  function soleLift(side: number, pitch: number) {
    if (!profile) {
      const boots = model.getObjectByName('Legs') as SkinnedMesh
      const { position, skinIndex } = boots.geometry.attributes
      const points: { k: number; y: number; z: number }[] = [],
        at = new Vector3()
      for (let i = 0; i < position.count; i++) {
        const b = boots.skeleton.bones[skinIndex.getX(i)].name
        if (!/^(foot|ball)_[lr]$/.test(b)) continue
        const k = b.endsWith('_l') ? 0 : 1
        at.fromBufferAttribute(position, i).applyMatrix4(boots.bindMatrix).sub(r.rest(legs[k][2]))
        points.push({ k, y: at.y, z: at.z })
      }
      profile = soleProfile(points)
    }
    return profile(side, pitch)
  }
  return posePlayer({ model, bone, r, legs, arms, pelvis, spine, surface, loadClip, soleLift })
}
