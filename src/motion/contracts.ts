import { z } from 'zod'
import { preferredGaits, type Gait } from './gait'
import { id, pose, hands, type Pose, type HandMode } from './state'
export { id, pose, hands, poses, type Pose, type HandMode, type Posture } from './state'
export const gesture = z.enum(['greet', 'talk', 'nod', 'listen'])
export const seatRef = z.strictObject({ objectId: id, partId: id, slot: id })
export type SeatRef = z.infer<typeof seatRef>
const header = { v: z.literal(1), actorId: id, id }
export const motionIntent = z.discriminatedUnion('op', [
  z.strictObject({
    ...header,
    op: z.literal('sit'),
    seat: seatRef,
    style: z.enum(['composed', 'relaxed']),
  }),
  z.strictObject({ ...header, op: z.literal('pose'), pose, hands }),
  z.strictObject({ ...header, op: z.literal('swap') }),
  z.strictObject({ ...header, op: z.literal('stand') }),
  z.strictObject({
    ...header,
    op: z.literal('walk'),
    targetId: id,
    gait: z.enum(preferredGaits).optional(),
  }),
  z.strictObject({ ...header, op: z.literal('gesture'), gesture }),
  z.strictObject({ ...header, op: z.literal('clip'), key: id, strength: z.number().min(0.35).max(1) }),
  z.strictObject({ ...header, op: z.literal('cancel'), requestId: id }),
])
export type MotionIntent = z.infer<typeof motionIntent>
export const issue = z.enum([
  'unsupported',
  'unknown',
  'busy',
  'occupied',
  'unreachable',
  'invalidSeat',
  'anchorLost',
  'assetMissing',
  'invalidAsset',
  'rigChanged',
  'unsafeContact',
  'standRequired',
  'cancelled',
])
export type MotionIssue = z.infer<typeof issue>
export const motionResult = z.strictObject({
  id,
  epoch: z.int().nonnegative(),
  event: z.enum(['accepted', 'started', 'settled', 'blocked', 'failed', 'cancelled', 'completed']),
  reason: issue.optional(),
  appliedPose: pose.optional(),
})
export type MotionResult = z.infer<typeof motionResult>
export type Side = 'L' | 'R'
export type Vec3 = [number, number, number]
export type SeatDefinition = {
  ref: SeatRef
  title: string
  origin: Vec3
  yaw: number
  size: [number, number]
  ground: number
  finish: number
}
export type SeatSample = {
  ref: SeatRef
  revision: number
  originWorldM: Vec3
  front: Vec3
  normal: Vec3
  sizeM: [number, number]
  standWorldM: Vec3
  groundY: number
  lease: string
}
export type Phase =
  | 'standing'
  | 'approach'
  | 'align'
  | 'descent'
  | 'seated'
  | 'release'
  | 'transfer'
  | 'settle'
  | 'uncross'
  | 'rise'
  | 'recover'
export const packMask = z.enum(['neckHead', 'torsoHead', 'torsoArms', 'upperBody', 'fullBody'])
export const rootMotion = z.enum(['none', 'inPlace', 'vertical', 'planar'])
export type MotionMask = z.infer<typeof packMask> | 'base'
export type RootPolicy = z.infer<typeof rootMotion>
/** Displacement relative to the actor's starting frame. Only MotionDirector
 * may commit this transform. Body sway and foot clearance stay in the rig. */
export type RootCurve = (time: number) => { yaw: number; x: number; z: number }
export type MotionFrame = {
  epoch: number
  requestId: string
  phase: Phase
  phaseS: number
  u: number
  rootOwner: 'navigation' | 'alignment' | 'seat' | 'stand' | 'clip'
  root: Vec3
  yaw: number
  seat?: SeatSample
  pose?: Pose
  goal?: Pose
  hands: HandMode
  base?: { id: string; tS: number; weight: number }
  layers: { id: string; tS: number; weight: number; mask: MotionMask }[]
  stack?: { lower: Side; lowerW: number; upperW: number }
  clearance: number
  swing: number
  seated: number
  travel: number
  stride: number
  /** Planned ground contact in metres, fixed for a whole support phase. */
  footholds?: { step: number; at: Vec3; yaw: number }[]
  mode: 'live' | 'reduced'
}
export type MotionReport = {
  gait?: { id: string; pitch: number[] }
  epoch: number
  phase: Phase
  ok: boolean
  issue?: MotionIssue
  pelvis: Vec3
  feet: Vec3[]
  knees: Vec3[]
  wrists: Vec3[]
  palms: Vec3[]
  soleMm: number[]
  support: boolean[]
  gapsMm: number[]
  maxPenetrationMm: number
  clip?: {
    id: string
    timeS: number
    mask: MotionMask
    appliedBones: number
    fingers: number
    fingerDeltaDeg: number
    headingDeg?: number
    contactPoints?: Vec3[]
  }
  stack?: MotionFrame['stack']
}
export type MotionCaps = {
  v: 1
  poses: readonly Pose[]
  gestures: readonly string[]
  gaits: readonly Gait[]
  vrma?: boolean
  gripHands?: readonly Side[]
  rigVersion: string
  stack: boolean
}
export interface MotionActorExtension {
  motionCaps?(): MotionCaps | undefined
  prepareMotion?(clips: readonly string[], signal: AbortSignal): Promise<void | RootCurve>
  setMotion?(frame: MotionFrame | null): void
  motionReport?(): MotionReport | undefined
}
export const ease = (x: number, a = 0, b = 1) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * t * (10 + t * (6 * t - 15))
}
