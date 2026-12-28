/** Deterministic game rules. A round lasts two seconds; only the first catch counts. */
export const FERRY_ROUNDS = [1, 0, 2, 1, 2, 0, 1, 2] as const
export const FERRY_ROUND_MS = 2000
export const FERRY_GOAL = 6
export type FerryPhase = 'ready' | 'playing' | 'won' | 'lost' | 'exited'
export type FerryState = {
  phase: FerryPhase
  startedAt: number
  lastAt: number
  hit: boolean | null
  round: number
  score: number
  caught: boolean
  mode: 'user' | 'companion-guided'
}
export type FerryAction =
  | { type: 'start'; at: number }
  | { type: 'tick'; at: number }
  | { type: 'catch'; at: number; lane: number }
  | { type: 'mode'; mode: FerryState['mode'] }
  | { type: 'exit' }
export const initialFerry = (): FerryState => ({
  phase: 'ready',
  startedAt: 0,
  lastAt: 0,
  hit: null,
  round: 0,
  score: 0,
  caught: false,
  mode: 'user',
})
export function ferryReduce(state: FerryState, action: FerryAction): FerryState {
  if (action.type === 'exit') return state.phase === 'exited' ? state : { ...state, phase: 'exited' }
  if (action.type === 'start')
    return (state.phase === 'ready' || state.phase === 'lost') &&
      Number.isFinite(action.at) &&
      action.at >= 0
      ? {
          ...initialFerry(),
          phase: 'playing',
          startedAt: action.at,
          lastAt: action.at,
          mode: state.mode,
        }
      : state
  if (action.type === 'mode')
    return state.phase === 'exited' || state.phase === 'won' ? state : { ...state, mode: action.mode }
  if (state.phase !== 'playing' || !Number.isFinite(action.at) || action.at < state.lastAt) return state
  if (action.type === 'catch' && (!Number.isInteger(action.lane) || action.lane < 0 || action.lane > 2))
    return state
  const round = Math.floor((action.at - state.startedAt) / FERRY_ROUND_MS)
  if (round >= FERRY_ROUNDS.length)
    return {
      ...state,
      round: FERRY_ROUNDS.length,
      lastAt: action.at,
      phase: state.score >= FERRY_GOAL ? 'won' : 'lost',
    }
  if (round < state.round) return state
  const current =
    round === state.round
      ? { ...state, lastAt: action.at }
      : { ...state, lastAt: action.at, round, caught: false, hit: null }
  if (action.type === 'tick' || current.caught) return current
  return {
    ...current,
    caught: true,
    hit: action.lane === FERRY_ROUNDS[round],
    score: current.score + Number(action.lane === FERRY_ROUNDS[round]),
  }
}
