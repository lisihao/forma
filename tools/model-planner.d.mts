import type { IncomingMessage, ServerResponse } from 'node:http'
export type ModelInput =
  | {
      mode: 'tool' | 'scene' | 'experiment' | 'lanes' | 'app' | 'stack' | 'environment'
      prompt: string
    }
  | { mode: 'targets'; prompt: string; left: number; right: number }
  | { mode: 'relation'; prompt: string; variables: { name: string; unit: string; label: string }[] }
  | { mode: 'choose'; prompt: string; options: { id: string; label: string }[] }
  | {
      mode: 'optimize'
      prompt: string
      variables: { name: string; unit: string; label: string }[]
      inputs: { name: string; unit: string; label: string }[]
      objectiveUnit: string
    }
export function validateModelInput(value: unknown): ModelInput
export function validateModelResult(value: unknown, input: ModelInput | { mode: 'status' }): unknown
export function createModelPlanner(options?: {
  plannerPath?: string
  timeoutMs?: number
  spawnProcess?: typeof import('node:child_process').spawn
}): (req: IncomingMessage, res: ServerResponse, next: () => void) => void
export const modelPlanner: ReturnType<typeof createModelPlanner>
