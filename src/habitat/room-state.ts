import * as THREE from 'three'
import type { HabitatView } from '../composer/habitat'
import type { Rest } from '../spatial/desktop-items'
import type { createBalance } from '../spatial/balance'
import { balanceOrigin, desktopLabels, desktopLayout, tweenRest } from './layout'

export type Drag = { key: string; at: THREE.Vector3; index: number }
export const ease = (v: number) => v * v * (3 - 2 * v)

/** Small per-world state. A pane keeps transforms, not a second room graph.
 * Only a changed declaration can dirty its shadow; orbit and AE never do. */
export class RoomState {
  view: HabitatView
  labels: ReturnType<typeof desktopLabels>
  frame: HabitatView['environment']
  shown = new Map<string, Rest>()
  pan = new THREE.Vector3()
  tilt = 0
  phase = 1
  rainPhase = 1
  dirtyShadow = true
  featured?: string
  private signature = ''
  private transition?: {
    start: number
    ms: number
    frame: HabitatView['environment']
    poses: Map<string, Rest>
  }
  constructor(view: HabitatView) {
    this.view = view
    this.frame = view.environment
    this.labels = desktopLabels(view)
    this.signature = this.key(view)
  }
  private key(view: HabitatView) {
    return JSON.stringify([
      { ...view.spec, meta: { ...view.spec.meta, camera: undefined } },
      this.featured,
    ])
  }
  show(next: HabitatView, immediate: boolean, force = false) {
    const key = this.key(next)
    if (!force && key === this.signature) return false
    this.signature = key
    this.transition = immediate
      ? undefined
      : {
          start: performance.now(),
          ms: this.frame.weather !== next.environment.weather ? 890 : 410,
          frame: this.frame,
          poses: this.shown,
        }
    this.view = next
    this.labels = desktopLabels(next)
    this.dirtyShadow = !this.transition
    return true
  }
  get moving() {
    return !!this.transition
  }
  /** Advance once per presentation frame, independent of how often a world is
   * inspected or hit-tested between frames. */
  advance(now: number, balance: ReturnType<typeof createBalance>, drag?: Drag) {
    const change = this.transition
    this.phase = change ? ease(THREE.MathUtils.clamp((now - change.start) / change.ms, 0, 1)) : 1
    const frame = (this.frame = { ...this.view.environment })
    if (change) {
      for (const key of Object.keys(frame) as (keyof typeof frame)[])
        frame[key] = THREE.MathUtils.lerp(change.frame[key], frame[key], this.phase)
      if (this.phase === 1) {
        this.transition = undefined
        this.dirtyShadow = true
      }
    }
    this.rainPhase = change && change.frame.rain !== this.view.environment.rain ? this.phase : 1
    balance.set(frame.scaleTilt, frame.lampGlow)
    this.pan.copy(balance.left.position).add(balanceOrigin)
    this.pan.y += 0.05
    this.tilt = balance.left.position.y - balance.right.position.y
    this.shown = desktopLayout(this.view, balance.left.position, balance.right.position, this.featured)
    for (const [key, target] of this.shown) {
      if (change) tweenRest(target, change.poses.get(key), this.phase)
      if (drag?.key === key) {
        target.at.copy(drag.at)
        target.rotation.x = 0.39
      }
    }
  }
}
