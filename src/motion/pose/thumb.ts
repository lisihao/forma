import { Quaternion as Q, Vector3 as V } from 'three'
import { basis as frameOf } from './contact'
import type { HumanoidBasis, StandardMotion } from './vrma'

type Frame = { parentWorld: Q; world: Q; limit?: (rotation: Q) => void }

// The wrist-to-middle axis and index side of the knuckles define a palm
// independently of arm elevation, bone roll and left/right naming schemes.
function palm(get: (key: string) => V | undefined) {
  const middle = get('MiddleProximal'),
    index = get('IndexProximal'),
    little = get('LittleProximal')
  if (!middle || !index || !little) return
  const radial = index.clone().sub(little)
  if (middle.clone().cross(radial).lengthSq() < 1e-12) return
  return frameOf(middle, radial)
}

// Limit only the outward swing of an open thumb at its base. Preserve axial
// twist and both downstream flexion tracks. No work on the render clock.
function opposition(palm: Q, axis: V, side: number) {
  const inverse = palm.clone().invert()
  const ray = new V(),
    target = new V(),
    swing = new Q()
  return (q: Q) => {
    ray.copy(axis).applyQuaternion(q).applyQuaternion(inverse).normalize()
    const angle = Math.atan2(ray.y, ray.x)
    // Preserve ordinary opposition. Ease outward swing above 22° towards
    // 37° and gently favour the palm side as the thumb spreads.
    const start = (22 * Math.PI) / 180,
      range = (15 * Math.PI) / 180
    if (angle <= start) return
    const reach = Math.tanh((angle - start) / range)
    const spread = start + range * reach
    const z = ray.z + side * reach * Math.max(0, 0.08 - side * ray.z)
    const r = Math.sqrt(Math.max(0, 1 - z * z))
    target.set(r * Math.cos(spread), r * Math.sin(spread), z)
    swing.setFromUnitVectors(ray.applyQuaternion(palm), target.applyQuaternion(palm))
    q.premultiply(swing)
  }
}

export function calibrateThumbs(m: StandardMotion, basis: HumanoidBasis) {
  const frames = new Map<string, Frame>()
  if (!m.offsets) return frames
  for (const side of ['left', 'right']) {
    const ids = ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'].map((k) => side + k)
    if (!ids.every((id) => m.tracks.some((t) => t.rotation && t.bone === id) && basis.bones.has(id)))
      continue
    const rest = (name: string) => {
      const ref = basis.bones.get(side + name)
      return ref?.offset?.clone().applyQuaternion(ref.parentWorld)
    }
    const source = (name: string) => m.offsets?.get(side + name)
    const from = palm(rest),
      to = palm(source)
    const outgoing = source('ThumbProximal')
    if (!from || !to || !outgoing?.lengthSq()) continue
    // Align only the thumb branch. A child offset measures its parent's
    // actual axis. Cancel each preceding correction in its child so it
    // cannot accumulate down the chain or disturb the wrist and fingers.
    let correction = to.clone().multiply(from.invert())
    for (const [i, key] of ids.entries()) {
      const ref = basis.bones.get(key)!
      const parentWorld = correction.clone().multiply(ref.parentWorld)
      if (i < 2) {
        const next = i ? 'ThumbDistal' : 'ThumbProximal'
        const a = rest(next),
          b = source(next)
        if (a?.lengthSq() && b?.lengthSq())
          correction = new Q()
            .setFromUnitVectors(a.applyQuaternion(correction).normalize(), b.clone().normalize())
            .multiply(correction)
      }
      frames.set(key, {
        parentWorld,
        world: correction.clone().multiply(ref.world),
        limit: i === 0 ? opposition(to, outgoing, side === 'left' ? 1 : -1) : undefined,
      })
    }
  }
  return frames
}
