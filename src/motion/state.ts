import { z } from 'zod'
export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/)
export const poses = ['closed', 'sideL', 'sideR', 'anklesL', 'anklesR', 'crossL', 'crossR'] as const
export const pose = z.enum(poses)
export type Pose = z.infer<typeof pose>
export const hands = z.enum(['stack', 'separate', 'free'])
export type HandMode = z.infer<typeof hands>
export const postureSchema = z.strictObject({ seat: id, pose: pose.optional(), hands })
export type Posture = z.infer<typeof postureSchema>
