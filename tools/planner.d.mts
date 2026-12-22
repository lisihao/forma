import type { IncomingMessage, ServerResponse } from 'node:http'

export interface PlacesInput {
  prompt: string
  context: string
  mode: 'build' | 'talk' | 'tool'
  actions?: string[]
}
export interface PlannerServices {
  accessFile?: (path: string, mode: number) => Promise<unknown>
  spawnProcess?: (...args: any[]) => unknown
  executeFile?: (...args: any[]) => unknown
}
export function validatePlacesInput(value: unknown): PlacesInput
export function validatePlacesResult(
  value: unknown,
  input: { mode: string; prompt?: string; actions?: string[] },
): unknown
export function planner(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
  services?: PlannerServices,
): Promise<void>
