import type { Change, Review } from '../spatial/space-contract'
import type { SpatialStage } from '../spatial/stage'
import type { Projection, Projected } from '../spatial/layout'
import type { Orbit } from '../spatial/interior'
import type { RoomSession, LocalSessions } from './session'
import type { Choice } from './selection'
import type { Affect, GuideAction } from '../spatial/motion'

export type Usage = { input: number; output: number; cached: number }
export type Receipt = {
  source: string
  ms: number
  bytes: number
  usage?: Usage
  result: string
  verification?: { original: string; approved: string; examined: number; examples: number; ms: number }
}
export type SiteView = 'room' | 'plan' | 'inspect' | 'list' | 'face'
export type UI = {
  session: RoomSession
  storage: LocalSessions
  stage: SpatialStage
  view: Projection
  orbit: Orbit
  mode: SiteView
  visible: boolean
  multi: boolean
  part?: { id: string; index: number }
  ledger: Receipt[]
  start: number
  ready: number
  choice: (key: string) => Choice
  focus: () => Projected
  commit: (c: Change | Review) => void
  preview: (review?: Review) => void
  confirm: (review: Review) => void
  show: (mode: SiteView) => void
  choose: (key: string) => void
  refresh: () => void
  take: (id: string, index: number) => void
  change: (next: RoomSession) => void
  agent: (action: GuideAction, owner?: number) => void
  say: (text: string, mood?: Affect) => void
  present: (visible: boolean) => void
  voice: () => boolean
  toggleVoice: () => void
}
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const cm = (m: number) => Math.round(m * 100)
export const round = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
export const bytes = (s: string) => new TextEncoder().encode(s).byteLength
