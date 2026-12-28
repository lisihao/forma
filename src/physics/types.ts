/** Local coordinates are metres, Y up, relative to the bottom centre of a
 * model. Rotations use degrees in World IR and radians in URDF. */
export type Vec3 = [number, number, number]
export type ArticulationJoint = {
  id: string
  part: string
  /** Other meshes carried by the same rigid link, e.g. a door handle. */
  parts?: string[]
  type: 'revolute' | 'prismatic'
  axis: Vec3
  /** Required for revolute joints. The mesh is authored at coordinate zero. */
  pivot?: Vec3
  range: [number, number]
  initial: number
}
export type Collider = { part: string; center: Vec3; size: Vec3; rotation?: Vec3 }
export type ArticulationSlot = {
  id: string
  part?: string
  position: Vec3
  size: Vec3
  requiresJoint?: { id: string; min: number }
}
/** Model-local metres, relative to the bottom centre. Directions are local vectors. */
export type ArticulationAnchor = {
  id: string
  kind: 'grasp' | 'handle' | 'spout' | 'carry'
  part: string
  position: Vec3
  normal?: Vec3
  approach?: Vec3
}
export type Dynamics = { mass: number; friction: number; restitution: number; damping: number }
export type AssetArticulation = {
  /** Omitted means actor; auto operates the mechanism without a companion. */
  operator?: 'actor' | 'auto'
  joints: ArticulationJoint[]
  colliders: Collider[]
  slots: ArticulationSlot[]
  anchors?: ArticulationAnchor[]
  dynamics?: Dynamics
}
export type PhysicsObject = {
  id: string
  position: Vec3
  size?: Vec3
  articulation?: AssetArticulation
}
export type PhysicsScene = { objects: PhysicsObject[]; gravity?: Vec3 }
export type PhysicsCommand =
  | { type: 'joint'; id: string; joint: string; value: number }
  | { type: 'place'; id: string; slot: string; item: string }
  | { type: 'take'; id: string; slot: string }

export type JointState = {
  value: number
  target: number
  velocity: number
  from?: number
  elapsedMs?: number
}
export type SlotState = { item: string; height: number; velocity: number }
export type PhysicsState = {
  joints: Record<string, JointState>
  slots: Record<string, SlotState | null>
  remainderMs?: number
}
/** Keys use the same objectId_localId namespace as Workspace rule facts. */
export type PhysicsObservation = {
  joints: Record<string, number>
  slots: Record<string, string | null>
  heights: Record<string, number>
  sleeping: boolean
}
export type PhysicsCapabilities = {
  joints: boolean
  colliders: boolean
  rigidBody: boolean
  forceTorque: boolean
  deterministic: boolean
  sleepToIdle: boolean
}
export type PhysicsTier = 'kinematic' | 'browser-rigid' | 'simulation-bridge'
type Result<T, Async extends boolean> = Async extends true ? T | Promise<T> : T
/** Each instance owns one scene. A future physics-rapier adapter can lazy-load
 * its own WASM in load(), outside the built-in and portable players.
 * Reject invalid actions without mutating the previous valid state. */
export interface PhysicsProvider<Async extends boolean = boolean> {
  readonly id: string
  readonly title: string
  readonly tier: PhysicsTier
  readonly capabilities: Readonly<PhysicsCapabilities>
  load(scene: PhysicsScene): Result<void, Async>
  act(command: PhysicsCommand): Result<void, Async>
  step(dtMs: number): Result<void, Async>
  observe(): Result<PhysicsObservation, Async>
  snapshot(): Result<PhysicsState, Async>
  restore(state: PhysicsState): Result<void, Async>
  dispose(): Result<void, Async>
}
export type LocalPhysicsProvider = PhysicsProvider<false>
