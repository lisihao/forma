import type { Posture, SeatDefinition } from './contracts'
export type MotionContext = {
  seats: SeatDefinition[]
  posture?: Posture
  busy: boolean
  vrma?: boolean
}
let read: (() => MotionContext | undefined) | undefined
export const motionContext = () => read?.()
export function exposeMotion(next: NonNullable<typeof read>) {
  read = next
  return () => {
    if (read === next) read = undefined
  }
}
