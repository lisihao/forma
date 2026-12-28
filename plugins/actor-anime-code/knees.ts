import { Object3D, Quaternion, Vector3 } from 'three'

/** How far the hollow of the knee is pushed out at a right angle, and the most it may move, in metres. */
const FLESH = 0.046,
  MOST = 0.042
/** How short the cloth in the hollow may get, against its full length. */
const SHORTEST = 0.12

type Knee = {
  calf: Object3D
  middle: Object3D
  hollow: Object3D
  straight: Quaternion
  back: Vector3
  deep: number
}

/**
 * Keeps her knees full when they bend. With thigh and shin alone the cloth behind the knee is drawn in to the joint and the leg goes thin there.
 * `knee_x_0` lies on the joint and turns half as far as the shin; `knee_x_1` lies in the hollow behind it and is pushed out as the limbs close on each other.
 * Call `update` after everything else that moves her legs.
 */
export class Knees {
  private readonly knees: Knee[] = []
  private readonly still = new Quaternion()
  private readonly turn = new Quaternion()

  /** `her` has to stand as she was built: straight legs. */
  constructor(her: Object3D) {
    for (const tag of ['l', 'r']) {
      const find = (name: string): Object3D => {
        const o = her.getObjectByName(name)
        if (o === undefined || o === null) {
          throw new Error('she has no ' + name)
        }
        return o
      }
      const calf = find('calf_' + tag),
        middle = find(`knee_${tag}_0`),
        hollow = find(`knee_${tag}_1`),
        back = hollow.position.clone(),
        deep = back.length()
      this.knees.push({
        calf,
        middle,
        hollow,
        straight: calf.quaternion.clone().invert(),
        back: back.multiplyScalar(1 / deep),
        deep,
      })
    }
  }

  update(): void {
    for (const k of this.knees) {
      this.turn.copy(k.calf.quaternion).multiply(k.straight)
      if (this.turn.w < 0) {
        this.turn.set(-this.turn.x, -this.turn.y, -this.turn.z, -this.turn.w)
      }
      k.middle.quaternion.copy(this.still).slerp(this.turn, 0.5)
      // `w` is the cosine of half the bend; this is one less the cosine of all of it.
      const out = Math.min(MOST, FLESH * 2 * (1 - this.turn.w * this.turn.w))
      k.hollow.position.copy(k.back).multiplyScalar(k.deep + out)
      k.hollow.quaternion.copy(this.still)
      // Between two limbs that close on each other the cloth has less and less room along the leg, or it would slide over itself.
      const half = Math.min(1, this.turn.w),
        room = half - 1.1 * Math.sqrt(1 - half * half)
      k.hollow.scale.set(1, Math.max(SHORTEST, room), 1)
      k.middle.updateMatrixWorld(true)
    }
  }
}
