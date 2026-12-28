import { Mesh, Object3D, Quaternion, Vector2, Vector3 } from 'three'

/**
 * Swinging hair and cloth. Each strand is a chain of bones. Every joint is a damped spring that pulls towards where the animated body
 * would hold it, trails behind in the air, and slides off the body's volumes.
 */

/** A round volume of the body between two joints. `tip` is its radius at `b`, if it narrows. */
export type Limb = { a: Object3D; b: Object3D; r: number; tip?: number }
export type Swing = {
  /** Bones are named `<chain>_0`, `<chain>_1`, …; the last only marks the tip. */
  chains: string[]
  /** Radians per second at the root and at the tip. Lower swings wider and slower. */
  stiff: number
  loose: number
  /** 1 stops without swinging past. */
  damping: number
  /** How much moving air pushes it, and how much of a sudden start or stop it feels. */
  air: number
  inertia: number
  /** Pull towards the true down when the body leans, in m/s². */
  weight: number
  /** The furthest one joint may turn away from where it is held, in radians. */
  limit: number
  /**
   * For chains that hang in a ring, a skirt: the limbs inside it. The cloth is laid over them however far they swing, `clear` away at its
   * hem and closer at the waist. */
  inside?: Limb[]
  clear?: number
  /** The skirt is open in front: its first and last chain are no neighbours, and none may pass the one beside it, or the cloth would fold inside out. */
  open?: boolean
  /** What the cloth has to stay inside of, `spare` away: the staff she carries across it. */
  outside?: Limb[]
  spare?: number
  /** Chains of an earlier swing that this one lies on: whatever lifts them lifts it as far. */
  over?: string[]
  /** One-sided stops for the hair down her back, in metres along the chest's forward axis, one per joint. */
  guide?: { depth: number[] }
  /**
   * For the locks that hang down before her and lie on her chest. `on` is what they lie on. Then for each joint: `hold`, whether it keeps its place on her
   * chest (1) or goes with her head (0); `loose`, how far it may come off what it lies on; and `aside`, how far it may slide to either side, in metres. */
  lies?: { on: Mesh; hold: number[]; loose: number[]; aside: number[] }
  /** The glove that hangs over the opposite flap. */
  glove?: Object3D
}

type Strand = {
  parent: Object3D
  bones: Object3D[]
  swing: Swing
  rest: Quaternion[]
  reach: Vector3[]
  length: number[]
  /** Joint places and speeds, relative to her feet and to how fast she travels. */
  at: Vector3[]
  speed: Vector3[]
  upright: Quaternion
  /**
   * The middle of its ring, in the space of `parent`, the way out from there in the pose it was made in, the angle of each bone from straight down
   * in that pose, and how far it is lifted. */
  hub: Vector3
  out: Vector3
  made: number[]
  lift: number[]
  /** `lift` of the chains on either side of it in its ring. */
  beside: number[][]
  /** `lift` of the chains it lies on. */
  under: number[][]
  /** In an open skirt: the way to the end of each bone from the chain beside it, nearer to the middle of the row, in the pose it was made in. */
  apart: Vector3[]
  /** Resting distance left of the spine and position in the row of chains. */
  across: number[]
  row: number
  /**
   * For a lock that lies on her chest, in the pose it was made in: how each bone stood in the room, the way from her chest to each joint, and how far before
   * what it lies on the middle and the end of each bone were. */
  stood: Quaternion[]
  place: Vector3[]
  before: number[][]
}

/** Limbs are felt as a row of balls, this many to each. */
const BEADS = 8,
  BARS = 28
/** A limb lifts a chain fully up to the first angle to its side, and less and less up to the second: the cloth between two chains has to clear it too. */
const FULL = Math.cos(0.56),
  NONE = Math.cos(1.2)
/** Between two chains the cloth runs straight across, a little nearer to the limb than at the chains. This makes up for it. */
const ACROSS = 1.09
/** Cloth lifted to this angle from straight down goes no higher. */
const HIGHEST = 1.5
/** How much of the lift of one bone the next one keeps, as cloth does not fold sharply, and how fast lifted cloth sinks back. */
const KEEP = 0.35,
  SINK = 13
/** A lifted chain takes the two beside it along by this share of its lift, so that the cloth between them never folds over itself. */
const SHARE = 0.42
/** Chains of an open skirt keep at least this share of the way that lies between them. */
const APART = 0.74
/** What lies on a lifted chain and is longer than it falls again past its end, and keeps this share of the lift. */
const FALL = 0.5
/** At the waist the cloth is gathered: the first bone keeps this share of the gap. */
const GATHER = 0.8
/** The most that a lock's bed may sink and rise under it as it slides over her chest, in metres. */
const DIP = 0.02,
  RISE = 0.045
/** So far, in metres, her head may carry a lock off its place on her chest before that begins to slide along, and until it does so freely. */
const SLIPS = [0.035, 0.095]
/** What hangs further than this before her, beside her neck, does not lie on anything: over her shoulder it may come this near. */
const CLOSE = 0.022
/** Where along each of its bones it is kept from sinking in. */
const PARTS = [0.5, 1]
/** The last bone's cloth is this much longer than the bone. */
const HEM = 1.15

const chestAt = new Vector3()
const forward = new Vector3()
const left = new Vector3()
const towards = new Quaternion()
const side = new Vector3()
const hand = new Vector3()
const nextTurn = new Quaternion()
const DOWN = new Vector3(0, -1, 0)
const base = new Vector3()
const here = new Vector3()
const goal = new Vector3()
const dir = new Vector3()
const push = new Vector3()
const breeze = new Vector3()
const down = new Vector3()
const q = new Quaternion()
const above = new Quaternion()
const held = new Quaternion()
const combed = new Quaternion()
const arc = new Quaternion()
const from = new Vector3()
const to = new Vector3()
const placed = new Quaternion()
const lifted = new Quaternion()
const up = new Vector3()
const out = new Vector3()
const hinge = new Vector3()
/** Where the bone being laid begins: distance from the middle of the ring, and height. */
const root = new Vector2()
/**
 * The balls that can touch one chain, five numbers each: distance from the middle of the ring, height, radius, how much they matter to this
 * chain, and 1 for the ball at the top of a limb.
 */
const near: number[] = []
/** All the ribs on one pelvis test the same leg samples, each along its own outward axis. */
const samples: number[] = []
/** The balls that hold one chain in, four numbers each: distance from the middle of the ring, height, radius, and how much they matter to it. */
const bars: number[] = []

/**
 * How far forward her chest and what she wears on it reach, seen from the front: a grid of depths from the middle of her chest in the pose she was made in.
 * It is measured once on the model itself, so that the locks lie on whatever is there.
 */
class Relief {
  private readonly depth: number[] = []
  constructor(on: Mesh, from: Vector3) {
    const at = on.geometry.getAttribute('position')
    if (at === undefined) {
      throw new Error('no places in ' + on.name)
    }
    for (let i = 0; i < WIDE * HIGH; i++) {
      this.depth.push(NOTHING)
    }
    const p = new Vector3()
    for (let i = 0; i < at.count; i++) {
      p.set(at.getX(i), at.getY(i), at.getZ(i)).applyMatrix4(on.matrixWorld).sub(from)
      const x = Math.round((p.x + SIDEWAYS) / CELL),
        y = Math.round((p.y - LOWEST) / CELL)
      if (x >= 0 && x < WIDE && y >= 0 && y < HIGH) {
        this.depth[y * WIDE + x] = Math.max(this.depth[y * WIDE + x], p.z)
      }
    }
    // As wide as a lock, it bridges small hollows and rides up on an edge softly.
    for (let turn = 0; turn < 3; turn++) {
      const was = this.depth.slice()
      for (let y = 1; y + 1 < HIGH; y++) {
        for (let x = 1; x + 1 < WIDE; x++) {
          let sum = 0
          for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
              sum += was[(y + j) * WIDE + x + i] * (2 - Math.abs(i)) * (2 - Math.abs(j))
            }
          }
          this.depth[y * WIDE + x] = sum / 16
        }
      }
    }
  }
  at(x: number, y: number): number {
    const u = Math.max(0, Math.min(WIDE - 1.001, (x + SIDEWAYS) / CELL)),
      v = Math.max(0, Math.min(HIGH - 1.001, (y - LOWEST) / CELL)),
      i = Math.floor(u),
      j = Math.floor(v),
      k = j * WIDE + i,
      a = u - i,
      b = v - j
    return (
      (this.depth[k] * (1 - a) + this.depth[k + 1] * a) * (1 - b) +
      (this.depth[k + WIDE] * (1 - a) + this.depth[k + WIDE + 1] * a) * b
    )
  }
}
/** Its cells in metres, how far it reaches to either side and down, how many cells that are, and the depth where there is nothing. */
const CELL = 0.008,
  SIDEWAYS = 0.16,
  LOWEST = -0.1,
  WIDE = 41,
  HIGH = 48,
  NOTHING = -0.06

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export class Springs {
  private readonly strands: Strand[] = []
  /** Chains and the one beside each that it may not pass, from the middle of a skirt outward. */
  private readonly edges: Strand[][] = []
  private readonly ends = new Map<Limb, number[]>()
  private readonly travel = new Vector3()
  private ready = false
  private maxSpeed = 0
  private maxDisplacement = 0
  private hairSwing = 0
  private hemSwing = 0
  private readonly chestRest = new Quaternion()
  private readonly chest: Object3D
  private readonly reliefs = new Map<Mesh, Relief>()

  /** Build while the model still stands in the pose it was made in. */
  constructor(model: Object3D, swings: Swing[], chest: Object3D) {
    model.updateMatrixWorld(true)
    this.chest = chest
    chest.getWorldPosition(chestAt)
    chest.getWorldQuaternion(this.chestRest).invert()
    for (const swing of swings) {
      for (const l of [...(swing.inside ?? []), ...(swing.outside ?? [])]) {
        this.ends.set(l, [0, 0, 0, 0, 0, 0])
      }
      if (swing.lies !== undefined && !this.reliefs.has(swing.lies.on)) {
        this.reliefs.set(swing.lies.on, new Relief(swing.lies.on, chestAt))
      }
      const middle = new Vector3()
      for (const name of swing.chains) {
        middle.addScaledVector(
          model.getObjectByName(name + '_0')!.getWorldPosition(from),
          1 / swing.chains.length,
        )
      }
      const ring: Strand[] = []
      for (const name of swing.chains) {
        const bones: Object3D[] = []
        for (let i = 0; ; i++) {
          const b = model.getObjectByName(`${name}_${i}`)
          if (b === undefined || b === null) {
            break
          }
          bones.push(b)
        }
        if (bones.length < 2) {
          throw new Error('no chain called ' + name)
        }
        const parent = bones[0].parent
        if (parent === undefined || parent === null) {
          throw new Error(name + ' hangs on nothing')
        }
        const n = bones.length - 1,
          grown = parent.getWorldScale(new Vector3()).x,
          strand: Strand = {
            parent,
            bones,
            swing,
            rest: [],
            reach: [],
            length: [],
            at: [],
            speed: [],
            upright: parent.getWorldQuaternion(new Quaternion()).invert(),
            hub: parent.worldToLocal(middle.clone()),
            out: bones[n]
              .getWorldPosition(new Vector3())
              .sub(bones[0].getWorldPosition(from))
              .setY(0)
              .normalize(),
            made: [],
            lift: [],
            beside: [],
            under: [],
            apart: [],
            row: ring.length,
            across: [],
            stood: [],
            place: [],
            before: [],
          }
        for (let i = 0; i < n; i++) {
          strand.rest.push(bones[i].quaternion.clone())
          strand.reach.push(bones[i + 1].position.clone().multiplyScalar(grown))
          strand.length.push(bones[i + 1].position.length() * grown)
          strand.at.push(new Vector3())
          strand.speed.push(new Vector3())
          strand.lift.push(0)
          bones[i + 1].getWorldPosition(dir)
          strand.across.push(dir.x - chestAt.x)
          dir.sub(bones[i].getWorldPosition(from))
          strand.made.push(Math.atan2(dir.dot(strand.out), -dir.y))
        }
        if (swing.lies !== undefined) {
          const relief = this.reliefs.get(swing.lies.on)!,
            place = strand.place
          for (const b of bones) {
            place.push(b.getWorldPosition(new Vector3()).sub(chestAt))
            strand.stood.push(b.getWorldQuaternion(new Quaternion()))
          }
          for (let i = 0; i < n; i++) {
            strand.before.push(
              PARTS.map((t: number): number => {
                const p = from.lerpVectors(place[i], place[i + 1], t)
                return Math.min(CLOSE, p.z - relief.at(p.x, p.y))
              }),
            )
          }
        }
        this.strands.push(strand)
        ring.push(strand)
      }
      if (swing.inside !== undefined) {
        ring.forEach((k: Strand, i: number): void => {
          k.beside.push(
            ring[(i + 1) % ring.length].lift,
            ring[(i + ring.length - 1) % ring.length].lift,
          )
        })
      }
      if (swing.open === true) {
        const mid = (ring.length - 1) / 2
        for (const [i, k] of ring.entries()) {
          if (Math.abs(i - mid) < 1) {
            continue
          }
          const inner = ring[i < mid ? i + 1 : i - 1]
          for (let j = 1; j < k.bones.length; j++) {
            k.apart.push(
              k.bones[j].getWorldPosition(new Vector3()).sub(inner.bones[j].getWorldPosition(from)),
            )
          }
          this.edges.push([k, inner])
        }
        this.edges.sort(
          (a: Strand[], b: Strand[]): number =>
            Math.abs(ring.indexOf(a[0]) - mid) - Math.abs(ring.indexOf(b[0]) - mid),
        )
      }
      for (const name of swing.over ?? []) {
        const below = this.strands.find((k: Strand): boolean => k.bones[0].name === name + '_0')
        if (below === undefined) {
          throw new Error('no chain called ' + name)
        }
        for (const k of ring) {
          k.under.push(below.lift)
        }
      }
    }
  }

  reset(): void {
    this.ready = false
    this.travel.set(0, 0, 0)
    this.maxSpeed = this.maxDisplacement = this.hairSwing = this.hemSwing = 0
    for (const strand of this.strands) {
      strand.lift.fill(0)
      for (let i = 0; i < strand.at.length; i++) {
        strand.bones[i].quaternion.copy(strand.rest[i])
        strand.speed[i].set(0, 0, 0)
      }
    }
  }

  diagnostics(): { hairSwing: number; hemSwing: number; maxSpeed: number; maxDisplacement: number } {
    return {
      hairSwing: this.hairSwing,
      hemSwing: this.hemSwing,
      maxSpeed: this.maxSpeed,
      maxDisplacement: this.maxDisplacement,
    }
  }

  /** `feet` is where she stands and `velocity` how she travels. `gust` blows everything outward for a moment. */
  update(feet: Vector3, velocity: Vector3, gust: number, clock: number, dt: number, wind = true): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return
    }
    this.maxSpeed = this.maxDisplacement = this.hairSwing = this.hemSwing = 0
    const previous = new Vector3()
    const h = Math.min(dt, 0.05),
      steps = Math.max(1, Math.ceil(h / 0.0085)),
      s = h / steps
    this.ends.forEach((e: number[], l: Limb): void => {
      l.a.getWorldPosition(from)
      l.b.getWorldPosition(to)
      e[0] = from.x - feet.x
      e[1] = from.y - feet.y
      e[2] = from.z - feet.z
      e[3] = to.x - feet.x
      e[4] = to.y - feet.y
      e[5] = to.z - feet.z
    })
    this.chest.getWorldPosition(chestAt).sub(feet)
    this.chest.getWorldQuaternion(towards).multiply(this.chestRest)
    forward.set(0, 0, 1).applyQuaternion(towards)
    left.set(1, 0, 0).applyQuaternion(towards)
    push.copy(velocity).sub(this.travel)
    // Jumps and landings lift hair and hems only a little.
    push.y *= 0.35
    this.travel.copy(velocity)
    for (const k of this.strands) {
      const w = k.swing,
        n = k.at.length,
        lies = w.lies,
        relief = lies === undefined ? undefined : this.reliefs.get(lies.on)
      k.parent.getWorldQuaternion(above)
      if (w.guide !== undefined) {
        combed.copy(above)
      }
      // The pull of true down, less the down it was made with, turned along with the body.
      down
        .copy(DOWN)
        .applyQuaternion(held.copy(above).multiply(k.upright))
        .sub(DOWN)
        .multiplyScalar(-w.weight)
      k.bones[0].getWorldPosition(base).sub(feet)
      const laid = w.inside !== undefined || w.over !== undefined
      if (laid) {
        this.feel(k, w.inside ?? [], feet)
      }
      for (let i = 0; i < n; i++) {
        const x = k.at[i],
          v = k.speed[i],
          tip = n === 1 ? 1 : i / (n - 1),
          stiff = w.stiff + (w.loose - w.stiff) * tip,
          free = 0.35 + 0.65 * tip,
          r = k.length[i]
        previous.copy(x)
        held.copy(above).multiply(k.rest[i])
        // A bend over the collar should not send the whole length straight out. More than this at her back, and it hangs stiff.
        if (w.guide !== undefined) {
          held.slerp(combed.multiply(k.rest[i]), 0.1)
        }
        goal.copy(k.reach[i]).applyQuaternion(held)
        let slip = 0
        if (lies !== undefined) {
          // What lies on her chest stays there when she turns or bows her head. Only when she looks far over her shoulder it slides along, or it
          // would be drawn across her cheek.
          dir
            .copy(k.place[i + 1])
            .applyQuaternion(towards)
            .add(chestAt)
            .sub(base)
          const ahead = goal.dot(forward) - dir.dot(forward),
            beside = goal.dot(left) - dir.dot(left)
          slip = smooth(SLIPS[0], SLIPS[1], Math.hypot(ahead, beside))
          const hold = lies.hold[i] * (1 - 0.4 * slip)
          held.slerp(q.copy(towards).multiply(k.stood[i]), hold)
          goal.copy(k.reach[i]).applyQuaternion(held).lerp(dir, hold).setLength(r)
        }
        goal.add(base)
        if (!this.ready) {
          x.copy(goal)
          v.set(0, 0, 0)
        }
        v.addScaledVector(push, -w.inertia * free)
        // A light wind that never quite repeats, and the air she runs through.
        const p = clock * 1.15 + goal.x * 3.1 + goal.z * 2.3 - goal.y * 1.7
        breeze.set(
          Math.sin(p) * 0.46 + Math.sin(p * 2.3 + 1.0) * 0.2 + 0.16,
          Math.sin(p * 1.4) * 0.08,
          Math.cos(p * 0.8) * 0.28,
        )
        if (!wind) {
          breeze.set(0, 0, 0)
        }
        breeze.x -= velocity.x
        breeze.y -= velocity.y * 0.3
        breeze.z -= velocity.z
        if (gust > 0.01) {
          const l = Math.max(0.05, Math.hypot(goal.x, goal.z))
          breeze.x += (goal.x / l) * gust * 5.0
          breeze.z += (goal.z / l) * gust * 5.0
          breeze.y += gust * 1.6
        }
        for (let c = 0; c < steps; c++) {
          dir
            .copy(goal)
            .sub(x)
            .multiplyScalar(stiff * stiff)
            .addScaledVector(v, -2 * w.damping * stiff)
            .addScaledVector(breeze, w.air * free)
            .addScaledVector(down, free)
          v.addScaledVector(dir, s)
          here.copy(x).addScaledVector(v, s)
          // Its length never changes, and it bends only so far.
          here.sub(base).normalize()
          dir
            .copy(goal)
            .sub(base)
            .multiplyScalar(1 / r)
          const bend = Math.acos(Math.max(-1, Math.min(1, dir.dot(here))))
          if (bend > w.limit) {
            here.lerp(dir, 1 - w.limit / bend).normalize()
          }
          if (w.guide !== undefined) {
            this.comb(k, i, w.guide.depth[i])
          }
          if (lies !== undefined && relief !== undefined) {
            this.rest(k, i, relief, lies.loose[i], lies.aside[i] + 0.012 * slip)
          }
          here.multiplyScalar(r).add(base)
          v.copy(here)
            .sub(x)
            .multiplyScalar(1 / s)
          x.copy(here)
        }
        if (this.ready) {
          this.maxDisplacement = Math.max(this.maxDisplacement, previous.distanceTo(x))
        }
        this.maxSpeed = Math.max(this.maxSpeed, v.length())
        const swing = x.distanceTo(goal)
        if (k.bones[0].name.startsWith('hair')) {
          this.hairSwing = Math.max(this.hairSwing, swing)
        } else if (k.bones[0].name.startsWith('coat')) {
          this.hemSwing = Math.max(this.hemSwing, swing)
        }
        // Turn the bone from where it was held to where it swings.
        dir.copy(k.reach[i]).applyQuaternion(held).normalize()
        here.copy(x).sub(base).normalize()
        base.copy(x)
        arc.setFromUnitVectors(dir, here)
        q.copy(arc).multiply(held)
        if (!laid) {
          k.bones[i].quaternion.copy(above.invert()).multiply(q)
        } else {
          // It swings as if nothing were inside it. Only what is drawn is lifted, so the limbs never shake it.
          lifted.setFromAxisAngle(hinge, this.lay(k, i, dt)).multiply(q)
          k.bones[i].quaternion.copy(placed.invert()).multiply(lifted)
          placed.copy(lifted)
        }
        above.copy(q)
      }
    }
    for (const [k, inner] of this.edges) {
      this.part(k, inner)
    }
    this.ready = true
  }

  /** Keep a swinging joint in the half-space outside the cloth. Project on the circle of
   * contact so restoring the length cannot send the hair back through the shoulder. */
  private comb(k: Strand, i: number, depth: number): void {
    const r = k.length[i],
      x = k.across[i]
    side.copy(base).sub(chestAt)
    const along = side.dot(left),
      drift = along + r * here.dot(left) - x
    // When she leans into a dash her arms sweep back beside the hair. Let
    // the outside strands trail between them rather than over the sleeves.
    const outside = (k.row === 0 || k.row === k.swing.chains.length - 1) && drift * x > 0
    // How far aside a joint may swing, more toward the tip.
    const room = outside ? 0.016 + i * 0.02 : 0.032 + i * 0.045
    if (Math.abs(drift) > room) {
      here.addScaledVector(left, (Math.sign(drift) * room - drift) / r).normalize()
    }
    // On the inside of the curve the chest is deeper. The two outer ribs carry
    // the short blue locks as well, right over the turned-up collar.
    if (i < 2) {
      depth -= smooth(0.18, 0.54, -forward.y) * 0.022
    }
    const stop = (depth - side.dot(forward)) / r
    if (here.dot(forward) > stop) {
      this.level(stop)
    }
  }

  /** Lays a bone on her chest: as far before it as it was made, wherever it slides to, and at its end `loose` more at most. */
  private rest(k: Strand, i: number, relief: Relief, loose: number, aside: number): void {
    const r = k.length[i],
      place = k.place[i + 1]
    side.copy(base).sub(chestAt)
    up.crossVectors(forward, left)
    const x = side.dot(left),
      y = side.dot(up),
      z = side.dot(forward),
      drift = x + r * here.dot(left) - place.x
    // It meets both limits softly. A hard stop would be seen as a twitch at every step.
    here.addScaledVector(left, (Math.tanh(drift / aside) * aside - drift) / r).normalize()
    const over = r * here.dot(left),
      rise = r * here.dot(up)
    let least = place.z - (i < 2 ? DIP : DIP * 0.35)
    // Only the lower bones cross the curve of her chest: above them it is enough to look at their ends. And where they lie it falls off steeply toward
    // her side: they do not follow it far there, or their points would whip back and forth.
    for (const [j, t] of PARTS.entries()) {
      if (i < 2 && t < 1) {
        continue
      }
      least = Math.max(
        least,
        (relief.at(x + over * t, y + rise * t) + k.before[i][j] - z * (1 - t)) / t,
      )
    }
    const half = loose / 2,
      middle = Math.min(place.z + RISE, least) + half - z
    this.level((middle + half * Math.tanh((r * here.dot(forward) - middle) / half)) / r)
  }

  /** Turns `here` until it reaches so far along her chest's forward axis. */
  private level(z: number): void {
    const t = Math.max(-0.94, Math.min(0.94, z))
    here
      .addScaledVector(forward, -here.dot(forward))
      .setLength(Math.sqrt(1 - t * t))
      .addScaledVector(forward, t)
  }

  /** Pushes a chain back to its own side of the one beside it. */
  private part(k: Strand, inner: Strand): void {
    k.parent.getWorldQuaternion(placed)
    arc.copy(placed).multiply(k.upright)
    k.bones[0].getWorldPosition(from)
    for (let j = 0; j < k.at.length; j++) {
      // Where the bone ends now, and how much is missing there.
      here.copy(k.reach[j]).applyQuaternion(lifted.copy(placed).multiply(k.bones[j].quaternion))
      to.copy(from).add(here)
      dir.copy(k.apart[j]).applyQuaternion(arc)
      const wide = dir.length(),
        miss =
          wide * APART -
          to.dot(dir.multiplyScalar(1 / wide)) +
          inner.bones[j + 1].getWorldPosition(goal).dot(dir)
      if (miss > 0) {
        goal.copy(to).addScaledVector(dir, miss).sub(from).normalize()
        lifted.premultiply(q.setFromUnitVectors(here.normalize(), goal))
        k.bones[j].quaternion.copy(placed.invert()).multiply(lifted)
        to.copy(from).addScaledVector(goal, k.length[j])
      }
      // A low hand pushes in the top span only. Counter-rotate at the
      // next joint so the correction cannot swing the hem into her calf.
      const edge = k.swing.chains.length - 1 - k.row,
        glove = k.swing.glove
      if (j === 0 && edge < 3 && glove !== undefined) {
        glove.getWorldPosition(hand).sub(from)
        const touch = smooth(0.045, -0.045, hand.dot(up.copy(DOWN).negate().applyQuaternion(arc)))
        side.set(-1, 0, 0).applyQuaternion(arc)
        const span = here.copy(to).sub(from).dot(side)
        const tuck = touch * Math.max(0, span - (edge === 0 ? 0.022 : 0.029))
        if (tuck > 0) {
          nextTurn.copy(lifted).multiply(k.bones[1].quaternion)
          goal.copy(here).addScaledVector(side, -tuck).normalize()
          lifted.premultiply(q.setFromUnitVectors(here.normalize(), goal))
          k.bones[0].quaternion.copy(placed.invert()).multiply(lifted)
          k.bones[1].quaternion.copy(held.copy(lifted).invert()).multiply(nextTurn)
          to.copy(from).addScaledVector(goal, k.length[0])
        }
      }
      placed.copy(lifted)
      from.copy(to)
    }
  }

  /** Before a strand is laid over the limbs inside its ring: which way is out, and the balls that lie on its side. */
  private feel(k: Strand, inside: Limb[], feet: Vector3): void {
    placed.copy(above)
    held.copy(above).multiply(k.upright)
    up.copy(DOWN).applyQuaternion(held).negate()
    out.copy(k.out).applyQuaternion(held)
    // Turning about this axis swings what hangs down outward.
    hinge.crossVectors(out, up)
    k.parent.localToWorld(from.copy(k.hub)).sub(feet)
    root.x = to.copy(base).sub(from).dot(out)
    root.y = to.dot(up)
    if (k.row === 0) {
      samples.length = 0
      for (const l of inside) {
        const e = this.ends.get(l)!,
          tip = l.tip ?? l.r
        for (let j = 0; j < BEADS; j++) {
          const t = j / (BEADS - 1)
          to.set(e[0] + (e[3] - e[0]) * t, e[1] + (e[4] - e[1]) * t, e[2] + (e[5] - e[2]) * t).sub(from)
          const y = to.dot(up),
            far = to.addScaledVector(up, -y).length()
          samples.push(to.x, to.y, to.z, y, far, l.r + (tip - l.r) * t, j === 0 ? 1 : 0)
        }
      }
    }
    near.length = 0
    for (let j = 0; j < samples.length; j += 7) {
      const x = samples[j] * out.x + samples[j + 1] * out.y + samples[j + 2] * out.z,
        far = samples[j + 4]
      if (x <= NONE * far) {
        continue
      }
      near.push(
        Math.min(far, x * ACROSS),
        samples[j + 3],
        samples[j + 5],
        smooth(NONE, FULL, x / far),
        samples[j + 6],
      )
    }
    bars.length = 0
    for (const l of k.swing.outside ?? []) {
      const e = this.ends.get(l)!
      for (let j = 0; j < BARS; j++) {
        const t = j / (BARS - 1)
        to.set(e[0] + (e[3] - e[0]) * t, e[1] + (e[4] - e[1]) * t, e[2] + (e[5] - e[2]) * t).sub(from)
        const y = to.dot(up),
          far = to.addScaledVector(up, -y).length(),
          share = smooth(NONE, FULL, to.dot(out) / Math.max(1e-6, far))
        if (share > 0) {
          bars.push(far, y, l.r + (k.swing.spare ?? 0), share)
        }
      }
    }
  }

  /** How far bone `i` has to turn outward from where it swings, `here`, to clear the balls. Moves `root` on to the end of the bone. */
  private lay(k: Strand, i: number, dt: number): number {
    // The hem hangs a little below the last joint.
    const last = i === k.at.length - 1,
      long = k.length[i] * (last ? HEM : 1),
      gap = (k.swing.clear ?? 0) * (i === 0 ? GATHER : 1),
      flat = here.dot(out),
      drop = -here.dot(up),
      free = Math.atan2(flat, drop)
    let need = i === 0 ? 0 : k.lift[i - 1] * KEEP
    for (const b of k.beside) {
      need = Math.max(need, b[i] * SHARE)
    }
    for (let j = 0; j < near.length; j += 5) {
      const x = near[j] - root.x,
        y = root.y - near[j + 1],
        r = near[j + 2] + gap,
        far = Math.hypot(x, y)
      if (far >= long + r) {
        continue
      }
      // Along the bone it touches the ball sideways, or else with its end. A ball beside its root is the business of the bone above.
      const along = Math.sqrt(Math.max(0, far * far - r * r)),
        side =
          along <= long
            ? Math.asin(Math.min(1, r / Math.max(1e-6, far)))
            : Math.acos(Math.min(1, (far * far + long * long - r * r) / (2 * far * long)))
      let turn = Math.atan2(x, y) + side
      // The top of her leg stays where it is in her hips, and the cloth was made lying on it.
      if (near[j + 4] === 1) {
        turn = Math.min(turn, k.made[i])
      }
      need = Math.max(
        need,
        (turn - free) * near[j + 3] * smooth(0, 0.35 * long, along) * Math.min(1, (long + r - far) / r),
      )
    }
    need = Math.max(0, Math.min(HIGHEST - free, need))
    for (const b of k.under) {
      need = Math.max(need, i < b.length ? b[i] : b[b.length - 1] * FALL)
    }
    // The limb lifts it at once; it sinks back softly.
    k.lift[i] = need + Math.max(0, k.lift[i] - need) * Math.exp(-SINK * dt)
    let less = 0
    for (let j = 0; j < bars.length; j += 4) {
      const x = bars[j] - root.x,
        y = root.y - bars[j + 1],
        r = bars[j + 2],
        far = Math.hypot(x, y)
      if (far >= long + r || far <= r) {
        continue
      }
      const along = Math.sqrt(far * far - r * r),
        side =
          along <= long
            ? Math.asin(r / far)
            : Math.acos(Math.min(1, (far * far + long * long - r * r) / (2 * far * long)))
      less = Math.max(
        less,
        (free + k.lift[i] - Math.atan2(x, y) + side) *
          bars[j + 3] *
          smooth(0, 0.35 * long, along) *
          Math.min(1, (long + r - far) / r),
      )
    }
    k.lift[i] -= less
    const turn = free + k.lift[i],
      reach = Math.hypot(flat, drop) * k.length[i]
    root.x += Math.sin(turn) * reach
    root.y -= Math.cos(turn) * reach
    return k.lift[i]
  }
}

/** The baked pilot's cloth and hair. Construct in its unparented bind pose. */
export function pilotSprings(model: Object3D): {
  update(dt: number, active: boolean): boolean
  reset(): void
  diagnostics(): { hairSwing: number; hemSwing: number; maxSpeed: number; maxDisplacement: number }
} {
  const find = (name: string): Object3D => {
    const object = model.getObjectByName(name)
    if (!object) {
      throw new Error('pilot has no ' + name)
    }
    return object
  }
  const torso = find('Torso')
  if (!(torso instanceof Mesh)) {
    throw new Error('pilot Torso is not a mesh')
  }
  const legs: Limb[] = ['l', 'r'].flatMap((side): Limb[] => [
    { a: find('thigh_' + side), b: find('calf_' + side), r: 0.073, tip: 0.052 },
    { a: find('calf_' + side), b: find('foot_' + side), r: 0.052, tip: 0.044 },
  ])
  const swings: Swing[] = [
    {
      chains: Array.from({ length: 11 }, (_, i) => `coat${i}`),
      stiff: 13,
      loose: 8,
      damping: 0.72,
      air: 0.24,
      inertia: 0.55,
      weight: 1.4,
      limit: 0.8,
      inside: legs,
      clear: 0.012,
      open: true,
      glove: find('hand_r'),
    },
    {
      chains: Array.from({ length: 7 }, (_, i) => `hair${i}`),
      stiff: 18,
      loose: 10,
      damping: 0.78,
      air: 0.2,
      inertia: 0.45,
      weight: 1.0,
      limit: 0.65,
      guide: { depth: [-0.055, -0.075, -0.085, -0.09] },
    },
    {
      chains: ['hair7', 'hair8'],
      stiff: 19,
      loose: 12,
      damping: 0.85,
      air: 0.12,
      inertia: 0.35,
      weight: 0.7,
      limit: 0.55,
      lies: {
        on: torso,
        hold: [0, 0.25, 0.65, 0.8],
        loose: [0.04, 0.035, 0.03, 0.035],
        aside: [0.035, 0.035, 0.04, 0.045],
      },
    },
  ]
  const pelvis = find('pelvis'),
    legPoints = [find('calf_l'), find('foot_l'), find('calf_r'), find('foot_r')]
  const legRest = legPoints.map((bone) => pelvis.worldToLocal(bone.getWorldPosition(new Vector3())))
  const legPlace = new Vector3()
  const springs = new Springs(model, swings, find('spine_03'))
  const feet = new Vector3(),
    previous = new Vector3(),
    velocity = new Vector3()
  let havePrevious = false,
    clock = 0,
    settled = 0
  return {
    update(dt, active) {
      if (!Number.isFinite(dt) || dt <= 0) {
        return active || settled < 0.25
      }
      // An idle mount has no previous on-screen pose. Let gravity and the
      // collision constraints find their equilibrium before the first draw.
      // During release, catch up to elapsed time with bounded CPU substeps,
      // even when a software renderer takes longer than 50 ms per frame.
      const duration = active ? Math.min(dt, 0.05) : havePrevious ? Math.min(dt, 1.5) : 1.5
      const steps = Math.ceil(duration / 0.05)
      const step = duration / steps
      model.getWorldPosition(feet)
      velocity.set(0, 0, 0)
      if (havePrevious) {
        // Presentation paths may compress long steps into very few
        // frames. Limit air and inertial impulses to the walk speed.
        velocity
          .subVectors(feet, previous)
          .multiplyScalar(1 / dt)
          .clampLength(0, 1.45)
        // A teleport is not a physical impulse.
        if (feet.distanceTo(previous) > 1) {
          springs.reset()
          velocity.set(0, 0, 0)
        }
      }
      previous.copy(feet)
      havePrevious = true
      clock += Math.min(dt, 0.05)
      // A trailing foot needs more room under the rear hem. Leave the
      // authored idle silhouette and the open front edge unchanged.
      let moved = 0,
        trailing = Infinity
      for (let i = 0; i < legPoints.length; i++) {
        pelvis.worldToLocal(legPoints[i].getWorldPosition(legPlace))
        moved = Math.max(moved, legPlace.distanceTo(legRest[i]))
        if (i % 2 === 1) {
          trailing = Math.min(trailing, legPlace.z)
        }
      }
      const clearance = active ? smooth(0.025, 0.09, moved) * smooth(0.08, 0, trailing) : 0
      swings[0].clear = 0.012 + 0.033 * clearance
      for (const leg of [legs[1], legs[3]]) {
        leg.r = 0.052 + 0.01 * clearance
        leg.tip = 0.044 + 0.011 * clearance
      }
      for (let i = 0; i < steps; i++) {
        springs.update(feet, velocity, 0, clock, step, active)
        const state = springs.diagnostics()
        if (!active && state.maxSpeed < 0.006 && state.maxDisplacement < 0.00015) {
          settled += step
          if (settled >= 0.25) return false
        } else {
          settled = 0
        }
      }
      return true
    },
    reset() {
      springs.reset()
      havePrevious = false
      settled = 0
      clock = 0
      model.updateMatrixWorld(true)
    },
    diagnostics() {
      return springs.diagnostics()
    },
  }
}
